// Software z-buffer renderer producing an RGB PNG.
#pragma once

#include <cstdint>
#include <vector>

#include "polyforge/core/polymesh.hpp"

namespace pf {

// view: "iso", "front", "back", "left", "right", "top".
std::vector<uint8_t> render_png(const PolyMesh& m, int w, int h,
                                const char* view = "iso");

}  // namespace pf