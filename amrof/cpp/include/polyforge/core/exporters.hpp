// Asset exporters (STL, OBJ, GLB).
#pragma once

#include <cstdint>
#include <string>
#include <vector>

#include "polyforge/core/polymesh.hpp"

namespace pf {

std::vector<uint8_t> export_stl_binary(const PolyMesh& m);
std::string export_stl_ascii(const PolyMesh& m);
std::string export_obj(const PolyMesh& m);

// glTF 2.0 binary (.glb) with Y-up mapping and unit scaling.
std::vector<uint8_t> export_glb(const PolyMesh& m, double meters_per_unit = 1.0);

}  // namespace pf