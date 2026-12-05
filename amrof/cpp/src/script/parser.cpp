#include "polyforge/script/parser.hpp"

#include <cmath>
#include <map>

#include "polyforge/core/csg.hpp"
#include "polyforge/core/mesh_ops.hpp"
#include "polyforge/core/modifiers.hpp"
#include "polyforge/core/primitives.hpp"
#include "polyforge/core/remesh.hpp"
#include "polyforge/script/lexer.hpp"

namespace pf {

namespace {

struct Parser {
  Scene& scene;
  std::vector<Token> t;
  size_t p = 0;
  std::map<std::string, Value> locals;
  std::string err;
  int part_counter = 1;

  explicit Parser(Scene& s) : scene(s) {}

  bool fail(const std::string& m) { err = m; return false; }
  Token& cur() { return t[p]; }
  void adv() { if (p + 1 < t.size()) ++p; }
  bool is(Token::Kind k) const { return t[p].kind == k; }
  void skip_sep() { while (is(Token::Newline) || is(Token::Semicolon)) adv(); }
  bool at_end() const { return is(Token::End); }

  Value run();
  Value parse_expr();
  Value parse_term();
  Value parse_unary();
  Value parse_primary();
  Value call(const std::string& name);
  void store(const std::string& name, const Value& v);
};

Value num(double d) { return Value::number(d); }

Value Parser::parse_unary() {
  if (is(Token::Minus)) { adv(); return num(-parse_unary().num); }
  if (is(Token::Plus)) { adv(); return parse_unary(); }
  return parse_primary();
}

Value Parser::parse_term() {
  Value lhs = parse_unary();
  while (is(Token::Star) || is(Token::Slash)) {
    Token::Kind k = cur().kind;
    adv();
    Value rhs = parse_unary();
    if (k == Token::Star) lhs = num(lhs.num * rhs.num);
    else lhs = num(rhs.num != 0.0 ? lhs.num / rhs.num : 0.0);
  }
  return lhs;
}

Value Parser::parse_expr() {
  Value lhs = parse_term();
  while (is(Token::Plus) || is(Token::Minus)) {
    Token::Kind k = cur().kind;
    adv();
    Value rhs = parse_term();
    if (k == Token::Plus) lhs = num(lhs.num + rhs.num);
    else lhs = num(lhs.num - rhs.num);
  }
  return lhs;
}

Value Parser::parse_primary() {
  if (is(Token::Num)) {
    double d = cur().num;
    adv();
    return num(d);
  }
  if (is(Token::LParen)) {
    adv();
    Value v = parse_expr();
    if (!is(Token::RParen)) fail("expected ')'");
    adv();
    return v;
  }
  if (is(Token::Ident)) {
    std::string name = cur().text;
    adv();
    if (is(Token::LParen)) return call(name);
    auto it = locals.find(name);
    if (it != locals.end()) return it->second;
    if (name == "pi") return num(kPi);
    if (scene.has_part(name)) return Value::meshv(scene.part(name));
    auto sc = scene.scalars.find(name);
    if (sc != scene.scalars.end()) return num(sc->second);
    fail("unknown identifier: " + name);
    return num(0.0);
  }
  fail("unexpected token");
  return num(0.0);
}

Value Parser::call(const std::string& name) {
  adv();  // consume '('
  std::vector<Value> args;
  if (!is(Token::RParen)) {
    while (true) {
      args.push_back(parse_expr());
      if (is(Token::Comma)) { adv(); continue; }
      break;
    }
  }
  if (!is(Token::RParen)) { fail("expected ')'"); return num(0.0); }
  adv();

  auto N = [&](size_t i, double d = 0.0) {
    return i < args.size() && args[i].kind == Value::Num ? args[i].num : d;
  };
  auto mesh_arg = [&](size_t i) -> PolyMesh* {
    return i < args.size() && args[i].mesh ? args[i].mesh.get() : nullptr;
  };

  if (name == "sqrt") return num(std::sqrt(N(0)));
  if (name == "sin") return num(std::sin(N(0)));
  if (name == "cos") return num(std::cos(N(0)));
  if (name == "tan") return num(std::tan(N(0)));
  if (name == "asin") return num(std::asin(N(0)));
  if (name == "acos") return num(std::acos(N(0)));
  if (name == "atan") return num(std::atan(N(0)));
  if (name == "atan2") return num(std::atan2(N(0), N(1)));
  if (name == "abs") return num(std::abs(N(0)));
  if (name == "deg") return num(rad2deg(N(0)));
  if (name == "rad") return num(deg2rad(N(0)));
  if (name == "min") return num(std::min(N(0), N(1)));
  if (name == "max") return num(std::max(N(0), N(1)));
  if (name == "floor") return num(std::floor(N(0)));
  if (name == "ceil") return num(std::ceil(N(0)));
  if (name == "pow") return num(std::pow(N(0), N(1)));
  if (name == "exp") return num(std::exp(N(0)));
  if (name == "log") return num(std::log(N(0)));

  if (name == "box") {
    double sx = N(0), sy = args.size() > 1 ? N(1) : sx, sz = args.size() > 2 ? N(2) : sx;
    return Value::meshv(box(sx, sy, sz));
  }
  if (name == "cylinder") {
    if (args.size() >= 3)
      return Value::meshv(cylinder(N(0), N(1), N(2), args.size() > 3 ? static_cast<int>(N(3)) : 32));
    return Value::meshv(cylinder(N(0), N(0), N(1), args.size() > 2 ? static_cast<int>(N(2)) : 32));
  }
  if (name == "cone")
    return Value::meshv(cone(N(0), N(1), args.size() > 2 ? static_cast<int>(N(2)) : 32));
  if (name == "sphere")
    return Value::meshv(sphere(N(0), args.size() > 1 ? static_cast<int>(N(1)) : 24,
                               args.size() > 2 ? static_cast<int>(N(2)) : 16));
  if (name == "torus")
    return Value::meshv(torus(N(0), N(1), args.size() > 2 ? static_cast<int>(N(2)) : 32,
                              args.size() > 3 ? static_cast<int>(N(3)) : 16));
  if (name == "pipe")
    return Value::meshv(pipe(N(0), N(1), N(2), args.size() > 3 ? static_cast<int>(N(3)) : 32));
  if (name == "gear")
    return Value::meshv(spur_gear(static_cast<int>(N(0)), N(1), N(2),
                                  args.size() > 3 ? N(3) : 20.0, args.size() > 4 ? N(4) : 0.0));
  if (name == "text")
    return Value::meshv(text3d("", 0.0, N(0, 1.0), N(1, 1.0)));

  if (name == "translate" || name == "move") {
    if (PolyMesh* mm = mesh_arg(0)) return Value::meshv(translate(*mm, N(1), N(2), N(3)));
    fail("translate needs a mesh"); return num(0.0);
  }
  if (name == "rotate") {
    if (PolyMesh* mm = mesh_arg(0)) return Value::meshv(rotate(*mm, N(1), N(2), N(3)));
    fail("rotate needs a mesh"); return num(0.0);
  }
  if (name == "scale") {
    if (PolyMesh* mm = mesh_arg(0)) {
      double sx = N(1), sy = args.size() > 2 ? N(2) : sx, sz = args.size() > 3 ? N(3) : sx;
      return Value::meshv(scale(*mm, sx, sy, sz));
    }
    fail("scale needs a mesh"); return num(0.0);
  }
  if (name == "union" || name == "add") {
    if (mesh_arg(0) && mesh_arg(1))
      return Value::meshv(boolean_op(CsgOp::Union, *mesh_arg(0), *mesh_arg(1)));
    fail("union needs meshes"); return num(0.0);
  }
  if (name == "difference" || name == "sub") {
    if (mesh_arg(0) && mesh_arg(1))
      return Value::meshv(boolean_op(CsgOp::Difference, *mesh_arg(0), *mesh_arg(1)));
    fail("difference needs meshes"); return num(0.0);
  }
  if (name == "intersect") {
    if (mesh_arg(0) && mesh_arg(1))
      return Value::meshv(boolean_op(CsgOp::Intersect, *mesh_arg(0), *mesh_arg(1)));
    fail("intersect needs meshes"); return num(0.0);
  }
  if (name == "subdiv") {
    if (PolyMesh* mm = mesh_arg(0)) return Value::meshv(subdivide_catmull_clark(*mm));
    fail("subdiv needs a mesh"); return num(0.0);
  }
  if (name == "decimate") {
    if (PolyMesh* mm = mesh_arg(0))
      return Value::meshv(decimate(*mm, static_cast<size_t>(N(1))));
    fail("decimate needs a mesh"); return num(0.0);
  }
  if (name == "remesh") {
    if (PolyMesh* mm = mesh_arg(0)) return Value::meshv(voxel_remesh(*mm, N(1)));
    fail("remesh needs a mesh"); return num(0.0);
  }

  fail("unknown function: " + name);
  return num(0.0);
}

void Parser::store(const std::string& name, const Value& v) {
  locals[name] = v;
  if (name.empty() || name[0] == '_') return;
  if (v.kind == Value::Mesh) {
    if (scene.strict_manifold && !v.mesh->faces.empty()) {
      Invariants iv = compute_invariants(*v.mesh);
      if (!iv.watertight) {
        fail("manifold violation in part '" + name + "'");
        return;
      }
    }
    scene.set_part(name, *v.mesh);
  } else if (v.kind == Value::Num && std::isfinite(v.num)) {
    scene.scalars[name] = v.num;
  }
}

Value Parser::run() {
  skip_sep();
  while (!at_end()) {
    if (is(Token::Ident) && p + 1 < t.size() && t[p + 1].kind == Token::Assign) {
      std::string name = cur().text;
      adv();
      adv();
      Value v = parse_expr();
      if (!err.empty()) return num(0.0);
      store(name, v);
    } else {
      Value v = parse_expr();
      if (!err.empty()) return num(0.0);
      if (v.kind == Value::Mesh)
        scene.set_part("part" + std::to_string(part_counter++), *v.mesh);
    }
    if (is(Token::Newline) || is(Token::Semicolon)) skip_sep();
    else if (!at_end()) { fail("expected newline"); return num(0.0); }
  }
  return num(1.0);
}

}  // namespace

bool eval_script(Scene& scene, const std::string& src, std::string& error) {
  SceneSnapshot snap = scene.snapshot();
  Parser p(scene);
  p.t = lex(src);
  p.run();
  error = p.err;
  if (!p.err.empty()) { scene.restore(snap); return false; }
  return true;
}

}  // namespace pf