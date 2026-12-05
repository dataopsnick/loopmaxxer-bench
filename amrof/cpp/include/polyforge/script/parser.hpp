// PolyForge DSL value model and entry point.
#pragma once

#include <memory>
#include <string>
#include <vector>

#include "polyforge/core/scene.hpp"

namespace pf {

struct Value {
  enum Kind { Num, Mesh, Bool, Str, List };
  Kind kind = Num;
  double num = 0.0;
  bool boolean = false;
  std::string str;
  std::vector<double> list;
  std::shared_ptr<PolyMesh> mesh;

  static Value number(double d) { Value v; v.kind = Num; v.num = d; return v; }
  static Value booleanv(bool b) { Value v; v.kind = Bool; v.boolean = b; return v; }
  static Value meshv(const PolyMesh& m) {
    Value v;
    v.kind = Mesh;
    v.mesh = std::make_shared<PolyMesh>(m);
    return v;
  }
  static Value stringv(const std::string& s) { Value v; v.kind = Str; v.str = s; return v; }
};

// Evaluate a script into a scene. On failure returns false and fills `error`.
bool eval_script(Scene& scene, const std::string& src, std::string& error);

}  // namespace pf