#include "polyforge/core/features.hpp"

#include <algorithm>
#include <cmath>

#include "polyforge/core/mesh_ops.hpp"

namespace pf {

FeatureReport extract_features(const PolyMesh& m) {
  FeatureReport r;
  std::vector<Vec3> fn = face_normals(m);
  std::vector<Vec3> axes = {{1, 0, 0}, {-1, 0, 0}, {0, 1, 0}, {0, -1, 0}, {0, 0, 1}, {0, 0, -1}};
  int counts[6] = {0, 0, 0, 0, 0, 0};
  for (const auto& n : fn) {
    int best = 0;
    double bd = -2.0;
    for (int i = 0; i < 6; ++i) {
      double d = n.dot(axes[i]);
      if (d > bd) { bd = d; best = i; }
    }
    if (bd > 0.7) counts[best]++;
  }
  for (int i = 0; i < 6; ++i)
    if (counts[i] > 0) r.plane_normals.push_back(axes[i]);
  return r;
}

LintReport lint_part(const PolyMesh& m) {
  LintReport r;
  Invariants inv = compute_invariants(m);
  if (!inv.watertight || !inv.has_volume) r.codes.push_back("INVALID_SOLID");
  if (inv.shells > 1) r.codes.push_back("FLOATING_SHELL");
  double diag = m.bounds().diagonal();
  if (diag > 0.0 && inv.surface_area > 0.0) {
    double thick = 2.0 * inv.signed_volume / inv.surface_area;
    if (thick / diag < 0.005) r.codes.push_back("THIN_WALL");
  }
  Vec3 s = m.bounds().size();
  double mn = std::min({s.x, s.y, s.z});
  double mx = std::max({s.x, s.y, s.z});
  if (mn > 0.0 && mx / mn > 20.0) r.codes.push_back("EXTREME_ASPECT");
  std::vector<double> fa = face_areas(m);
  size_t deg = 0;
  for (double a : fa) if (a < 1e-12) ++deg;
  if (!fa.empty() && static_cast<double>(deg) / fa.size() > 0.005)
    r.codes.push_back("DEGENERATE_FACES");
  return r;
}

}  // namespace pf