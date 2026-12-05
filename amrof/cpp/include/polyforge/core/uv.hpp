// Simple conformal-ish UV projection.
#pragma once

#include "polyforge/core/polymesh.hpp"

namespace pf {

// Planar projection onto dominant axis; UVs normalized into [0,1]^2.
void planar_uv(PolyMesh& m);

// Orthographic box projection by face normal dominance.
void box_uv(PolyMesh& m);

}  // namespace pf