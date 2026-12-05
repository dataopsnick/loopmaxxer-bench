#include "polyforge/core/remesh.hpp"

#include <algorithm>
#include <cmath>

#include "polyforge/core/bvh.hpp"
#include "polyforge/core/mesh_ops.hpp"

namespace pf {

PolyMesh plane_bisect(const PolyMesh& m, const Vec3& n, double offset) {
  PolyMesh t = triangulated(m);
  std::vector<Vec3> v;
  std::vector<uint16_t> mat;

  auto emit = [&](const Vec3& a, const Vec3& b, const Vec3& c, uint16_t mm) {
    v.push_back(a); v.push_back(b); v.push_back(c);
    mat.push_back(mm); mat.push_back(mm); mat.push_back(mm);
  };

  for (const auto& f : t.faces) {
    std::vector<Vec3> poly = {t.verts[f.verts[0]], t.verts[f.verts[1]],
                              t.verts[f.verts[2]]};
    std::vector<Vec3> out;
    for (size_t i = 0; i < poly.size(); ++i) {
      const Vec3& a = poly[i];
      const Vec3& b = poly[(i + 1) % poly.size()];
      double da = n.dot(a) - offset, db = n.dot(b) - offset;
      bool ia = da <= 1e-9, ib = db <= 1e-9;
      if (ia) out.push_back(a);
      if (ia != ib) out.push_back(a.lerp(b, da / (da - db)));
    }
    if (out.size() < 3) continue;
    uint16_t mm = f.mat_id < t.materials.size() ? f.mat_id : 0;
    for (size_t i = 1; i + 1 < out.size(); ++i)
      emit(out[0], out[i], out[i + 1], mm);
  }

  PolyMesh res;
  res.materials = t.materials;
  res.verts = v;
  for (size_t i = 0; i < v.size(); i += 3) {
    Face f;
    f.verts.push_back(static_cast<uint32_t>(i));
    f.verts.push_back(static_cast<uint32_t>(i + 1));
    f.verts.push_back(static_cast<uint32_t>(i + 2));
    f.mat_id = mat[i];
    f.lineage = res.claim_lineage();
    res.faces.push_back(std::move(f));
  }
  weld_vertices(res, 1e-6);

  // Cap the plane cut with a fan from the projected loop centroid.
  std::vector<Vec3> loop;
  for (auto& e : boundary_edges(res)) {
    const Vec3& a = res.verts[e[0]];
    const Vec3& b = res.verts[e[1]];
    if (std::abs(n.dot(a) - offset) < 1e-5 && std::abs(n.dot(b) - offset) < 1e-5) {
      loop.push_back(a);
      loop.push_back(b);
    }
  }
  if (loop.size() >= 3) {
    Vec3 c;
    for (auto& p : loop) c += p;
    c = c / static_cast<double>(loop.size());
    Vec3 u = n.cross(std::abs(n.x) < 0.9 ? Vec3{1, 0, 0} : Vec3{0, 1, 0}).normalized();
    Vec3 w = n.cross(u).normalized();
    std::vector<std::pair<double, size_t>> ang;
    for (size_t i = 0; i < loop.size(); ++i) {
      Vec3 d = loop[i] - c;
      ang.push_back({std::atan2(d.dot(w), d.dot(u)), i});
    }
    std::sort(ang.begin(), ang.end());
    uint32_t base = static_cast<uint32_t>(res.verts.size());
    res.verts.push_back(c);
    for (size_t i = 0; i < ang.size(); ++i) {
      uint32_t a = static_cast<uint32_t>(ang[i].second);
      uint32_t b = static_cast<uint32_t>(ang[(i + 1) % ang.size()].second);
      Face f;
      f.verts.push_back(base);
      f.verts.push_back(b);
      f.verts.push_back(a);
      f.lineage = res.claim_lineage();
      res.faces.push_back(std::move(f));
    }
  }
  return res;
}

PolyMesh voxel_remesh(const PolyMesh& m, double h) {
  Aabb bb = m.bounds();
  if (!bb.is_valid()) return m;
  if (h <= 0.0) h = bb.diagonal() / 28.0;
  Vec3 sz = bb.size();
  double mh = std::max({sz.x, sz.y, sz.z}) / h;
  if (mh > 96.0) h = std::max({sz.x, sz.y, sz.z}) / 96.0;
  bb = bb.expanded(h);

  int nx = std::max(2, static_cast<int>(std::ceil(bb.size().x / h)) + 2);
  int ny = std::max(2, static_cast<int>(std::ceil(bb.size().y / h)) + 2);
  int nz = std::max(2, static_cast<int>(std::ceil(bb.size().z / h)) + 2);
  if (static_cast<long long>(nx) * ny * nz > 3000000) nx = ny = nz = 44;

  TriBvh bvh;
  bvh.build(m);
  Vec3 org = bb.min;
  auto idx = [&](int x, int y, int z) { return (x * ny + y) * nz + z; };
  std::vector<char> inside(static_cast<size_t>(nx) * ny * nz, 0);
  for (int x = 0; x < nx; ++x)
    for (int y = 0; y < ny; ++y)
      for (int z = 0; z < nz; ++z) {
        Vec3 c{org.x + (x + 0.5) * h, org.y + (y + 0.5) * h, org.z + (z + 0.5) * h};
        if (bvh.ray_parity(c, Vec3{0.731, 0.518, 0.444})) inside[idx(x, y, z)] = 1;
      }

  int CXN = nx - 1, CYN = ny - 1, CZN = nz - 1;
  auto cell_id = [&](int x, int y, int z) { return (x * CYN + y) * CZN + z; };
  auto in_rng = [&](int x, int y, int z) {
    return x >= 0 && y >= 0 && z >= 0 && x < CXN && y < CYN && z < CZN;
  };
  auto at = [&](int x, int y, int z) {
    if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) return (char)0;
    return inside[idx(x, y, z)];
  };
  auto center = [&](int x, int y, int z) {
    return Vec3{org.x + (x + 0.5) * h, org.y + (y + 0.5) * h, org.z + (z + 0.5) * h};
  };

  PolyMesh out;
  out.materials = m.materials.empty() ? std::vector<PbrMaterial>{PbrMaterial{}} : m.materials;
  std::vector<int> cell_idx(static_cast<size_t>(CXN) * CYN * CZN, -1);

  static const int corners[8][3] = {{0,0,0},{1,0,0},{1,1,0},{0,1,0},
                                    {0,0,1},{1,0,1},{1,1,1},{0,1,1}};
  static const int edges[12][2] = {{0,1},{1,2},{2,3},{3,0},{4,5},{5,6},{6,7},{7,4},
                                   {0,4},{1,5},{2,6},{3,7}};
  for (int x = 0; x < CXN; ++x)
    for (int y = 0; y < CYN; ++y)
      for (int z = 0; z < CZN; ++z) {
        char c[8];
        bool mixed = false;
        for (int k = 0; k < 8; ++k) {
          c[k] = at(x + corners[k][0], y + corners[k][1], z + corners[k][2]);
          if (k > 0 && c[k] != c[0]) mixed = true;
        }
        if (!mixed) continue;
        Vec3 sum;
        int cnt = 0;
        for (auto& e : edges) {
          if (c[e[0]] != c[e[1]]) {
            sum += center(x + corners[e[0]][0], y + corners[e[0]][1], z + corners[e[0]][2]);
            sum += center(x + corners[e[1]][0], y + corners[e[1]][1], z + corners[e[1]][2]);
            cnt += 2;
          }
        }
        if (cnt == 0) continue;
        cell_idx[cell_id(x, y, z)] = static_cast<int>(out.verts.size());
        out.verts.push_back(sum / static_cast<double>(cnt));
      }

  auto emit_edge_quad = [&](int c[4][3], const Vec3& outward) {
    uint32_t vi[4];
    for (int k = 0; k < 4; ++k) {
      if (!in_rng(c[k][0], c[k][1], c[k][2])) return;
      int ci = cell_idx[cell_id(c[k][0], c[k][1], c[k][2])];
      if (ci < 0) return;
      vi[k] = static_cast<uint32_t>(ci);
    }
    Vec3 n = (out.verts[vi[1]] - out.verts[vi[0]]).cross(out.verts[vi[2]] - out.verts[vi[0]]);
    if (n.dot(outward) < 0) std::swap(vi[1], vi[3]);
    Face f;
    for (int k = 0; k < 4; ++k) f.verts.push_back(vi[k]);
    f.lineage = out.claim_lineage();
    out.faces.push_back(std::move(f));
  };

  for (int x = 0; x < nx - 1; ++x)
    for (int y = 0; y < ny; ++y)
      for (int z = 0; z < nz; ++z) {
        char a = at(x, y, z), b = at(x + 1, y, z);
        if (a == b) continue;
        int c[4][3] = {{x, y - 1, z - 1}, {x, y, z - 1}, {x, y, z}, {x, y - 1, z}};
        emit_edge_quad(c, Vec3{(a ? 1.0 : -1.0), 0, 0});
      }
  for (int x = 0; x < nx; ++x)
    for (int y = 0; y < ny - 1; ++y)
      for (int z = 0; z < nz; ++z) {
        char a = at(x, y, z), b = at(x, y + 1, z);
        if (a == b) continue;
        int c[4][3] = {{x - 1, y, z - 1}, {x, y, z - 1}, {x, y, z}, {x - 1, y, z}};
        emit_edge_quad(c, Vec3{0, (a ? 1.0 : -1.0), 0});
      }
  for (int x = 0; x < nx; ++x)
    for (int y = 0; y < ny; ++y)
      for (int z = 0; z < nz - 1; ++z) {
        char a = at(x, y, z), b = at(x, y, z + 1);
        if (a == b) continue;
        int c[4][3] = {{x - 1, y - 1, z}, {x, y - 1, z}, {x, y, z}, {x - 1, y, z}};
        emit_edge_quad(c, Vec3{0, 0, (a ? 1.0 : -1.0)});
      }

  weld_vertices(out, 1e-6);
  if (out.verts.empty()) return m;
  return out;
}

}  // namespace pf