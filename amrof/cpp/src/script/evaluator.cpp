#include "polyforge/script/evaluator.hpp"

#include "polyforge/script/parser.hpp"

namespace pf {

EvalResult evaluate_scene(Scene& scene, const std::string& script) {
  EvalResult r;
  std::string err;
  bool ok = eval_script(scene, script, err);
  r.ok = ok;
  r.error = err;
  if (ok) r.output = scene.summary();
  return r;
}

}  // namespace pf