#include "polyforge/core/modifiers.hpp"

#include <algorithm>
#include <cmath>
#include <map>
#include <set>

#include "polyforge/core/mesh_ops.hpp"

namespace pf {

PolyMesh transform(const PolyMesh& m, const Trs& trs) {
  PolyMesh o = m;
  for (auto& v : o.verts) v = trs.apply(v);
  return o;
}

PolyMesh translate(const PolyMesh& m, double x, double y, double z) {
  Trs t = Trs::identity();
  t.translation[0] = x;
  t.translation[1] = y;
  t.translation[2] = z;
  return transform(m, t);
}

PolyMesh rotate(const PolyMesh& m, double rx, double ry, double rz) {
  Trs t = Trs::identity();
  Quat q = Quat::from_euler_xyz(rx, ry, rz);
  t.rotation[0] = q.x;
  t.rotation[1] = q.y;
  t.rotation[2] = q.z;
  t.rotation[3] = q.w;
  return transform(m, t);
}

PolyMesh scale(const PolyMesh& m, double sx, double sy, double sz) {
  Trs t = Trs::identity();
  t.scale[0] = sx;
  t.scale[1] = sy;
  t.scale[2] = sz;
  return transform(m, t);
}

std::vector<uint32_t> select_faces(const PolyMesh& m, FaceSel sel) {
  std::vector<uint32_t> out;
  for (uint32_t fi = 0; fi < m.faces.size(); ++fi) {
    Vec3 n = newell_normal(m, m.faces[fi]);
    bool pick = false;
    switch (sel) {
      case FaceSel::All: pick = true; break;
      case FaceSel::Top: pick = n.z > 0.7; break;
      case FaceSel::Bottom: pick = n.z < -0.7; break;
      case FaceSel::Sides: pick = std::abs(n.z) < 0.3; break;
      case FaceSel::Front: pick = n.y < -0.7; break;
      case FaceSel::Back: pick = n.y > 0.7; break;
      case FaceSel::Left: pick = n.x < -0.7; break;
      case FaceSel::Right: pick = n.x > 0.7; break;
    }
    if (pick) out.push_back(fi);
  }
  return out;
}

std::vector<uint32_t> select_faces_by_tag(const PolyMesh& m, const std::string& tag) {
  std::vector<uint32_t> out;
  for (uint32_t fi = 0; fi < m.faces.size(); ++fi)
    if (m.faces[fi].has_tag(tag)) out.push_back(fi);
  return out;
}

PolyMesh extrude_faces(const PolyMesh& m, const std::vector<uint32_t>& sel, const Vec3& offset) {
  PolyMesh o = m;
  if (sel.empty() || offset.len() < 1e-12) return o;

  std::set<uint32_t> sset(sel.begin(), sel.end());
  std::set<uint32_t> sverts;
  std::map<uint64_t, std::vector<uint32_t>> edge_faces;
  for (uint32_t fi = 0; fi < m.faces.size(); ++fi) {
    const Face& f = m.faces[fi];
    for (size_t i = 0; i < f.verts.size(); ++i) {
      uint32_t u = f.verts[i], v = f.verts[(i + 1) % f.verts.size()];
      uint32_t a = u < v ? u : v, b = u < v ? v : u;
      edge_faces[(static_cast<uint64_t>(a) << 33) | (static_cast<uint64_t>(b) << 1)]
          .push_back(fi);
    }
  }
  for (auto fi : sset)
    for (auto v : m.faces[fi].verts) sverts.insert(v);

  std::map<uint32_t, uint32_t> newv;
  for (uint32_t vx : sverts) {
    newv[vx] = static_cast<uint32_t>(o.verts.size());
    o.verts.push_back(m.verts[vx] + offset);
  }

  for (auto fi : sset) {
    Face nf = o.faces[fi];
    nf.verts.clear();
    for (auto v : m.faces[fi].verts) nf.verts.push_back(newv[v]);
    o.faces[fi] = nf;
  }

  for (auto fi : sset) {
    const Face& f = m.faces[fi];
    for (size_t i = 0; i < f.verts.size(); ++i) {
      uint32_t u = f.verts[i], v = f.verts[(i + 1) % f.verts.size()];
      uint32_t a = u < v ? u : v, b = u < v ? v : u;
      const auto& faces = edge_faces[(static_cast<uint64_t>(a) << 33) |
                                     (static_cast<uint64_t>(b) << 1)];
      bool interior = false;
      for (auto of : faces)
        if (of != fi && sset.count(of)) { interior = true; break; }
      if (interior) continue;
      Face wall;
      wall.verts.push_back(u);
      wall.verts.push_back(v);
      wall.verts.push_back(newv[v]);
      wall.verts.push_back(newv[u]);
      wall.mat_id = f.mat_id;
      wall.lineage = o.claim_lineage();
      o.faces.push_back(std::move(wall));
    }
  }
  return o;
}

PolyMesh subdivide_catmull_clark(const PolyMesh& m) {
  size_t V = m.verts.size();
  size_t F = m.faces.size();

  std::vector<Vec3> face_pts(F);
  for (size_t fi = 0; fi < F; ++fi) {
    Vec3 c;
    for (auto v : m.faces[fi].verts) c += m.verts[v];
    face_pts[fi] = c / static_cast<double>(m.faces[fi].verts.size());
  }

  std::map<uint64_t, Vec3> edge_ep, edge_fps;
  std::map<uint64_t, int> edge_fc;
  for (size_t fi = 0; fi < F; ++fi)
    for (size_t i = 0; i < m.faces[fi].verts.size(); ++i) {
      uint32_t u = m.faces[fi].verts[i], v = m.faces[fi].verts[(i + 1) % m.faces[fi].verts.size()];
      uint32_t a = u < v ? u : v, b = u < v ? v : u;
      uint64_t key = (static_cast<uint64_t>(a) << 33) | (static_cast<uint64_t>(b) << 1);
      if (!edge_fc.count(key)) edge_ep[key] = m.verts[u] + m.verts[v];
      edge_fps[key] += face_pts[fi];
      edge_fc[key]++;
    }

  // New vertex positions for old vertices.
  std::vector<Vec3> old_new(V);
  std::vector<int> edge_count(V, 0);
  for (auto& kv : edge_fc) {
    uint32_t a = static_cast<uint32_t>(kv.first >> 33);
    uint32_t b = static_cast<uint32_t>((kv.first >> 1) & 0xFFFFFFFFu);
    edge_count[a]++;
    edge_count[b]++;
  }
  std::vector<Vec3> sum_fp(V), sum_em(V);
  for (size_t fi = 0; fi < F; ++fi)
    for (auto v : m.faces[fi].verts) sum_fp[v] += face_pts[fi];
  for (auto& kv : edge_fc) {
    uint32_t a = static_cast<uint32_t>(kv.first >> 33);
    uint32_t b = static_cast<uint32_t>((kv.first >> 1) & 0xFFFFFFFFu);
    Vec3 mid = edge_ep[kv.first] * 0.5;
    sum_em[a] += mid;
    sum_em[b] += mid;
  }
  for (size_t v = 0; v < V; ++v) {
    int n = edge_count[v];
    if (n == 0) { old_new[v] = m.verts[v]; continue; }
    Vec3 Fv = sum_fp[v] / static_cast<double>(n);
    Vec3 Rv = sum_em[v] / static_cast<double>(n);
    old_new[v] = (Fv + Rv * 2.0 + m.verts[v] * static_cast<double>(n - 3)) /
                 static_cast<double>(n);
  }

  PolyMesh o;
  o.materials = m.materials;
  o.smooth_angle_deg = m.smooth_angle_deg;
  o.weighted_normals = m.weighted_normals;
  o.verts = old_new;

  // Edge point vertices.
  std::map<uint64_t, uint32_t> edge_idx;
  for (auto& kv : edge_fc) {
    uint32_t idx = static_cast<uint32_t>(o.verts.size());
    edge_idx[kv.first] = idx;
    Vec3 ep = (edge_ep[kv.first] + edge_fps[kv.first]) /
              static_cast<double>(2 + edge_fc[kv.first]);
    o.verts.push_back(ep);
  }
  // Face point vertices.
  uint32_t face_base = static_cast<uint32_t>(o.verts.size());
  for (size_t fi = 0; fi < F; ++fi) o.verts.push_back(face_pts[fi]);

  for (size_t fi = 0; fi < F; ++fi) {
    uint32_t fp = face_base + static_cast<uint32_t>(fi);
    const Face& f = m.faces[fi];
    size_t n = f.verts.size();
    for (size_t j = 0; j < n; ++j) {
      uint32_t vc = f.verts[j];
      uint32_t vp = f.verts[(j + n - 1) % n];
      uint32_t vn = f.verts[(j + 1) % n];
      uint32_t a1 = vp < vc ? vp : vc, b1 = vp < vc ? vc : vp;
      uint32_t a2 = vc < vn ? vc : vn, b2 = vc < vn ? vn : vc;
      uint32_t e0 = edge_idx[(static_cast<uint64_t>(a1) << 33) | (static_cast<uint64_t>(b1) << 1)];
      uint32_t e1 = edge_idx[(static_cast<uint64_t>(a2) << 33) | (static_cast<uint64_t>(b2) << 1)];
      Face q;
      q.verts.push_back(vc);
      q.verts.push_back(e0);
      q.verts.push_back(fp);
      q.verts.push_back(e1);
      q.mat_id = f.mat_id;
      q.lineage = o.claim_lineage();
      o.faces.push_back(std::move(q));
    }
  }
  return o;
}

PolyMesh decimate(const PolyMesh& m, size_t target_tris) {
  PolyMesh t = triangulated(m);
  if (t.faces.size() <= target_tris) return t;
  // Naive shortest-edge collapse with a safety budget.
  size_t budget = (t.faces.size() - target_tris) * 4 + t.verts.size() * 2;
  while (t.faces.size() > target_tris && budget-- > 0) {
    // find shortest edge
    uint64_t best = ~0ull;
    uint32_t bu = 0, bv = 0;
    double bl = 1e300;
    for (const auto& f : t.faces)
      for (size_t i = 0; i < f.verts.size(); ++i) {
        uint32_t u = f.verts[i], v = f.verts[(i + 1) % f.verts.size()];
        if (u == v) continue;
        uint32_t a = u < v ? u : v, b = u < v ? v : u;
        uint64_t key = (static_cast<uint64_t>(a) << 32) | b;
        if (key == best) continue;
        double l = (t.verts[u] - t.verts[v]).len_sq();
        if (l < bl) { bl = l; best = key; bu = a; bv = b; }
      }
    if (best == ~0ull) break;
    // merge bv -> bu
    t.verts[bu] = (t.verts[bu] + t.verts[bv]) * 0.5;
    std::vector<Face> nf;
    for (auto& f : t.faces) {
      Face g = f;
      bool dup = false;
      for (size_t i = 0; i < g.verts.size(); ++i) {
        if (g.verts[i] == bv) g.verts[i] = bu;
      }
      for (size_t i = 0; i < g.verts.size(); ++i)
        for (size_t k = i + 1; k < g.verts.size(); ++k)
          if (g.verts[i] == g.verts[k]) dup = true;
      if (!dup && g.verts.size() == 3) nf.push_back(g);
    }
    if (nf.size() >= t.faces.size()) break;
    t.faces = std::move(nf);
  }
  // Compress vertices (drop unreferenced).
  std::vector<uint32_t> used(t.verts.size(), 0xFFFFFFFFu);
  std::vector<Vec3> nv;
  std::vector<uint32_t> remap(t.verts.size());
  for (auto& f : t.faces)
    for (auto v : f.verts) used[v] = 0;
  for (size_t i = 0; i < t.verts.size(); ++i)
    if (used[i] == 0) { remap[i] = static_cast<uint32_t>(nv.size()); nv.push_back(t.verts[i]); }
  for (auto& f : t.faces)
    for (auto& v : f.verts) v = remap[v];
  t.verts = std::move(nv);
  return t;
}

}  // namespace pf