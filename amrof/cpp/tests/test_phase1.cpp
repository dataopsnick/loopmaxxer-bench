#include <cmath>
#include <cstdio>
#include <string>
#include <vector>

#include "polyforge/core/mesh_ops.hpp"
#include "polyforge/core/primitives.hpp"

using namespace pf;

static int failures = 0;

static void check(bool ok, const char* what) {
  if (!ok) {
    std::printf("FAIL: %s\n", what);
    ++failures;
  }
}

static void check_watertight(const PolyMesh& m, const char* name, double expect_vol_gt = 0.0) {
  Invariants inv = compute_invariants(m);
  std::printf("  %-12s V=%llu F=%llu B=%llu NM=%llu NMV=%llu vol=%.5f genus=%d shells=%llu\n",
              name, (unsigned long long)inv.V, (unsigned long long)inv.F,
              (unsigned long long)inv.boundary_edges,
              (unsigned long long)inv.non_manifold_edges,
              (unsigned long long)inv.non_manifold_verts, inv.signed_volume, inv.genus,
              (unsigned long long)inv.shells);
  check(inv.watertight, (std::string(name) + " watertight").c_str());
  check(inv.boundary_edges == 0, (std::string(name) + " no boundary").c_str());
  check(inv.non_manifold_edges == 0, (std::string(name) + " no nm edges").c_str());
  check(inv.non_manifold_verts == 0, (std::string(name) + " no pinch").c_str());
  if (expect_vol_gt > 0.0)
    check(inv.signed_volume > expect_vol_gt, (std::string(name) + " positive volume").c_str());
}

int main() {
  check_watertight(box(2, 3, 4), "box", 20.0);
  check_watertight(cylinder(1, 1, 2, 32), "cylinder", 6.0);
  check_watertight(cone(1, 2, 32), "cone", 2.0);
  check_watertight(sphere(1, 24, 16), "sphere", 4.0);
  check_watertight(torus(2, 0.5, 32, 16), "torus", 5.0);
  check_watertight(pipe(2, 1, 5, 32), "pipe", 40.0);
  check_watertight(spur_gear(12, 1, 3, 20.0, 0.0), "gear", 50.0);
  check_watertight(spur_gear(14, 1, 2, 20.0, 1.0), "gear_bore", 20.0);
  check_watertight(revolve({{0, 0}, {0.5, 0}, {0.5, 1}, {0, 1}}, 24), "revolve", 0.5);
  check_watertight(text3d("AB7", 0.0, 1.0, 0.4), "text3d", 0.0);

  // X-sorted weld determinism: coincident verts collapse.
  PolyMesh two = box(1, 1, 1);
  size_t before = two.verts.size();
  two.verts.push_back(two.verts[0]);
  WeldStats ws = weld_vertices(two, 1e-6);
  check(ws.input_verts == before + 1 && ws.output_verts == before, "weld merges duplicate");
  check(compute_invariants(two).watertight, "weld keeps box watertight");

  // Two tetrahedra touching at a single vertex => pinch detected.
  {
    PolyMesh t;
    t.verts = {{0, 0, 0}, {1, 0, 0}, {0, 1, 0}, {0, 0, 1},
               {-1, 0, 0}, {0, -1, 0}, {0, 0, -1}};
    t.add_face({0, 2, 1});
    t.add_face({0, 1, 3});
    t.add_face({0, 3, 2});
    t.add_face({1, 2, 3});
    t.add_face({0, 5, 4});
    t.add_face({0, 6, 5});
    t.add_face({0, 4, 6});
    t.add_face({4, 5, 6});
    Invariants inv = compute_invariants(t);
    std::printf("  pinch test: NMV=%llu\n", (unsigned long long)inv.non_manifold_verts);
    check(inv.non_manifold_verts >= 1, "pinch vertex detected");
  }

  if (failures == 0) {
    std::printf("OK: all phase-1 checks passed\n");
    return 0;
  }
  std::printf("FAILED: %d checks\n", failures);
  return 1;
}