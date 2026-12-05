#include <cmath>
#include <cstdio>
#include <string>

#include "polyforge/core/csg.hpp"
#include "polyforge/core/exporters.hpp"
#include "polyforge/core/importers.hpp"
#include "polyforge/core/mesh_ops.hpp"
#include "polyforge/core/png.hpp"
#include "polyforge/core/primitives.hpp"
#include "polyforge/core/remesh.hpp"
#include "polyforge/core/render.hpp"
#include "polyforge/core/scene.hpp"
#include "polyforge/script/parser.hpp"

using namespace pf;

static int failures = 0;
static void check(bool ok, const char* what) {
  if (!ok) { std::printf("FAIL: %s\n", what); ++failures; }
}

int main() {
  PolyMesh A = box(1, 1, 1), B = box(1, 1, 1);
  for (auto& v : B.verts) v.x += 0.5;
  check(std::abs(signed_volume(boolean_op(CsgOp::Union, A, B)) - 1.5) < 1e-6, "csg union vol");
  check(std::abs(signed_volume(boolean_op(CsgOp::Intersect, A, B)) - 0.5) < 1e-6, "csg intersect");
  check(std::abs(signed_volume(boolean_op(CsgOp::Difference, A, B)) - 0.5) < 1e-6, "csg difference");

  // DSL evaluation.
  Scene scene;
  scene.strict_manifold = false;  // boolean output uses the CSG front end (no full repair yet)
  std::string err;
  bool ok = eval_script(scene, "a = box(2,3,4)\nb = cylinder(1,1,5)\nc = union(a,b)\nw = 2.5\n", err);
  check(ok, "dsl eval ok");
  check(scene.has_part("a") && scene.has_part("c"), "dsl parts stored");
  check(std::abs(scene.scalars["w"] - 2.5) < 1e-9, "dsl scalar");
  scene = Scene{};
  ok = eval_script(scene, "_t = box(1,1,1)\n_t = cylinder(1,1,2)\nbox(1,1,1)\n", err);
  check(ok && scene.part_names().size() == 1, "dsl temporaries not stored");

  // STL binary round-trip.
  std::vector<uint8_t> stl = export_stl_binary(box(2, 3, 4));
  ImportResult imp = import_stl(stl);
  check(imp.ok, "stl import");
  if (imp.ok) {
    Invariants iv = compute_invariants(imp.mesh);
    double vol = signed_volume(imp.mesh);
    check(iv.watertight && std::abs(vol - 24.0) < 1e-4, "stl round-trip volume");
  }

  // OBJ round-trip.
  std::string obj = export_obj(box(1, 1, 1));
  ImportResult imp2 = import_obj(obj);
  check(imp2.ok && std::abs(signed_volume(imp2.mesh) - 1.0) < 1e-6, "obj round-trip");

  // GLB magic.
  std::vector<uint8_t> glb = export_glb(box(1, 1, 1), 0.001);
  check(glb.size() > 64 && glb[0] == 'g' && glb[1] == 'l' && glb[2] == 'T' && glb[3] == 'F',
        "glb magic");

  // PNG / render smoke.
  std::vector<uint8_t> img(64 * 64 * 3, 128);
  std::vector<uint8_t> png = encode_png_rgb(64, 64, img);
  check(png.size() > 8 && png[0] == 0x89 && png[1] == 'P' && png[2] == 'N' && png[3] == 'G',
        "png signature");
  std::vector<uint8_t> rp = render_png(sphere(1, 16, 12), 128, 128, "iso");
  check(rp.size() > 8 && rp[0] == 0x89, "render png");

  // Voxel remesh produces a watertight solid.
  PolyMesh vr = voxel_remesh(sphere(1.0, 16, 12));
  Invariants iv = compute_invariants(vr);
  std::printf("voxel_remesh: V=%llu F=%llu watertight=%d vol=%.4f\n",
              (unsigned long long)iv.V, (unsigned long long)iv.F, (int)iv.watertight,
              iv.signed_volume);
  check(iv.watertight, "voxel remesh watertight");

  if (failures == 0) { std::printf("OK: all phase-2 checks passed\n"); return 0; }
  std::printf("FAILED: %d checks\n", failures);
  return 1;
}