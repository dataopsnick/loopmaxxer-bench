// Localized-arrangement constructive solid geometry.
#pragma once

#include "polyforge/core/polymesh.hpp"

namespace pf {

enum class CsgOp { Union, Difference, Intersect };

// A op B. Returns a manifold mesh (welded, coincident/opposing triangles removed).
PolyMesh boolean_op(CsgOp op, const PolyMesh& A, const PolyMesh& B);

}  // namespace pf