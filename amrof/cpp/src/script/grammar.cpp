#include "polyforge/script/grammar.hpp"

namespace pf {

std::string grammar_reference(const std::string& topic) {
  if (topic == "deform") {
    return "Deform topic\n"
           "  subdiv(mesh)         Catmull-Clark one level\n"
           "  remesh(mesh, [h])    voxel remesh of a solid\n"
           "  decimate(mesh, n)    collapse to ~n triangles\n";
  }
  if (topic == "scene") {
    return "Scene topic\n"
           "  Parts are stored by assignment: flange = box(20, 10, 4)\n"
           "  Numbers persist as scalars: wall = 3.5\n"
           "  underscore names are local temporaries.\n";
  }
  return "PolyForge3D language reference\n"
         "  assignment : name = expr\n"
         "  solids     : box(sx[ ,sy,sz]) cylinder([r1, r2, ]h) cone(r,h)\n"
         "               sphere(r) torus(R,r) pipe(ro,ri,h) gear(z,m,h)\n"
         "  transforms : translate(mesh,x,y,z) rotate(mesh,rx,ry,rz) scale(mesh,s[ ,sy,sz])\n"
         "  boolean    : union(a,b) difference(a,b) intersect(a,b)\n"
         "  math       : + - * / sin cos tan sqrt abs min max pow pi\n";
}

}  // namespace pf