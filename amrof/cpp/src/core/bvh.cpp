#include "polyforge/core/bvh.hpp"

#include <algorithm>
#include <cmath>

#include "polyforge/core/mesh_ops.hpp"

namespace pf {

namespace {
constexpr int kLeaf = 8;
inline double vcomp(const Vec3& v, int a) { return a == 0 ? v.x : (a == 1 ? v.y : v.z); }
}

void TriBvh::build(const PolyMesh& m) {
  m_nodes.clear();
  m_tris.clear();
  m_bounds = Aabb::empty();
  if (m.faces.empty()) return;

  PolyMesh t = triangulated(m);
  m_verts = t.verts;
  for (const auto& f : t.faces) {
    Tri tri;
    tri.v = {f.verts[0], f.verts[1], f.verts[2]};
    tri.box = Aabb::empty();
    for (uint32_t vi : tri.v) tri.box.include(m_verts[vi]);
    m_tris.push_back(tri);
  }
  m_bounds = Aabb::empty();
  for (const auto& tr : m_tris) m_bounds.include(tr.box);

  m_nodes.reserve(m_tris.size());
  if (!m_tris.empty()) build_node(0, static_cast<int>(m_tris.size()), 0);
}

int TriBvh::build_node(int begin, int end, int depth) {
  int idx = static_cast<int>(m_nodes.size());
  m_nodes.push_back(Node{});
  Aabb box = Aabb::empty();
  for (int i = begin; i < end; ++i) box.include(m_tris[i].box);
  m_nodes[static_cast<size_t>(idx)].bmin[0] = box.min.x;
  m_nodes[static_cast<size_t>(idx)].bmin[1] = box.min.y;
  m_nodes[static_cast<size_t>(idx)].bmin[2] = box.min.z;
  m_nodes[static_cast<size_t>(idx)].bmax[0] = box.max.x;
  m_nodes[static_cast<size_t>(idx)].bmax[1] = box.max.y;
  m_nodes[static_cast<size_t>(idx)].bmax[2] = box.max.z;

  if (end - begin <= kLeaf || depth > 48) {
    m_nodes[static_cast<size_t>(idx)].left_or_start = begin;
    m_nodes[static_cast<size_t>(idx)].count = end - begin;
    return idx;
  }

  Vec3 ext = box.size();
  int axis = (ext.x >= ext.y && ext.x >= ext.z) ? 0 : (ext.y >= ext.z ? 1 : 2);
  auto mid = m_tris.begin() + begin + (end - begin) / 2;
  auto cmp = [&](const Tri& a, const Tri& b) {
    double ca = vcomp(a.box.min, axis) + vcomp(a.box.max, axis);
    double cb = vcomp(b.box.min, axis) + vcomp(b.box.max, axis);
    return ca < cb;
  };
  std::nth_element(m_tris.begin() + begin, mid, m_tris.begin() + end, cmp);
  int split = begin + (end - begin) / 2;

  int left = build_node(begin, split, depth + 1);
  int right = build_node(split, end, depth + 1);
  m_nodes[static_cast<size_t>(idx)].left_or_start = left;
  m_nodes[static_cast<size_t>(idx)].right = right;
  return idx;
}

bool TriBvh::slab_hit(const Node& n, const Vec3& o, const Vec3& inv_d, double& tmin,
                      double& tmax) {
  for (int a = 0; a < 3; ++a) {
    double t0 = (n.bmin[a] - vcomp(o, a)) * vcomp(inv_d, a);
    double t1 = (n.bmax[a] - vcomp(o, a)) * vcomp(inv_d, a);
    if (vcomp(inv_d, a) < 0.0) std::swap(t0, t1);
    tmin = std::max(tmin, t0);
    tmax = std::min(tmax, t1);
    if (tmax < tmin) return false;
  }
  return true;
}

bool TriBvh::tri_hit(uint32_t ti, const Vec3& o, const Vec3& d, double& t) const {
  const Tri& tr = m_tris[ti];
  const Vec3& a = m_verts[tr.v[0]];
  const Vec3& b = m_verts[tr.v[1]];
  const Vec3& c = m_verts[tr.v[2]];
  Vec3 e1 = b - a, e2 = c - a;
  Vec3 p = d.cross(e2);
  double det = e1.dot(p);
  if (std::abs(det) < 1e-12) return false;
  double inv = 1.0 / det;
  Vec3 s = o - a;
  double u = s.dot(p) * inv;
  if (u < -1e-9 || u > 1.0 + 1e-9) return false;
  Vec3 q = s.cross(e1);
  double v = d.dot(q) * inv;
  if (v < -1e-9 || u + v > 1.0 + 1e-9) return false;
  double tt = e2.dot(q) * inv;
  if (tt < 1e-9) return false;
  t = tt;
  return true;
}

bool TriBvh::raycast(const Vec3& o, const Vec3& d, double& t) const {
  if (m_nodes.empty()) return false;
  Vec3 inv_d = {d.x != 0.0 ? 1.0 / d.x : 1e30, d.y != 0.0 ? 1.0 / d.y : 1e30,
                d.z != 0.0 ? 1.0 / d.z : 1e30};
  double best = 1e300;
  bool hit = false;
  int stack[64];
  int sp = 0;
  stack[sp++] = 0;
  while (sp > 0) {
    int idx = stack[--sp];
    const Node& n = m_nodes[static_cast<size_t>(idx)];
    double tmin = 0.0, tmax = best;
    if (!slab_hit(n, o, inv_d, tmin, tmax)) continue;
    if (n.count > 0) {
      for (int i = 0; i < n.count; ++i) {
        double tt = 0;
        if (tri_hit(static_cast<uint32_t>(n.left_or_start + i), o, d, tt) && tt < best) {
          best = tt;
          hit = true;
        }
      }
    } else {
      stack[sp++] = n.left_or_start;
      stack[sp++] = n.right;
    }
  }
  if (hit) t = best;
  return hit;
}

bool TriBvh::ray_parity(const Vec3& o, const Vec3& d) const {
  if (m_nodes.empty()) return false;
  Vec3 inv_d = {d.x != 0.0 ? 1.0 / d.x : 1e30, d.y != 0.0 ? 1.0 / d.y : 1e30,
                d.z != 0.0 ? 1.0 / d.z : 1e30};
  int hits = 0;
  int stack[64];
  int sp = 0;
  stack[sp++] = 0;
  while (sp > 0) {
    int idx = stack[--sp];
    const Node& n = m_nodes[static_cast<size_t>(idx)];
    double tmin = 0.0, tmax = 1e300;
    if (!slab_hit(n, o, inv_d, tmin, tmax)) continue;
    if (n.count > 0) {
      for (int i = 0; i < n.count; ++i) {
        double tt = 0;
        if (tri_hit(static_cast<uint32_t>(n.left_or_start + i), o, d, tt)) ++hits;
      }
    } else {
      stack[sp++] = n.left_or_start;
      stack[sp++] = n.right;
    }
  }
  return (hits & 1) == 1;
}

}  // namespace pf