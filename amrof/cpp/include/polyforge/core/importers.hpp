// Asset importers (STL, OBJ).
#pragma once

#include <cstdint>
#include <string>
#include <vector>

#include "polyforge/core/polymesh.hpp"

namespace pf {

struct ImportResult {
  PolyMesh mesh;
  bool ok = false;
  std::string error;
};

ImportResult import_stl(const std::vector<uint8_t>& bytes);
ImportResult import_obj(const std::string& text);

}  // namespace pf