// Topological face with lineage provenance and semantic tags.
#pragma once

#include <array>
#include <cstdint>
#include <string>
#include <vector>

#include "polyforge/core/smallvec.hpp"

namespace pf {

struct Face {
  SmallVec<uint32_t, 4> verts;      // CCW vertex indices into PolyMesh::verts
  uint64_t lineage = 0;             // persistent topological provenance ID
  SmallVec<std::string, 2> tags;    // semantic labels
  uint32_t op_id = 0;               // creating op sequence (reused as tag index in CSG)
  uint16_t mat_id = 0;              // index into PolyMesh::materials
  std::vector<std::array<float, 2>> uvs;  // empty or length == verts.size()

  bool has_tags() const { return !tags.empty(); }
  bool has_tag(const std::string& s) const {
    for (std::size_t i = 0; i < tags.size(); ++i) if (tags[i] == s) return true;
    return false;
  }
};

}  // namespace pf