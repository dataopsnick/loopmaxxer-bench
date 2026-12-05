// polyforge — clean-room CLI.
#include <cstdio>
#include <cstring>
#include <fstream>
#include <iostream>
#include <iterator>
#include <sstream>
#include <string>
#include <vector>

#include "polyforge/core/exporters.hpp"
#include "polyforge/core/features.hpp"
#include "polyforge/core/importers.hpp"
#include "polyforge/core/mesh_ops.hpp"
#include "polyforge/core/render.hpp"
#include "polyforge/core/scene.hpp"
#include "polyforge/script/evaluator.hpp"
#include "polyforge/script/grammar.hpp"

using namespace pf;

namespace {

std::string read_file(const std::string& path) {
  std::ifstream f(path, std::ios::binary);
  if (!f) return "";
  std::ostringstream ss;
  ss << f.rdbuf();
  return ss.str();
}

int write_bytes(const std::string& path, const std::vector<uint8_t>& data) {
  std::ofstream f(path, std::ios::binary);
  if (!f) return 1;
  f.write(reinterpret_cast<const char*>(data.data()),
          static_cast<std::streamsize>(data.size()));
  return f.good() ? 0 : 1;
}

int usage() {
  std::printf(
      "polyforge — PolyForge3D geometry kernel CLI\n"
      "  polyforge build -f <script> [--export <path>] [--preview <png>] [--units <u>] [--permissive]\n"
      "  polyforge analyze <mesh_file>\n"
      "  polyforge audit <mesh_file>\n"
      "  polyforge grammar [--topic <name>]\n");
  return 2;
}

int do_build(int argc, char** argv) {
  std::string script, file, export_path, preview, units;
  bool permissive = false;
  for (int i = 2; i < argc; ++i) {
    std::string a = argv[i];
    if (a == "-f") { if (i + 1 < argc) file = argv[++i]; }
    else if (a == "--export") { if (i + 1 < argc) export_path = argv[++i]; }
    else if (a == "--preview") { if (i + 1 < argc) preview = argv[++i]; }
    else if (a == "--units") { if (i + 1 < argc) units = argv[++i]; }
    else if (a == "--permissive") permissive = true;
    else script = a;
  }
  if (file.empty() && script.empty()) { std::fprintf(stderr, "build: no script\n"); return usage(); }
  script = file.empty() ? script : read_file(file);
  if (script.empty()) { std::fprintf(stderr, "build: empty script\n"); return 1; }

  Scene scene;
  scene.strict_manifold = !permissive;
  if (units == "mm") scene.unit = Unit::Millimeter;
  else if (units == "cm") scene.unit = Unit::Centimeter;
  else if (units == "um") scene.unit = Unit::Micrometer;
  else if (units == "in") scene.unit = Unit::Inch;
  else if (units == "ft") scene.unit = Unit::Foot;

  EvalResult r = evaluate_scene(scene, script);
  if (!r.ok) {
    std::fprintf(stderr, "eval error: %s\n", r.error.c_str());
    return r.error.find("manifold") != std::string::npos ? 3 : 1;
  }
  std::printf("%s\n", scene.summary().c_str());
  auto names = scene.part_names();
  if (!export_path.empty() && !names.empty()) {
    const PolyMesh& m = scene.part(names.front());
    std::string ext = export_path.substr(export_path.find_last_of('.') + 1);
    int rc = 0;
    if (ext == "stl") rc = write_bytes(export_path, export_stl_binary(m));
    else if (ext == "obj") {
      std::ofstream f(export_path);
      f << export_obj(m);
    } else if (ext == "glb" || ext == "gltf")
      rc = write_bytes(export_path, export_glb(m, unit_meters(scene.unit)));
    else { std::fprintf(stderr, "unsupported export: %s\n", ext.c_str()); return 1; }
    if (rc) { std::fprintf(stderr, "export failed\n"); return 1; }
    std::printf("exported %s\n", export_path.c_str());
  }
  if (!preview.empty() && !names.empty()) {
    if (write_bytes(preview, render_png(scene.part(names.front()), 512, 512))) return 1;
  }
  return 0;
}

int do_analyze(int argc, char** argv, bool audit) {
  if (argc < 3) return usage();
  std::string path = argv[2];
  ImportResult imp;
  if (path.size() >= 4 && path.substr(path.size() - 4) == ".obj") {
    imp = import_obj(read_file(path));
  } else {
    std::ifstream f(path, std::ios::binary);
    std::vector<uint8_t> bytes((std::istreambuf_iterator<char>(f)),
                               std::istreambuf_iterator<char>());
    imp = import_stl(bytes);
  }
  if (!imp.ok) { std::fprintf(stderr, "import error: %s\n", imp.error.c_str()); return 1; }
  Invariants iv = compute_invariants(imp.mesh);
  std::printf("verts=%llu faces=%llu edges=%llu\n", (unsigned long long)iv.V,
              (unsigned long long)iv.F, (unsigned long long)iv.E);
  std::printf("watertight=%s genus=%d shells=%llu\n", iv.watertight ? "YES" : "NO", iv.genus,
              (unsigned long long)iv.shells);
  std::printf("boundary=%llu non_manifold_edges=%llu pinch_verts=%llu\n",
              (unsigned long long)iv.boundary_edges, (unsigned long long)iv.non_manifold_edges,
              (unsigned long long)iv.non_manifold_verts);
  std::printf("volume=%.6f surface_area=%.6f\n", iv.signed_volume, iv.surface_area);
  FeatureReport fr = extract_features(imp.mesh);
  std::printf("planes=%zu cylinders=%zu\n", fr.plane_normals.size(), fr.cylinders.size());
  if (audit) {
    LintReport lr = lint_part(imp.mesh);
    std::printf("lint: %s\n", lr.codes.empty() ? "PASS" : "FAIL");
    for (auto& c : lr.codes) std::printf("  - %s\n", c.c_str());
  }
  return 0;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc < 2) return usage();
  std::string cmd = argv[1];
  if (cmd == "build") return do_build(argc, argv);
  if (cmd == "analyze") return do_analyze(argc, argv, false);
  if (cmd == "audit") return do_analyze(argc, argv, true);
  if (cmd == "grammar") {
    std::string topic;
    for (int i = 2; i < argc; ++i)
      if (std::strcmp(argv[i], "--topic") == 0 && i + 1 < argc) topic = argv[++i];
    std::printf("%s\n", grammar_reference(topic).c_str());
    return 0;
  }
  std::fprintf(stderr, "unknown command: %s\n", cmd.c_str());
  return usage();
}