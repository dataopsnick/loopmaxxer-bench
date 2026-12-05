#include "polyforge/core/uv.hpp"

#include <cmath>

#include "polyforge/core/mesh_ops.hpp"

namespace pf {

void planar_uv(PolyMesh& m) {
  Aabb b = m.bounds();
  if (!b.is_valid()) return;
  Vec3 s = b.size();
  int drop = (s.x < s.y && s.x < s.z) ? 0 : (s.y < s.z ? 1 : 2);
  for (auto& f : m.faces) {
    f.uvs.clear();
    for (auto vi : f.verts) {
      Vec3 p = m.verts[vi];
      float uu = 0, vv = 0;
      if (drop == 0) {
        uu = static_cast<float>((p.y - b.min.y) / (s.y > 1e-12 ? s.y : 1.0));
        vv = static_cast<float>((p.z - b.min.z) / (s.z > 1e-12 ? s.z : 1.0));
      } else if (drop == 1) {
        uu = static_cast<float>((p.x - b.min.x) / (s.x > 1e-12 ? s.x : 1.0));
        vv = static_cast<float>((p.z - b.min.z) / (s.z > 1e-12 ? s.z : 1.0));
      } else {
        uu = static_cast<float>((p.x - b.min.x) / (s.x > 1e-12 ? s.x : 1.0));
        vv = static_cast<float>((p.y - b.min.y) / (s.y > 1e-12 ? s.y : 1.0));
      }
      f.uvs.push_back({uu, vv});
    }
  }
}

void box_uv(PolyMesh& m) {
  Aabb b = m.bounds();
  if (!b.is_valid()) return;
  Vec3 s = b.size();
  for (auto& f : m.faces) {
    Vec3 n = newell_normal(m, f);
    int axis = std::abs(n.x) >= std::abs(n.y) && std::abs(n.x) >= std::abs(n.z)
                   ? 0 : (std::abs(n.y) >= std::abs(n.z) ? 1 : 2);
    f.uvs.clear();
    for (auto vi : f.verts) {
      Vec3 p = m.verts[vi];
      float uu = 0, vv = 0;
      if (axis == 0) {
        uu = static_cast<float>((p.y - b.min.y) / (s.y > 1e-12 ? s.y : 1.0));
        vv = static_cast<float>((p.z - b.min.z) / (s.z > 1e-12 ? s.z : 1.0));
      } else if (axis == 1) {
        uu = static_cast<float>((p.x - b.min.x) / (s.x > 1e-12 ? s.x : 1.0));
        vv = static_cast<float>((p.z - b.min.z) / (s.z > 1e-12 ? s.z : 1.0));
      } else {
        uu = static_cast<float>((p.x - b.min.x) / (s.x > 1e-12 ? s.x : 1.0));
        vv = static_cast<float>((p.y - b.min.y) / (s.y > 1e-12 ? s.y : 1.0));
      }
      f.uvs.push_back({uu, vv});
    }
  }
}

}  // namespace pf