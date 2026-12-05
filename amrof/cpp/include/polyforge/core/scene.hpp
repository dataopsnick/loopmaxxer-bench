// Copy-on-write scene container for DSL evaluation and snapshots.
#pragma once

#include <deque>
#include <map>
#include <string>
#include <vector>

#include "polyforge/core/polymesh.hpp"

namespace pf {

enum class Unit { Micrometer, Millimeter, Centimeter, Meter, Inch, Foot };

const char* unit_symbol(Unit u);
double unit_meters(Unit u);

struct SceneSnapshot {
  std::map<std::string, PolyMesh> parts;
  std::map<std::string, double> scalars;
};

struct Scene {
  std::map<std::string, PolyMesh> parts;
  std::map<std::string, double> scalars;
  Unit unit = Unit::Meter;
  bool strict_manifold = true;
  bool allow_fs_import = false;
  std::string fs_import_root;
  size_t max_faces_per_part = 200000;
  size_t max_statements = 4096;
  uint64_t revision = 0;

  SceneSnapshot snapshot() const;
  void restore(const SceneSnapshot& s);
  void push_undo();
  bool undo();

  void set_part(const std::string& name, const PolyMesh& m);
  bool has_part(const std::string& name) const;
  const PolyMesh& part(const std::string& name) const;
  void remove_part(const std::string& name);
  std::vector<std::string> part_names() const;
  std::string summary() const;

 private:
  std::deque<SceneSnapshot> undo_stack_;
};

}  // namespace pf