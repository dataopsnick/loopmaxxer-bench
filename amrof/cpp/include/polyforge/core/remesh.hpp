// Voxel remeshing and planar bisection.
#pragma once

#include "polyforge/core/polymesh.hpp"

namespace pf {

// Clip a solid to the half-space dot(n, x) <= offset, sealing the cut with a cap.
PolyMesh plane_bisect(const PolyMesh& m, const Vec3& n, double offset);

// Surface-nets style voxel remesh (watertight reconstruction at grid resolution).
PolyMesh voxel_remesh(const PolyMesh& m, double h = 0.0);

}  // namespace pf