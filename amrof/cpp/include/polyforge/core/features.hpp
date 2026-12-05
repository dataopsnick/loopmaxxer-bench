// CAD feature compiler (coplanar planes, cylinders) and lint.
#pragma once

#include <string>
#include <vector>

#include "polyforge/core/polymesh.hpp"

namespace pf {

struct CylinderFeature {
  Vec3 axis;
  Vec3 center;
  double radius = 0.0;
  bool is_bore = false;
};

struct FeatureReport {
  std::vector<Vec3> plane_normals;
  std::vector<CylinderFeature> cylinders;
};

// Detect dominant coplanar patches and cylindrical bore/boss features.
FeatureReport extract_features(const PolyMesh& m);

struct LintReport {
  std::vector<std::string> codes;
};

LintReport lint_part(const PolyMesh& m);

}  // namespace pf