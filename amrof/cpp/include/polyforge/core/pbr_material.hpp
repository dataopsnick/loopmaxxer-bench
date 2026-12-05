// Physically-based material with sRGB color channels (linear alpha).
#pragma once

#include <string>

namespace pf {

struct PbrMaterial {
  std::string name = "default";
  float color_srgb[4] = {0.78f, 0.80f, 0.84f, 1.0f};  // RGB sRGB, A linear
  float metallic = 0.0f;
  float roughness = 0.55f;
  float emissive_srgb[3] = {0.0f, 0.0f, 0.0f};
  float emissive_strength = 1.0f;
  float transmission = 0.0f;
  float ior = 1.5f;
  bool double_sided = false;
};

}  // namespace pf