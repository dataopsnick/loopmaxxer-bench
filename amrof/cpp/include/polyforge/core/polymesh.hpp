// Core polygon-mesh container.
#pragma once

#include <cstdint>
#include <initializer_list>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "polyforge/core/face.hpp"
#include "polyforge/core/math.hpp"
#include "polyforge/core/pbr_material.hpp"

namespace pf {

struct PolyMesh {
  std::vector<Vec3> verts;
  std::vector<Face> faces;
  std::vector<PbrMaterial> materials;
  std::optional<double> smooth_angle_deg = 35.0;  // nullopt => flat shading
  bool weighted_normals = true;
  uint64_t next_lineage = 1;

  void ensure_material() { if (materials.empty()) materials.push_back(PbrMaterial{}); }

  uint64_t claim_lineage() { return next_lineage++; }

  Aabb bounds() const {
    Aabb b;
    for (const auto& v : verts) b.include(v);
    return b;
  }

  // Add a face from a range of vertex indices, tagging it and returning its index.
  Face& add_face(std::initializer_list<uint32_t> idx, std::uint16_t mat = 0) {
    Face f;
    for (auto i : idx) f.verts.push_back(i);
    f.lineage = claim_lineage();
    f.mat_id = mat;
    faces.push_back(std::move(f));
    return faces.back();
  }

  // Ensure this mesh has a default material, for freshness of `.materials`.
  bool valid() const {
    for (const auto& v : verts) if (!v.is_finite()) return false;
    for (const auto& f : faces) if (f.verts.size() < 3) return false;
    return true;
  }
};

}  // namespace pf