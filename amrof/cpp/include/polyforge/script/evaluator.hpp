// Convenience wrapper around eval_script.
#pragma once

#include <string>

#include "polyforge/core/scene.hpp"

namespace pf {

struct EvalResult {
  bool ok = false;
  std::string error;
  std::string output;
};

EvalResult evaluate_scene(Scene& scene, const std::string& script);

}  // namespace pf