// Mesh topology, invariants, welding, triangulation, normals.
#pragma once

#include <array>
#include <cstdint>
#include <vector>

#include "polyforge/core/polymesh.hpp"

namespace pf {

struct Invariants {
  uint64_t V = 0, E = 0, F = 0;
  uint64_t boundary_edges = 0;
  uint64_t non_manifold_edges = 0;
  uint64_t non_manifold_verts = 0;
  uint64_t inconsistent_edges = 0;
  uint64_t shells = 0;
  int genus = 0;
  double signed_volume = 0.0;
  double surface_area = 0.0;
  double compactness = 0.0;
  bool consistent_winding = false;
  bool watertight = false;
  bool has_volume = false;
};

struct WeldStats {
  uint64_t input_verts = 0, output_verts = 0, merged = 0;
};

// Weld coincident vertices within tol using a deterministic X-sorted sweep
// (zero hash maps; bit-exact index output across platforms). Remaps face verts.
WeldStats weld_vertices(PolyMesh& m, double tol = 1e-6);

// Analyze undirected edges via packed-u64 sort-sweep (OPT-01).
struct EdgeStats {
  uint64_t unique_edges = 0;
  uint64_t boundary_edges = 0;       // referenced by exactly 1 face
  uint64_t non_manifold_edges = 0;   // referenced by > 2 faces
  uint64_t inconsistent_edges = 0;   // 2 faces but same winding direction
};
EdgeStats analyze_edges(const PolyMesh& m);

// Collect boundary edges as (a,b) undirected vertex pairs.
std::vector<std::array<uint32_t, 2>> boundary_edges(const PolyMesh& m);

// Count non-manifold pinch vertices via flat CSR corner Union-Find (OPT-10).
uint64_t count_pinch_vertices(const PolyMesh& m);

Vec3 newell_normal(const PolyMesh& m, const Face& f);
std::vector<Vec3> face_normals(const PolyMesh& m);
std::vector<double> face_areas(const PolyMesh& m);

// Per-corner shading normals (area + vertex-angle weighted, smooth-angle gated).
std::vector<std::vector<Vec3>> corner_normals(const PolyMesh& m);

// Triangulate all faces (quads: shorter diagonal; n-gons: ear clipping).
PolyMesh triangulated(const PolyMesh& m);

double signed_volume(const PolyMesh& m);
double surface_area(const PolyMesh& m);

Invariants compute_invariants(const PolyMesh& m);

}  // namespace pf