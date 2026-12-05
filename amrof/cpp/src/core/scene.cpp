#include "polyforge/core/scene.hpp"

#include <cmath>

#include "polyforge/core/mesh_ops.hpp"

namespace pf {

const char* unit_symbol(Unit u) {
  switch (u) {
    case Unit::Micrometer: return "um";
    case Unit::Millimeter: return "mm";
    case Unit::Centimeter: return "cm";
    case Unit::Meter: return "m";
    case Unit::Inch: return "in";
    case Unit::Foot: return "ft";
  }
  return "m";
}

double unit_meters(Unit u) {
  switch (u) {
    case Unit::Micrometer: return 1e-6;
    case Unit::Millimeter: return 1e-3;
    case Unit::Centimeter: return 1e-2;
    case Unit::Meter: return 1.0;
    case Unit::Inch: return 0.0254;
    case Unit::Foot: return 0.3048;
  }
  return 1.0;
}

SceneSnapshot Scene::snapshot() const {
  SceneSnapshot s;
  s.parts = parts;
  s.scalars = scalars;
  return s;
}

void Scene::restore(const SceneSnapshot& s) {
  parts = s.parts;
  scalars = s.scalars;
  revision++;
}

void Scene::push_undo() {
  undo_stack_.push_back(snapshot());
  if (undo_stack_.size() > 64) undo_stack_.pop_front();
}

bool Scene::undo() {
  if (undo_stack_.empty()) return false;
  restore(undo_stack_.back());
  undo_stack_.pop_back();
  return true;
}

void Scene::set_part(const std::string& name, const PolyMesh& m) {
  if (parts.count(name) == 0) push_undo();
  parts[name] = m;
  revision++;
}

bool Scene::has_part(const std::string& name) const { return parts.count(name) != 0; }

const PolyMesh& Scene::part(const std::string& name) const {
  static const PolyMesh empty;
  auto it = parts.find(name);
  return it == parts.end() ? empty : it->second;
}

void Scene::remove_part(const std::string& name) {
  if (parts.erase(name)) revision++;
}

std::vector<std::string> Scene::part_names() const {
  std::vector<std::string> out;
  for (const auto& kv : parts) out.push_back(kv.first);
  return out;
}

std::string Scene::summary() const {
  std::string s = std::to_string(parts.size()) + " parts";
  for (const auto& kv : parts) {
    Invariants iv = compute_invariants(kv.second);
    s += " | " + kv.first + ": verts=" + std::to_string(kv.second.verts.size()) +
         " faces=" + std::to_string(kv.second.faces.size()) +
         " manifold=" + (iv.watertight ? "YES" : "NO") +
         " vol=" + std::to_string(iv.signed_volume);
  }
  return s;
}

}  // namespace pf