// Flat 64-byte-node binary BVH over triangles with iterative traversal.
#pragma once

#include <array>
#include <cstdint>
#include <vector>

#include "polyforge/core/polymesh.hpp"

namespace pf {

class TriBvh {
 public:
  // 64 bytes: Aabb (48B) + left_or_start + right + count + pad (16B).
  struct Node {
    double bmin[3];
    double bmax[3];
    int32_t left_or_start = 0;
    int32_t right = -1;
    int32_t count = 0;
    int32_t pad = 0;
  };

  void build(const PolyMesh& m);

  // Nearest hit distance along direction d (unnormalized); false if no hit.
  bool raycast(const Vec3& o, const Vec3& d, double& t) const;

  // True if an infinite ray from o along d intersects an odd number of faces.
  bool ray_parity(const Vec3& o, const Vec3& d) const;

  bool empty() const { return m_nodes.empty(); }
  Aabb bounds() const { return m_bounds; }
  const std::vector<Vec3>& verts() const { return m_verts; }

 private:
  struct Tri {
    std::array<uint32_t, 3> v;
    Aabb box;
  };
  int build_node(int begin, int end, int depth);
  static bool slab_hit(const Node& n, const Vec3& o, const Vec3& inv_d, double& tmin,
                       double& tmax);
  bool tri_hit(uint32_t ti, const Vec3& o, const Vec3& d, double& t) const;

  std::vector<Vec3> m_verts;
  std::vector<Tri> m_tris;
  std::vector<Node> m_nodes;
  Aabb m_bounds;
};

}  // namespace pf