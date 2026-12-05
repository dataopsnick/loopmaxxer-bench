#include "polyforge/core/mesh_ops.hpp"

#include <algorithm>
#include <cmath>
#include <numeric>

namespace pf {

WeldStats weld_vertices(PolyMesh& m, double tol) {
  WeldStats s;
  s.input_verts = m.verts.size();
  if (m.verts.empty()) return s;

  struct Rec { double x, y, z; uint32_t idx; };
  std::vector<Rec> rec(m.verts.size());
  for (uint32_t i = 0; i < m.verts.size(); ++i)
    rec[i] = {m.verts[i].x, m.verts[i].y, m.verts[i].z, i};

  std::sort(rec.begin(), rec.end(), [](const Rec& a, const Rec& b) {
    if (a.x != b.x) return a.x < b.x;
    if (a.y != b.y) return a.y < b.y;
    if (a.z != b.z) return a.z < b.z;
    return a.idx < b.idx;
  });

  std::vector<Vec3> new_verts;
  new_verts.reserve(m.verts.size());
  std::vector<uint32_t> remap(m.verts.size(), 0);

  for (const Rec& r : rec) {
    size_t best = new_verts.size();
    for (size_t k = new_verts.size(); k-- > 0;) {
      if (r.x - new_verts[k].x > tol) break;
      double dy = r.y - new_verts[k].y, dz = r.z - new_verts[k].z;
      if (std::abs(dy) <= tol && std::abs(dz) <= tol) {
        double dx = r.x - new_verts[k].x;
        if (dx * dx + dy * dy + dz * dz <= tol * tol) { best = k; break; }
      }
    }
    remap[r.idx] = static_cast<uint32_t>(best);
    if (best == new_verts.size()) new_verts.push_back({r.x, r.y, r.z});
  }

  m.verts = std::move(new_verts);
  for (auto& f : m.faces)
    for (auto& vi : f.verts) vi = remap[vi];

  s.output_verts = m.verts.size();
  s.merged = s.input_verts - s.output_verts;
  return s;
}

EdgeStats analyze_edges(const PolyMesh& m) {
  EdgeStats s;
  std::vector<uint64_t> keys;
  size_t half_edges = 0;
  for (const auto& f : m.faces) half_edges += f.verts.size();
  keys.reserve(half_edges);

  for (const auto& f : m.faces) {
    size_t n = f.verts.size();
    for (size_t i = 0; i < n; ++i) {
      uint32_t u = f.verts[i], v = f.verts[(i + 1) % n];
      uint32_t a = u < v ? u : v, b = u < v ? v : u;
      uint64_t dir = (u < v) ? 0 : 1;
      keys.push_back((static_cast<uint64_t>(a) << 33) |
                     (static_cast<uint64_t>(b) << 1) | dir);
    }
  }
  std::sort(keys.begin(), keys.end());

  size_t i = 0;
  while (i < keys.size()) {
    uint64_t key = keys[i];
    uint32_t a = static_cast<uint32_t>(key >> 33);
    uint32_t b = static_cast<uint32_t>((key >> 1) & 0xFFFFFFFFu);
    uint64_t c0 = 0, c1 = 0;
    while (i < keys.size()) {
      uint64_t k = keys[i];
      uint32_t ka = static_cast<uint32_t>(k >> 33);
      uint32_t kb = static_cast<uint32_t>((k >> 1) & 0xFFFFFFFFu);
      if (ka != a || kb != b) break;
      if ((k & 1) == 0) ++c0; else ++c1;
      ++i;
    }
    s.unique_edges++;
    uint64_t total = c0 + c1;
    if (total == 1) s.boundary_edges++;
    else if (total > 2) s.non_manifold_edges++;
    else if (c0 == 2 || c1 == 2) s.inconsistent_edges++;
  }
  return s;
}

std::vector<std::array<uint32_t, 2>> boundary_edges(const PolyMesh& m) {
  std::vector<uint64_t> keys;
  for (const auto& f : m.faces)
    for (size_t i = 0; i < f.verts.size(); ++i) {
      uint32_t u = f.verts[i], v = f.verts[(i + 1) % f.verts.size()];
      uint32_t a = u < v ? u : v, b = u < v ? v : u;
      keys.push_back((static_cast<uint64_t>(a) << 33) |
                     (static_cast<uint64_t>(b) << 1));
    }
  std::sort(keys.begin(), keys.end());
  std::vector<std::array<uint32_t, 2>> out;
  for (size_t i = 0; i < keys.size();) {
    uint64_t key = keys[i];
    uint32_t a = static_cast<uint32_t>(key >> 33);
    uint32_t b = static_cast<uint32_t>((key >> 1) & 0xFFFFFFFFu);
    size_t cnt = 0;
    while (i < keys.size() && keys[i] == key) { ++cnt; ++i; }
    if (cnt == 1) out.push_back({a, b});
  }
  return out;
}

uint64_t count_pinch_vertices(const PolyMesh& m) {
  const size_t V = m.verts.size();
  if (V == 0) return 0;
  std::vector<uint32_t> cnt(V, 0);
  for (const auto& f : m.faces)
    for (auto v : f.verts) cnt[v]++;

  std::vector<uint32_t> off(V + 1, 0);
  for (size_t i = 0; i < V; ++i) off[i + 1] = off[i] + cnt[i];
  std::vector<uint32_t> face_list(off[V]);
  std::vector<uint32_t> cursor = off;
  for (uint32_t fi = 0; fi < m.faces.size(); ++fi)
    for (auto v : m.faces[fi].verts) face_list[cursor[v]++] = fi;

  std::vector<uint32_t> parent, loc;
  uint64_t pinch = 0;
  for (uint32_t v = 0; v < V; ++v) {
    uint32_t b = off[v], e = off[v + 1];
    if (e - b <= 1) continue;
    loc.assign(face_list.begin() + b, face_list.begin() + e);
    parent.resize(loc.size());
    for (uint32_t k = 0; k < loc.size(); ++k) parent[k] = k;
    auto find = [&](uint32_t x) {
      while (parent[x] != x) { parent[x] = parent[parent[x]]; x = parent[x]; }
      return x;
    };
    for (uint32_t p = 0; p < loc.size(); ++p)
      for (uint32_t q = p + 1; q < loc.size(); ++q) {
        const Face& fp = m.faces[loc[p]];
        const Face& fq = m.faces[loc[q]];
        bool share = false;
        for (auto a : fp.verts)
          if (a != v)
            for (auto c : fq.verts)
              if (a == c) { share = true; break; }
        if (share) { uint32_t rp = find(p), rq = find(q); if (rp != rq) parent[rq] = rp; }
      }
    uint64_t comps = 0;
    for (uint32_t k = 0; k < loc.size(); ++k) if (find(k) == k) ++comps;
    if (comps > 1) ++pinch;
  }
  return pinch;
}

Vec3 newell_normal(const PolyMesh& m, const Face& f) {
  size_t n = f.verts.size();
  Vec3 o = m.verts[f.verts[0]];
  if (n == 3)
    return (m.verts[f.verts[1]] - o).cross(m.verts[f.verts[2]] - o).normalized();
  Vec3 norm;
  for (size_t i = 0; i < n; ++i) {
    Vec3 a = m.verts[f.verts[i]] - o;
    Vec3 b = m.verts[f.verts[(i + 1) % n]] - o;
    norm.x += (a.y - b.y) * (a.z + b.z);
    norm.y += (a.z - b.z) * (a.x + b.x);
    norm.z += (a.x - b.x) * (a.y + b.y);
  }
  return norm.normalized();
}

std::vector<Vec3> face_normals(const PolyMesh& m) {
  std::vector<Vec3> out(m.faces.size());
  for (size_t i = 0; i < m.faces.size(); ++i) out[i] = newell_normal(m, m.faces[i]);
  return out;
}

std::vector<double> face_areas(const PolyMesh& m) {
  std::vector<double> out(m.faces.size());
  for (size_t i = 0; i < m.faces.size(); ++i) {
    const Face& f = m.faces[i];
    Vec3 o = m.verts[f.verts[0]];
    Vec3 sum;
    for (size_t k = 1; k + 1 < f.verts.size(); ++k)
      sum += (m.verts[f.verts[k]] - o).cross(m.verts[f.verts[k + 1]] - o);
    out[i] = 0.5 * sum.len();
  }
  return out;
}

std::vector<std::vector<Vec3>> corner_normals(const PolyMesh& m) {
  std::vector<std::vector<Vec3>> out(m.faces.size());
  if (m.faces.empty()) return out;

  std::vector<Vec3> fn = face_normals(m);
  std::vector<double> fa = face_areas(m);
  const bool smooth = m.smooth_angle_deg.has_value();
  const double cos_thresh = smooth ? std::cos(deg2rad(*m.smooth_angle_deg)) : 1.0;

  std::vector<std::vector<uint32_t>> vert_faces(m.verts.size());
  for (uint32_t fi = 0; fi < m.faces.size(); ++fi)
    for (auto v : m.faces[fi].verts) vert_faces[v].push_back(fi);

  for (size_t fi = 0; fi < m.faces.size(); ++fi) {
    const Face& f = m.faces[fi];
    size_t n = f.verts.size();
    out[fi].resize(n);
    for (size_t ci = 0; ci < n; ++ci) {
      if (!smooth) {
        out[fi][ci] = fn[fi].is_finite() ? fn[fi] : Vec3{0, 0, 1};
        continue;
      }
      uint32_t v = f.verts[ci];
      Vec3 acc = fn[fi] * std::max(fa[fi], 1e-12);
      double wsum = std::max(fa[fi], 1e-12);
      for (uint32_t fj : vert_faces[v]) {
        if (fj == fi) continue;
        if (fn[fi].dot(fn[fj]) < cos_thresh - 1e-6) continue;
        double w = (m.weighted_normals ? std::max(fa[fj], 1e-12) : 1.0);
        acc += fn[fj] * w;
        wsum += w;
      }
      Vec3 n = (acc / (wsum <= 0 ? 1.0 : wsum)).normalized();
      out[fi][ci] = n.is_finite() ? n : fn[fi];
    }
  }
  return out;
}

namespace {
Face make_tri_face(const Face& parent, uint32_t a, uint32_t b, uint32_t c) {
  Face f;
  f.verts.push_back(a);
  f.verts.push_back(b);
  f.verts.push_back(c);
  f.lineage = parent.lineage;
  f.tags = parent.tags;
  f.op_id = parent.op_id;
  f.mat_id = parent.mat_id;
  if (parent.uvs.size() == parent.verts.size()) {
    for (size_t pi = 0; pi < parent.verts.size(); ++pi) {
      uint32_t pv = parent.verts[pi];
      for (int k = 0; k < 3; ++k) {
        uint32_t idx = (k == 0 ? a : (k == 1 ? b : c));
        if (idx == pv) f.uvs.push_back(parent.uvs[pi]);
      }
    }
    if (f.uvs.size() != 3) f.uvs.clear();
  }
  return f;
}
}  // namespace

PolyMesh triangulated(const PolyMesh& m) {
  PolyMesh out;
  out.verts = m.verts;
  out.materials = m.materials;
  out.smooth_angle_deg = m.smooth_angle_deg;
  out.weighted_normals = m.weighted_normals;
  out.next_lineage = m.next_lineage;

  for (const auto& f : m.faces) {
    size_t n = f.verts.size();
    if (n == 3) { out.faces.push_back(f); continue; }
    if (n == 4) {
      uint32_t v0 = f.verts[0], v1 = f.verts[1], v2 = f.verts[2], v3 = f.verts[3];
      double d02 = (m.verts[v0] - m.verts[v2]).len_sq();
      double d13 = (m.verts[v1] - m.verts[v3]).len_sq();
      if (d02 <= d13) {
        out.faces.push_back(make_tri_face(f, v0, v1, v2));
        out.faces.push_back(make_tri_face(f, v0, v2, v3));
      } else {
        out.faces.push_back(make_tri_face(f, v1, v2, v3));
        out.faces.push_back(make_tri_face(f, v1, v3, v0));
      }
      continue;
    }

    Vec3 nrm = newell_normal(m, f);
    if (!nrm.is_finite()) nrm = Vec3{0, 0, 1};
    Vec3 axis = std::abs(nrm.x) < 0.9 ? Vec3{1, 0, 0} : Vec3{0, 1, 0};
    Vec3 u = nrm.cross(axis).normalized();
    Vec3 v = nrm.cross(u).normalized();
    std::vector<double> px(n), py(n);
    for (size_t i = 0; i < n; ++i) {
      Vec3 d = m.verts[f.verts[i]] - m.verts[f.verts[0]];
      px[i] = d.dot(u);
      py[i] = d.dot(v);
    }
    std::vector<uint32_t> rem;
    for (uint32_t x : f.verts) rem.push_back(x);
    size_t guard = n * n + 10;
    while (rem.size() > 2 && guard-- > 0) {
      bool clipped = false;
      size_t k = rem.size();
      for (size_t i = 0; i < k; ++i) {
        uint32_t ia = rem[i], ib = rem[(i + 1) % k], ic = rem[(i + 2) % k];
        double cross = (px[ib] - px[ia]) * (py[ic] - py[ia]) -
                       (py[ib] - py[ia]) * (px[ic] - px[ia]);
        if (cross <= 1e-12) continue;
        bool inside = false;
        for (uint32_t j : rem) {
          if (j == ia || j == ib || j == ic) continue;
          double s = (px[ib] - px[ia]) * (py[j] - py[ia]) -
                     (py[ib] - py[ia]) * (px[j] - px[ia]);
          double t = (px[ic] - px[ib]) * (py[j] - py[ib]) -
                     (py[ic] - py[ib]) * (px[j] - px[ib]);
          double r = (px[ia] - px[ic]) * (py[j] - py[ic]) -
                     (py[ia] - py[ic]) * (px[j] - px[ic]);
          if (s >= 0 && t >= 0 && r >= 0) { inside = true; break; }
        }
        if (!inside) {
          out.faces.push_back(make_tri_face(f, ia, ib, ic));
          rem.erase(rem.begin() + static_cast<std::ptrdiff_t>((i + 1) % k));
          clipped = true;
          break;
        }
      }
      if (!clipped) break;
    }
    if (rem.size() > 2)
      for (size_t i = 1; i + 1 < rem.size(); ++i)
        out.faces.push_back(make_tri_face(f, rem[0], rem[i], rem[i + 1]));
  }
  return out;
}

double signed_volume(const PolyMesh& m) {
  Aabb b = m.bounds();
  if (!b.is_valid()) return 0.0;
  Vec3 o = b.center();
  double vol6 = 0.0;
  for (const auto& f : m.faces)
    for (size_t i = 1; i + 1 < f.verts.size(); ++i) {
      Vec3 a = m.verts[f.verts[0]] - o;
      Vec3 bv = m.verts[f.verts[i]] - o;
      Vec3 c = m.verts[f.verts[i + 1]] - o;
      vol6 += a.dot(bv.cross(c));
    }
  return vol6 / 6.0;
}

double surface_area(const PolyMesh& m) {
  std::vector<double> fa = face_areas(m);
  double s = 0.0;
  for (double a : fa) s += a;
  return s;
}

namespace {
uint64_t count_shells(const PolyMesh& m) {
  size_t F = m.faces.size();
  if (F == 0) return 0;
  std::vector<uint32_t> parent(F);
  std::iota(parent.begin(), parent.end(), 0u);
  auto find = [&](uint32_t x) {
    while (parent[x] != x) { parent[x] = parent[parent[x]]; x = parent[x]; }
    return x;
  };
  struct ER { uint64_t key; uint32_t face; };
  std::vector<ER> recs;
  recs.reserve(F * 4);
  for (uint32_t fi = 0; fi < F; ++fi)
    for (size_t i = 0; i < m.faces[fi].verts.size(); ++i) {
      uint32_t u = m.faces[fi].verts[i];
      uint32_t v = m.faces[fi].verts[(i + 1) % m.faces[fi].verts.size()];
      uint32_t a = u < v ? u : v, b = u < v ? v : u;
      recs.push_back({(static_cast<uint64_t>(a) << 33) |
                          (static_cast<uint64_t>(b) << 1), fi});
    }
  std::sort(recs.begin(), recs.end(),
            [](const ER& x, const ER& y) { return x.key < y.key; });
  for (size_t i = 1; i < recs.size(); ++i)
    if (recs[i].key == recs[i - 1].key) {
      uint32_t rp = find(recs[i].face), rq = find(recs[i - 1].face);
      if (rp != rq) parent[rq] = rp;
    }
  uint64_t comps = 0;
  for (uint32_t i = 0; i < F; ++i) if (find(i) == i) ++comps;
  return comps;
}
}  // namespace

Invariants compute_invariants(const PolyMesh& m) {
  Invariants inv;
  inv.V = m.verts.size();
  inv.F = m.faces.size();
  EdgeStats es = analyze_edges(m);
  inv.E = es.unique_edges;
  inv.boundary_edges = es.boundary_edges;
  inv.non_manifold_edges = es.non_manifold_edges;
  inv.inconsistent_edges = es.inconsistent_edges;
  inv.non_manifold_verts = count_pinch_vertices(m);
  inv.signed_volume = signed_volume(m);
  inv.surface_area = surface_area(m);
  inv.shells = count_shells(m);

  long long euler = static_cast<long long>(inv.V) - static_cast<long long>(inv.E) +
                    static_cast<long long>(inv.F);
  inv.genus = 0;
  if (inv.boundary_edges == 0 && inv.F > 0 &&
      2 * static_cast<long long>(inv.shells) >= euler)
    inv.genus = std::max(0, static_cast<int>(
        (2 * static_cast<long long>(inv.shells) - euler) / 2));

  inv.consistent_winding = (inv.inconsistent_edges == 0);
  inv.watertight = inv.F > 0 && inv.boundary_edges == 0 && inv.non_manifold_edges == 0 &&
                   inv.non_manifold_verts == 0 && inv.consistent_winding;
  if (inv.surface_area > 0.0 && std::isfinite(inv.signed_volume)) {
    double c = inv.signed_volume / std::pow(inv.surface_area, 1.5);
    inv.compactness = c;
    inv.has_volume = std::isfinite(c) && c > 1e-9;
  }
  return inv;
}

}  // namespace pf