// Minimal dependency-free PNG encoder (8-bit RGB).
#pragma once

#include <cstdint>
#include <vector>

namespace pf {

// rgb must contain w*h*3 bytes (row-major RGB). Returns a valid PNG byte stream.
std::vector<uint8_t> encode_png_rgb(int w, int h, const std::vector<uint8_t>& rgb);

}  // namespace pf