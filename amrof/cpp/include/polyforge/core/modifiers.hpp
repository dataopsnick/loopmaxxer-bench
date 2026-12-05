// Topological and deform modifiers over PolyMesh.
#pragma once

#include <string>
#include <vector>

#include "polyforge/core/csg.hpp"
#include "polyforge/core/polymesh.hpp"

namespace pf {

PolyMesh transform(const PolyMesh& m, const Trs& trs);
PolyMesh translate(const PolyMesh& m, double x, double y, double z);
PolyMesh rotate(const PolyMesh& m, double rx, double ry, double rz);
PolyMesh scale(const PolyMesh& m, double sx, double sy, double sz);

// Face selection by predicate.
enum class FaceSel { All, Top, Bottom, Sides, Front, Back, Left, Right };
std::vector<uint32_t> select_faces(const PolyMesh& m, FaceSel sel);

std::vector<uint32_t> select_faces_by_tag(const PolyMesh& m, const std::string& tag);

// Extrude selected faces by a world-space offset direction.
PolyMesh extrude_faces(const PolyMesh& m, const std::vector<uint32_t>& sel, const Vec3& offset);

// Catmull-Clark subdivision (1 level).
PolyMesh subdivide_catmull_clark(const PolyMesh& m);

// QEM decimation to a target triangle count.
PolyMesh decimate(const PolyMesh& m, size_t target_tris);

}  // namespace pf