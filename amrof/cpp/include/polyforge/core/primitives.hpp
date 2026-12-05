// Procedural solids and surfaces (clean-room deterministic construction).
#pragma once

#include <array>
#include <string>
#include <vector>

#include "polyforge/core/polymesh.hpp"

namespace pf {

PolyMesh box(double sx, double sy, double sz);

// r_bot/r_top <= 1e-9 handled as apexes (cone). Z-aligned in [-h/2, +h/2].
PolyMesh cylinder(double r_bot, double r_top, double h, int segs = 32);
PolyMesh cone(double r, double h, int segs = 32);

// UV sphere (south/north poles + quad rings).
PolyMesh sphere(double r, int u_segs = 24, int v_segs = 16);

// Torus in the XY plane.
PolyMesh torus(double major_r, double minor_r, int major_segs = 32, int minor_segs = 16);

// Genus-1 hollow cylinder (0 < r_in < r_out).
PolyMesh pipe(double r_out, double r_in, double h, int segs = 32);

// Lathe a 2D (r, z) profile (r >= 0) around Z.
PolyMesh revolve(const std::vector<std::array<double, 2>>& profile, int segs = 32);

// Loft through closed 2D sections (sorted by z); thickness > 0 = hollow shell.
PolyMesh loft(const std::vector<std::vector<std::array<double, 2>>>& sections,
              int segs = 16, double thickness = 0.0);

// Thickened 3D parametric grid.
PolyMesh sheet(int rows, int cols, double w, double d, double t, bool wrap_u = false);

// Helical ISO trapezoidal thread.
PolyMesh thread(double major_r, double pitch, double turns, int segs = 32);

// Involute spur gear extruded along Z (optional bore hole).
PolyMesh spur_gear(int teeth, double module, double h,
                   double pressure_angle_deg = 20.0, double bore_r = 0.0);

// 5x7 bitmap text extruded along +Z depth.
PolyMesh text3d(const std::string& text, double height, double depth = 1.0,
                double cell = 1.0);

}  // namespace pf