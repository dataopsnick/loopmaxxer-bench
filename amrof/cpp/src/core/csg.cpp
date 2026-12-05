#include "polyforge/core/csg.hpp"

#include <algorithm>
#include <cmath>

#include "polyforge/core/mesh_ops.hpp"

namespace pf {

namespace {

struct Plane {
  Vec3 n;
  double w = 0.0;
};

double signed_d(const Plane& p, const Vec3& x) { return p.n.dot(x) - p.w; }



struct OpResult {
  std::vector<Vec3> verts;
  std::vector<uint16_t> mat;
};

void emit(OpResult& out, const Vec3& a, const Vec3& b, const Vec3& c, uint16_t m) {
  out.verts.push_back(a);
  out.verts.push_back(b);
  out.verts.push_back(c);
  for (int i = 0; i < 3; ++i) out.mat.push_back(m);
}

void emit_polys(OpResult& out, const std::vector<std::vector<Vec3>>& polys, bool flip,
                uint16_t mat) {
  for (const auto& poly : polys)
    for (size_t i = 1; i + 1 < poly.size(); ++i) {
      const Vec3& a = poly[0];
      const Vec3& b = poly[i];
      const Vec3& c = poly[i + 1];
      flip ? emit(out, a, c, b, mat) : emit(out, a, b, c, mat);
    }
}

// Split polygon by a half-space plane -> (inside <= w, outside >= w).
std::pair<std::vector<Vec3>, std::vector<Vec3>> clip_both(const std::vector<Vec3>& poly,
                                                          const Plane& p) {
  std::vector<Vec3> in, out;
  for (size_t i = 0; i < poly.size(); ++i) {
    const Vec3& a = poly[i];
    const Vec3& b = poly[(i + 1) % poly.size()];
    double da = signed_d(p, a);
    double db = signed_d(p, b);
    bool ia = da <= 1e-9;
    bool ib = db <= 1e-9;
    if (ia) in.push_back(a);
    else out.push_back(a);
    if (ia != ib) {
      Vec3 x = a.lerp(b, da / (da - db));
      in.push_back(x);
      out.push_back(x);
    }
  }
  return {in, out};
}

}  // namespace

PolyMesh boolean_op(CsgOp op, const PolyMesh& A_, const PolyMesh& B_) {
  PolyMesh A = triangulated(A_);
  PolyMesh B = triangulated(B_);
  A.ensure_material();
  B.ensure_material();
  if (A.faces.empty() || B.faces.empty()) {
    if (op == CsgOp::Intersect) return PolyMesh{};
    if (op == CsgOp::Difference) return A;
    return A.faces.empty() ? B : A;
  }

  struct Rec { Vec3 n; double w; Aabb box; };
  auto collect = [](const PolyMesh& M, std::vector<Rec>& outv) {
    for (const auto& f : M.faces) {
      Vec3 n = newell_normal(M, f);
      Vec3 v0 = M.verts[f.verts[0]];
      Rec r{n, n.dot(v0), Aabb::empty()};
      for (auto vi : f.verts) r.box.include(M.verts[vi]);
      outv.push_back(r);
    }
  };
  std::vector<Rec> recsA, recsB;
  collect(A, recsA);
  collect(B, recsB);

  OpResult out;
  const double eps = 1e-6;
  const double tol = 1e-7;

  enum FKind { FIn, FOut, FCopSame, FCopOpp };
  struct Frag { FKind kind; std::vector<Vec3> poly; };

  // Strictly inside / outside / coplanar-same / coplanar-opp at a point.
  auto classify = [&](const Vec3& c, const Vec3& ns, const std::vector<Rec>& recs) {
    double dmin = 1e300;
    const Vec3* nn = nullptr;
    for (const auto& r : recs) {
      double d = r.n.dot(c) - r.w;
      if (std::abs(d) < std::abs(dmin)) { dmin = d; nn = &r.n; }
    }
    if (dmin < -tol) return FIn;
    if (dmin > tol) return FOut;
    return (nn && ns.dot(*nn) > 0.99) ? FCopSame : FCopOpp;
  };

  auto partition = [&](const PolyMesh& M, const std::vector<Rec>& recs,
                       const Aabb& other_bounds) {
    std::vector<Frag> frags;
    for (const auto& f : M.faces) {
      Vec3 a = M.verts[f.verts[0]], b = M.verts[f.verts[1]], c = M.verts[f.verts[2]];
      Vec3 ns = newell_normal(M, f);
      Aabb box;
      box.include(a); box.include(b); box.include(c);
      if (!box.overlaps(other_bounds, eps)) {
        frags.push_back({FOut, {a, b, c}});
        continue;
      }
      std::vector<std::vector<Vec3>> in = {std::vector<Vec3>{a, b, c}};
      std::vector<std::vector<Vec3>> out_x;
      for (const auto& r : recs) {
        if (!box.overlaps(r.box, eps)) continue;
        std::vector<std::vector<Vec3>> next_in;
        for (const auto& poly : in) {
          auto [pi, po] = clip_both(poly, Plane{r.n, r.w});
          if (pi.size() >= 3) next_in.push_back(pi);
          if (po.size() >= 3) out_x.push_back(po);
        }
        in = std::move(next_in);
        if (in.empty()) break;
      }
      for (const auto& poly : in) {
        Vec3 c;
        for (const auto& p : poly) c += p;
        c = c / static_cast<double>(poly.size());
        FKind k = classify(c, ns, recs);
        if (k != FOut) frags.push_back({k, poly});
      }
      for (const auto& poly : out_x) frags.push_back({FOut, poly});
    }
    return frags;
  };

  auto fragsA = partition(A, recsB, B.bounds());
  auto fragsB = partition(B, recsA, A.bounds());

  auto emit_where = [&](const std::vector<Frag>& frags, bool kin, bool kout, bool ksame,
                        bool kopp, bool flip) {
    std::vector<std::vector<Vec3>> polys;
    for (const auto& fr : frags) {
      bool keep = (fr.kind == FIn && kin) || (fr.kind == FOut && kout) ||
                  (fr.kind == FCopSame && ksame) || (fr.kind == FCopOpp && kopp);
      if (keep) polys.push_back(fr.poly);
    }
    emit_polys(out, polys, flip, 0);
  };

  switch (op) {
    case CsgOp::Union:
      emit_where(fragsA, false, true, true, false, false);
      emit_where(fragsB, false, true, false, false, false);
      break;
    case CsgOp::Intersect:
      emit_where(fragsA, true, false, true, false, false);
      emit_where(fragsB, true, false, false, false, false);
      break;
    case CsgOp::Difference:
      emit_where(fragsA, false, true, false, true, false);
      emit_where(fragsB, true, false, false, false, true);
      break;
  }

  PolyMesh res;
  res.materials = A.materials;
  res.verts = std::move(out.verts);
  for (size_t i = 0; i < res.verts.size(); i += 3) {
    Face f;
    f.verts.push_back(static_cast<uint32_t>(i));
    f.verts.push_back(static_cast<uint32_t>(i + 1));
    f.verts.push_back(static_cast<uint32_t>(i + 2));
    f.mat_id = out.mat[i];
    f.lineage = res.claim_lineage();
    res.faces.push_back(std::move(f));
  }
  weld_vertices(res, 1e-6);

  std::vector<Face> kept;
  for (auto& f : res.faces) {
    Vec3 n = (res.verts[f.verts[1]] - res.verts[f.verts[0]])
                 .cross(res.verts[f.verts[2]] - res.verts[f.verts[0]]);
    if (n.len_sq() > 1e-20) kept.push_back(f);
  }
  res.faces = std::move(kept);

  struct K { uint64_t key; uint32_t fi; bool even; };
  std::vector<K> ks;
  ks.reserve(res.faces.size());
  for (uint32_t fi = 0; fi < res.faces.size(); ++fi) {
    uint32_t x = res.faces[fi].verts[0], y = res.faces[fi].verts[1],
             z = res.faces[fi].verts[2];
    uint32_t lo = std::min(x, std::min(y, z)), hi = std::max(x, std::max(y, z));
    uint32_t mid = x + y + z - lo - hi;
    bool even = (x == lo && y == mid) || (y == lo && z == mid) || (z == lo && x == mid);
    ks.push_back({(static_cast<uint64_t>(lo) << 40) | (static_cast<uint64_t>(mid) << 20) |
                      static_cast<uint64_t>(hi), fi, even});
  }
  std::sort(ks.begin(), ks.end(), [](const K& a, const K& b) { return a.key < b.key; });
  std::vector<bool> keep(res.faces.size(), true);
  size_t i = 0;
  while (i < ks.size()) {
    size_t j = i;
    uint32_t ce = 0, co = 0;
    while (j < ks.size() && ks[j].key == ks[i].key) {
      ks[j].even ? ++ce : ++co;
      ++j;
    }
    if (j - i > 1) {
      // Coincident coplanar faces saturate to a single sheet (or cancel net zero).
      uint32_t want = ce > co ? 1u : 0u;
      uint32_t got = 0;
      for (size_t k = i; k < j; ++k) {
        uint32_t ori = ks[k].even ? 1u : 0u;
        if (ce != co && ori == want && got == 0) { ++got; }
        else keep[ks[k].fi] = false;
      }
    }
    i = j;
  }
  kept.clear();
  for (uint32_t fi = 0; fi < res.faces.size(); ++fi)
    if (keep[fi]) kept.push_back(res.faces[fi]);
  res.faces = std::move(kept);
  weld_vertices(res, 1e-6);
  return res;
}

}  // namespace pf