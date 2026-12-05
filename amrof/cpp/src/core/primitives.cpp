#include "polyforge/core/primitives.hpp"

#include <algorithm>
#include <cmath>

namespace pf {

namespace {
void tag(Face& f, const char* s) {
  f.tags.clear();
  f.tags.push_back(std::string(s));
}
PolyMesh new_mesh(const char* name) {
  PolyMesh m;
  m.materials.push_back(PbrMaterial{});
  m.materials[0].name = name;
  return m;
}
}  // namespace

PolyMesh box(double sx, double sy, double sz) {
  PolyMesh m = new_mesh("box");
  double a = sx * 0.5, b = sy * 0.5, c = sz * 0.5;
  m.verts = {
      {-a, -b, -c}, {a, -b, -c}, {a, b, -c}, {-a, b, -c},
      {-a, -b, c},  {a, -b, c},  {a, b, c},  {-a, b, c}};
  struct Q { std::initializer_list<uint32_t> v; const char* t; };
  Q quads[] = {
      {{4, 5, 6, 7}, "top"},      // +Z
      {{0, 3, 2, 1}, "bottom"},   // -Z
      {{0, 1, 5, 4}, "front"},    // -Y
      {{2, 3, 7, 6}, "back"},     // +Y
      {{0, 4, 7, 3}, "left"},     // -X
      {{1, 2, 6, 5}, "right"},    // +X
  };
  for (const auto& q : quads) tag(m.add_face(q.v), q.t);
  return m;
}

PolyMesh cylinder(double r_bot, double r_top, double h, int segs) {
  PolyMesh m = new_mesh("cylinder");
  segs = std::clamp(segs, 3, 128);
  double hh = h * 0.5;
  bool bot_apex = r_bot <= 1e-9;
  bool top_apex = r_top <= 1e-9;

  if (!bot_apex && !top_apex) {
    for (int k = 0; k < segs; ++k) {
      double th = 2.0 * kPi * k / segs;
      m.verts.push_back({r_bot * std::cos(th), r_bot * std::sin(th), -hh});
    }
    for (int k = 0; k < segs; ++k) {
      double th = 2.0 * kPi * k / segs;
      m.verts.push_back({r_top * std::cos(th), r_top * std::sin(th), hh});
    }
    uint32_t bc = static_cast<uint32_t>(m.verts.size());
    m.verts.push_back({0, 0, -hh});
    uint32_t tc = static_cast<uint32_t>(m.verts.size());
    m.verts.push_back({0, 0, hh});

    for (int k = 0; k < segs; ++k) {
      uint32_t k1 = static_cast<uint32_t>((k + 1) % segs);
      uint32_t k0 = static_cast<uint32_t>(k);
      tag(m.add_face({k0, k1, static_cast<uint32_t>(segs + (k + 1) % segs),
                      static_cast<uint32_t>(segs + k)}), "side");
      tag(m.add_face({bc, k1, k0}), "bottom");
      tag(m.add_face({tc, static_cast<uint32_t>(segs + k),
                      static_cast<uint32_t>(segs + (k + 1) % segs)}), "top");
    }
    return m;
  }

  const double rr = bot_apex ? r_top : r_bot;
  const double ring_z = bot_apex ? hh : -hh;
  const double apex_z = bot_apex ? -hh : hh;
  for (int k = 0; k < segs; ++k) {
    double th = 2.0 * kPi * k / segs;
    m.verts.push_back({rr * std::cos(th), rr * std::sin(th), ring_z});
  }
  uint32_t center = static_cast<uint32_t>(m.verts.size());
  m.verts.push_back({0, 0, ring_z});
  uint32_t apex = static_cast<uint32_t>(m.verts.size());
  m.verts.push_back({0, 0, apex_z});

  for (int k = 0; k < segs; ++k) {
    uint32_t k1 = static_cast<uint32_t>((k + 1) % segs);
    uint32_t k0 = static_cast<uint32_t>(k);
    if (bot_apex) {
      tag(m.add_face({k0, apex, k1}), "side");
      tag(m.add_face({center, k0, k1}), "top");
    } else {
      tag(m.add_face({k0, k1, apex}), "side");
      tag(m.add_face({center, k1, k0}), "bottom");
    }
  }
  return m;
}

PolyMesh cone(double r, double h, int segs) {
  return cylinder(0.0, r, h, segs);
}

PolyMesh sphere(double r, int u_segs, int v_segs) {
  PolyMesh m = new_mesh("sphere");
  u_segs = std::clamp(u_segs, 4, 96);
  v_segs = std::clamp(v_segs, 3, 48);

  m.verts.push_back({0, 0, r});
  auto idx = [&](int j, int i) { return 1 + (j - 1) * u_segs + i; };
  for (int j = 1; j < v_segs; ++j) {
    double th = kPi * j / v_segs;
    double st = std::sin(th), ct = std::cos(th);
    for (int i = 0; i < u_segs; ++i) {
      double ph = 2.0 * kPi * i / u_segs;
      m.verts.push_back({r * st * std::cos(ph), r * st * std::sin(ph), r * ct});
    }
  }
  uint32_t south = static_cast<uint32_t>(m.verts.size());
  m.verts.push_back({0, 0, -r});

  for (int i = 0; i < u_segs; ++i)
    tag(m.add_face({0u, static_cast<uint32_t>(idx(1, i)),
                    static_cast<uint32_t>(idx(1, (i + 1) % u_segs))}), "top");
  for (int j = 1; j < v_segs - 1; ++j)
    for (int i = 0; i < u_segs; ++i)
      tag(m.add_face({static_cast<uint32_t>(idx(j + 1, i)),
                      static_cast<uint32_t>(idx(j + 1, (i + 1) % u_segs)),
                      static_cast<uint32_t>(idx(j, (i + 1) % u_segs)),
                      static_cast<uint32_t>(idx(j, i))}), "side");
  for (int i = 0; i < u_segs; ++i)
    tag(m.add_face({south, static_cast<uint32_t>(idx(v_segs - 1, (i + 1) % u_segs)),
                    static_cast<uint32_t>(idx(v_segs - 1, i))}),
        "bottom");
  return m;
}

PolyMesh torus(double major_r, double minor_r, int major_segs, int minor_segs) {
  PolyMesh m = new_mesh("torus");
  major_segs = std::clamp(major_segs, 6, 96);
  minor_segs = std::clamp(minor_segs, 4, 48);

  auto vidx = [&](int i, int j) { return i * minor_segs + j; };
  for (int i = 0; i < major_segs; ++i) {
    double th = 2.0 * kPi * i / major_segs;
    double cx = major_r * std::cos(th), cy = major_r * std::sin(th);
    double rx = std::cos(th), ry = std::sin(th);
    for (int j = 0; j < minor_segs; ++j) {
      double ph = 2.0 * kPi * j / minor_segs;
      double a = minor_r * std::cos(ph), b = minor_r * std::sin(ph);
      m.verts.push_back({cx + a * rx, cy + a * ry, b});
    }
  }
  for (int i = 0; i < major_segs; ++i)
    for (int j = 0; j < minor_segs; ++j)
      tag(m.add_face({static_cast<uint32_t>(vidx(i, j)),
                      static_cast<uint32_t>(vidx((i + 1) % major_segs, j)),
                      static_cast<uint32_t>(vidx((i + 1) % major_segs,
                                                 (j + 1) % minor_segs)),
                      static_cast<uint32_t>(vidx(i, (j + 1) % minor_segs))}),
          "side");
  return m;
}

PolyMesh pipe(double r_out, double r_in, double h, int segs) {
  PolyMesh m = new_mesh("pipe");
  segs = std::clamp(segs, 3, 128);
  if (r_in <= 0.0 || r_in >= r_out) r_in = r_out * 0.5;
  double hh = h * 0.5;

  auto ring = [&](double r, double z) {
    uint32_t base = static_cast<uint32_t>(m.verts.size());
    for (int k = 0; k < segs; ++k) {
      double th = 2.0 * kPi * k / segs;
      m.verts.push_back({r * std::cos(th), r * std::sin(th), z});
    }
    return base;
  };
  uint32_t ob = ring(r_out, -hh);
  uint32_t ot = ring(r_out, hh);
  uint32_t ib = ring(r_in, -hh);
  uint32_t it = ring(r_in, hh);

  auto K = [&](int k) { return static_cast<uint32_t>(k % segs); };
  auto K1 = [&](int k) { return static_cast<uint32_t>((k + 1) % segs); };
  for (int k = 0; k < segs; ++k) {
    tag(m.add_face({ob + K(k), ob + K1(k), ot + K1(k), ot + K(k)}), "side");
    tag(m.add_face({ib + K(k), it + K(k), it + K1(k), ib + K1(k)}), "bore");
    tag(m.add_face({ot + K(k), ot + K1(k), it + K1(k), it + K(k)}), "top");
    tag(m.add_face({ob + K(k), ib + K(k), ib + K1(k), ob + K1(k)}), "bottom");
  }
  return m;
}

PolyMesh revolve(const std::vector<std::array<double, 2>>& profile, int segs) {
  PolyMesh m = new_mesh("revolve");
  segs = std::clamp(segs, 3, 128);
  if (profile.size() < 2) return m;

  double dx = profile[0][0] - profile.back()[0];
  double dy = profile[0][1] - profile.back()[1];
  bool closed = (dx * dx + dy * dy) < 1e-12;
  size_t n = profile.size();
  size_t P = closed ? n - 1 : n;

  struct Sec { uint32_t base = 0; uint32_t pole = 0xFFFFFFFFu; double r = 0, z = 0; };
  std::vector<Sec> sec(P);
  for (size_t p = 0; p < P; ++p) {
    double r = profile[p][0], z = profile[p][1];
    if (r <= 1e-7) {
      sec[p].pole = static_cast<uint32_t>(m.verts.size());
      m.verts.push_back({0, 0, z});
    } else {
      sec[p].base = static_cast<uint32_t>(m.verts.size());
      for (int k = 0; k < segs; ++k) {
        double th = 2.0 * kPi * k / segs;
        m.verts.push_back({r * std::cos(th), r * std::sin(th), z});
      }
    }
    sec[p].r = r;
    sec[p].z = z;
  }

  auto side = [&](const Sec& a, const Sec& b) {
    for (int k = 0; k < segs; ++k) {
      uint32_t k1 = static_cast<uint32_t>((k + 1) % segs);
      uint32_t k0 = static_cast<uint32_t>(k);
      bool ap = a.pole != 0xFFFFFFFFu, bp = b.pole != 0xFFFFFFFFu;
      if (ap && bp) continue;
      if (ap && !bp)
        tag(m.add_face({a.pole, b.base + k1, b.base + k0}), "side");
      else if (!ap && bp)
        tag(m.add_face({a.base + k0, a.base + k1, b.pole}), "side");
      else
        tag(m.add_face({a.base + k0, a.base + k1, b.base + k1, b.base + k0}), "side");
    }
  };
  for (size_t p = 0; p + 1 < P; ++p) side(sec[p], sec[p + 1]);
  if (closed) side(sec[P - 1], sec[0]);

  if (!closed) {
    // Bottom cap (first section) + top cap (last section).
    const Sec& a = sec[0];
    if (a.r > 1e-7) {
      uint32_t c = static_cast<uint32_t>(m.verts.size());
      m.verts.push_back({0, 0, a.z});
      for (int k = 0; k < segs; ++k)
        tag(m.add_face({c, static_cast<uint32_t>((k + 1) % segs),
                        static_cast<uint32_t>(k)}), "bottom");
    }
    const Sec& b = sec[P - 1];
    if (b.r > 1e-7) {
      uint32_t c = static_cast<uint32_t>(m.verts.size());
      m.verts.push_back({0, 0, b.z});
      for (int k = 0; k < segs; ++k)
        tag(m.add_face({c, static_cast<uint32_t>(k),
                        static_cast<uint32_t>((k + 1) % segs)}), "top");
    }
  }
  return m;
}

namespace {
// Resample a closed 2D polygon to `segs` vertices by arc length.
std::vector<std::array<double, 2>> resample_closed(
    const std::vector<std::array<double, 2>>& poly, int segs) {
  std::vector<std::array<double, 2>> out(segs);
  size_t n = poly.size();
  if (n < 2) { out.assign(segs, poly.empty() ? std::array<double, 2>{0, 0} : poly[0]); return out; }
  std::vector<double> len(n);
  double total = 0;
  for (size_t i = 0; i < n; ++i) {
    auto p = poly[i], q = poly[(i + 1) % n];
    double dx = q[0] - p[0], dy = q[1] - p[1];
    len[i] = std::sqrt(dx * dx + dy * dy);
    total += len[i];
  }
  double acc = 0;
  size_t e = 0;
  double target_step = total / segs;
  for (int j = 0; j < segs; ++j) {
    double want = total * j / segs;
    while (acc + len[e] < want + 1e-15 && e + 1 < n) { acc += len[e]; ++e; }
    double t = len[e] > 1e-15 ? (want - acc) / len[e] : 0.0;
    auto p = poly[e], q = poly[(e + 1) % n];
    out[j] = {p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])};
  }
  return out;
}
}  // namespace

PolyMesh loft(const std::vector<std::vector<std::array<double, 2>>>& sections,
              int segs, double thickness) {
  PolyMesh m = new_mesh("loft");
  segs = std::clamp(segs, 8, 128);
  if (sections.size() < 2) return m;

  std::vector<std::vector<std::array<double, 2>>> rings;
  for (const auto& s : sections) rings.push_back(resample_closed(s, segs));

  size_t S = rings.size();
  double spacing = 1.0;
  auto idx = [&](size_t s, size_t k) { return static_cast<uint32_t>(s * segs + k); };
  for (size_t s = 0; s < S; ++s)
    for (size_t k = 0; k < static_cast<size_t>(segs); ++k)
      m.verts.push_back({rings[s][k][0], rings[s][k][1], s * spacing});

  for (size_t s = 0; s + 1 < S; ++s)
    for (int k = 0; k < segs; ++k) {
      uint32_t k1 = static_cast<uint32_t>((k + 1) % segs);
      tag(m.add_face({idx(s, k), idx(s, k1), idx(s + 1, k1), idx(s + 1, k)}), "side");
    }

  if (thickness <= 0.0) {
    // Solid caps via ear-style fan from centroid.
    for (size_t s : {static_cast<size_t>(0), S - 1}) {
      double cx = 0, cy = 0;
      for (auto& p : rings[s]) { cx += p[0]; cy += p[1]; }
      cx /= rings[s].size();
      cy /= rings[s].size();
      uint32_t c = static_cast<uint32_t>(m.verts.size());
      m.verts.push_back({cx, cy, s * spacing});
      for (int k = 0; k < segs; ++k) {
        uint32_t k1 = static_cast<uint32_t>((k + 1) % segs);
        if (s == 0) tag(m.add_face({c, idx(s, k1), idx(s, k)}), "bottom");
        else tag(m.add_face({c, idx(s, k), idx(s, k1)}), "top");
      }
    }
  }
  // thickness > 0 (hollow) is realized in higher layers via inward offset + CSG.
  return m;
}

PolyMesh sheet(int rows, int cols, double w, double d, double t, bool wrap_u) {
  PolyMesh m = new_mesh("sheet");
  rows = std::clamp(rows, 2, 256);
  cols = std::clamp(cols, 2, 256);
  int R = rows, C = cols;
  auto top = [&](int i, int j) { return static_cast<uint32_t>(i * C + j); };
  auto bot = [&](int i, int j) { return static_cast<uint32_t>(R * C + i * C + j); };
  for (int i = 0; i < R; ++i)
    for (int j = 0; j < C; ++j) {
      double x = -w * 0.5 + w * i / (R - 1);
      double y = -d * 0.5 + d * j / (C - 1);
      m.verts.push_back({x, y, t * 0.5});
    }
  for (int i = 0; i < R; ++i)
    for (int j = 0; j < C; ++j) {
      double x = -w * 0.5 + w * i / (R - 1);
      double y = -d * 0.5 + d * j / (C - 1);
      m.verts.push_back({x, y, -t * 0.5});
    }

  int imax = wrap_u ? R : R - 1;
  for (int i = 0; i < imax; ++i) {
    int i1 = (i + 1) % R;
    for (int j = 0; j < C - 1; ++j) {
      int j1 = j + 1;
      tag(m.add_face({top(i, j), top(i1, j), top(i1, j1), top(i, j1)}), "top");
      tag(m.add_face({bot(i, j), bot(i, j1), bot(i1, j1), bot(i1, j)}), "bottom");
    }
  }
  for (int j = 0; j < C - 1; ++j) {
    tag(m.add_face({top(0, j), top(0, j + 1), bot(0, j + 1), bot(0, j)}), "left");
    tag(m.add_face({top(R - 1, j), bot(R - 1, j), bot(R - 1, j + 1),
                    top(R - 1, j + 1)}), "right");
  }
  if (!wrap_u) {
    for (int i = 0; i < R - 1; ++i) {
      tag(m.add_face({top(i, 0), bot(i, 0), bot(i + 1, 0), top(i + 1, 0)}), "front");
      tag(m.add_face({top(i, C - 1), top(i + 1, C - 1), bot(i + 1, C - 1),
                      bot(i, C - 1)}), "back");
    }
  }
  return m;
}

PolyMesh thread(double major_r, double pitch, double turns, int segs) {
  PolyMesh m = new_mesh("thread");
  segs = std::clamp(segs, 3, 128);
  if (turns < 1.0) turns = 1.0;
  double r_crest = major_r;
  double r_root = major_r - 0.35 * pitch;
  if (r_root < 0.1 * major_r) r_root = 0.1 * major_r;
  double H = pitch * turns;
  int Ndiv = segs * std::max(1, static_cast<int>(std::llround(turns)));

  auto vidx = [&](int i, int ring, int k) {
    return static_cast<uint32_t>(i * 2 * segs + ring * segs + k);
  };
  for (int i = 0; i <= Ndiv; ++i) {
    double th = 2.0 * kPi * turns * i / Ndiv;
    double z = H * i / Ndiv;
    for (int ring = 0; ring < 2; ++ring) {
      double rr = ring == 0 ? r_crest : r_root;
      for (int k = 0; k < segs; ++k) {
        double ph = 2.0 * kPi * k / segs + th;
        m.verts.push_back({rr * std::cos(ph), rr * std::sin(ph), z});
      }
    }
  }
  auto K = [&](int k) { return static_cast<uint32_t>(k % segs); };
  auto K1 = [&](int k) { return static_cast<uint32_t>((k + 1) % segs); };
  for (int i = 0; i < Ndiv; ++i)
    for (int k = 0; k < segs; ++k) {
      // outer crest wall
      tag(m.add_face({vidx(i, 0, k), vidx(i, 0, K1(k)), vidx(i + 1, 0, K1(k)),
                      vidx(i + 1, 0, k)}), "crest");
      // inner root wall (reversed)
      tag(m.add_face({vidx(i, 1, k), vidx(i + 1, 1, k), vidx(i + 1, 1, K1(k)),
                      vidx(i, 1, K1(k))}), "root");
    }
  // bottom annulus (outward -Z)
  for (int k = 0; k < segs; ++k)
    tag(m.add_face({vidx(0, 0, k), vidx(0, 1, k), vidx(0, 1, K1(k)), vidx(0, 0, K1(k))}),
        "bottom");
  // top annulus (outward +Z)
  for (int k = 0; k < segs; ++k)
    tag(m.add_face({vidx(Ndiv, 0, k), vidx(Ndiv, 0, K1(k)), vidx(Ndiv, 1, K1(k)),
                    vidx(Ndiv, 1, k)}), "top");
  return m;
}

namespace {
struct Pt { double x, y; };
double orient(const Pt& a, const Pt& b, const Pt& c) {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}
bool point_in_tri(const Pt& p, const Pt& a, const Pt& b, const Pt& c) {
  return orient(a, b, p) >= -1e-12 && orient(b, c, p) >= -1e-12 &&
         orient(c, a, p) >= -1e-12;
}
std::vector<std::array<int, 3>> earclip(const std::vector<Pt>& pts,
                                        std::vector<int> loop) {
  std::vector<std::array<int, 3>> tris;
  size_t guard = loop.size() * loop.size() + 10;
  while (loop.size() > 2 && guard-- > 0) {
    bool clipped = false;
    size_t k = loop.size();
    for (size_t i = 0; i < k; ++i) {
      int ia = loop[i], ib = loop[(i + 1) % k], ic = loop[(i + 2) % k];
      const Pt& a = pts[ia], & b = pts[ib], & c = pts[ic];
      if (orient(a, b, c) <= 1e-12) continue;
      bool inside = false;
      for (int j : loop) {
        if (j == ia || j == ib || j == ic) continue;
        const Pt& p = pts[j];
        if ((p.x == a.x && p.y == a.y) || (p.x == b.x && p.y == b.y) ||
            (p.x == c.x && p.y == c.y)) continue;
        if (point_in_tri(p, a, b, c)) { inside = true; break; }
      }
      if (!inside) {
        tris.push_back({ia, ib, ic});
        loop.erase(loop.begin() + static_cast<std::ptrdiff_t>((i + 1) % k));
        clipped = true;
        break;
      }
    }
    if (!clipped) break;
  }
  if (loop.size() > 2)
    for (size_t i = 1; i + 1 < loop.size(); ++i)
      tris.push_back({loop[0], loop[i], loop[i + 1]});
  return tris;
}

}  // namespace

PolyMesh spur_gear(int teeth, double module, double h,
                   double pressure_angle_deg, double bore_r) {
  PolyMesh m = new_mesh("gear");
  teeth = std::clamp(teeth, 4, 200);
  double alpha = deg2rad(pressure_angle_deg);
  double rp = module * teeth / 2.0;
  double ra = rp + module;
  double rf = std::max(rp - 1.25 * module, 0.1 * rp);
  double rb = rp * std::cos(alpha);
  double backlash = (0.04 * module) / (2.0 * rp);
  auto inv = [&](double r) {
    if (r <= rb) return 0.0;
    double a = std::acos(rb / r);
    return std::tan(a) - a;
  };
  auto raw_ang = [&](double r) {
    return kPi / (2.0 * teeth) - backlash + (std::tan(alpha) - alpha) - inv(r);
  };
  double r_tip = ra;
  const double min_tip_ang = 0.015;
  if (raw_ang(ra) < min_tip_ang) {
    double lo = std::max(rb, rf), hi = ra;
    for (int it = 0; it < 40; ++it) {
      double mid = 0.5 * (lo + hi);
      if (raw_ang(mid) < min_tip_ang) hi = mid; else lo = mid;
    }
    r_tip = lo;
  }
  double rf_eff = std::max(rb, rf);

  std::vector<Pt> poly;
  for (int t = 0; t < teeth; ++t) {
    double tc = 2.0 * kPi * t / teeth;
    for (int s = 0; s < 4; ++s) {
      double rr = rf_eff + (r_tip - rf_eff) * s / 3.0;
      double a = tc - raw_ang(rr);
      poly.push_back({rr * std::cos(a), rr * std::sin(a)});
    }
    for (int s = 0; s < 4; ++s) {
      double rr = r_tip + (rf_eff - r_tip) * s / 3.0;
      double a = tc + raw_ang(rr);
      poly.push_back({rr * std::cos(a), rr * std::sin(a)});
    }
  }
  double area = 0;
  for (size_t k = 0; k < poly.size(); ++k) {
    const Pt& u = poly[k], & v = poly[(k + 1) % poly.size()];
    area += u.x * v.y - v.x * u.y;
  }
  if (area < 0) std::reverse(poly.begin(), poly.end());

  size_t O = poly.size();
  size_t B = 0;
  std::vector<Pt> bore;
  if (bore_r > 0.0 && bore_r < rf) {
    B = O;  // one bore vertex per outer vertex, at the same polar angle
    bore.resize(O);
    for (size_t k = 0; k < O; ++k) {
      double th = std::atan2(poly[k].y, poly[k].x);
      bore[k] = {bore_r * std::cos(th), bore_r * std::sin(th)};
    }
  }
  double hh = h * 0.5;
  uint32_t ob = 0, ot = static_cast<uint32_t>(O);
  m.verts.resize(2 * O + 2 * B);
  for (size_t k = 0; k < O; ++k) {
    m.verts[k] = {poly[k].x, poly[k].y, -hh};
    m.verts[ot + k] = {poly[k].x, poly[k].y, hh};
  }
  uint32_t bb = static_cast<uint32_t>(2 * O), bt = static_cast<uint32_t>(2 * O + B);
  for (size_t k = 0; k < B; ++k) {
    m.verts[bb + k] = {bore[k].x, bore[k].y, -hh};
    m.verts[bt + k] = {bore[k].x, bore[k].y, hh};
  }
  auto K1 = [](uint32_t n, size_t k) { return static_cast<uint32_t>((k + 1) % n); };
  for (size_t k = 0; k < O; ++k) {
    uint32_t k1 = K1(O, k), k0 = static_cast<uint32_t>(k);
    tag(m.add_face({ob + k0, ob + k1, ot + k1, ot + k0}), "side");
  }
  for (size_t k = 0; k < B; ++k) {
    uint32_t k1 = K1(B, k), k0 = static_cast<uint32_t>(k);
    tag(m.add_face({bb + k0, bt + k0, bt + k1, bb + k1}), "bore");
  }

  if (B == 0) {
    std::vector<int> loop(O);
    for (size_t k = 0; k < O; ++k) loop[k] = static_cast<int>(k);
    for (auto& tri : earclip(poly, loop)) {
      uint32_t b0 = ob + static_cast<uint32_t>(tri[2]);
      uint32_t b1 = ob + static_cast<uint32_t>(tri[1]);
      uint32_t b2 = ob + static_cast<uint32_t>(tri[0]);
      uint32_t t0 = ot + static_cast<uint32_t>(tri[0]);
      uint32_t t1 = ot + static_cast<uint32_t>(tri[1]);
      uint32_t t2 = ot + static_cast<uint32_t>(tri[2]);
      tag(m.add_face({b0, b1, b2}), "bottom");
      tag(m.add_face({t0, t1, t2}), "top");
    }
  } else {
    // Radial wedge tiling of the annulus (outer CCW, concentric bore).
    for (size_t k = 0; k < O; ++k) {
      uint32_t k1 = K1(O, k), k0 = static_cast<uint32_t>(k);
      tag(m.add_face({ot + k0, ot + k1, bt + k1}), "top");
      tag(m.add_face({ot + k0, bt + k1, bt + k0}), "top");
      tag(m.add_face({ob + k0, bb + k1, ob + k1}), "bottom");
      tag(m.add_face({ob + k0, bb + k0, bb + k1}), "bottom");
    }
  }
  return m;
}

namespace {
bool font_rows(char c, std::array<std::string, 7>& r) {
  auto set = [&](const char* a, const char* b, const char* c, const char* d,
                 const char* e, const char* f, const char* g) {
    r = {a, b, c, d, e, f, g};
  };
  char u = (c >= 'a' && c <= 'z') ? static_cast<char>(c - 'a' + 'A') : c;
  switch (u) {
    case 'A': set(".##..", "#..#.", "#####", "#..#.", "#..#.", "#..#.", "#..#."); return true;
    case 'B': set("####.", "#..#.", "####.", "#..#.", "#..#.", "#..#.", "####."); return true;
    case 'C': set(".###.", "#...#", "#....", "#....", "#....", "#...#", ".###."); return true;
    case 'D': set("####.", "#..#.", "#..#.", "#..#.", "#..#.", "#..#.", "####."); return true;
    case 'E': set("#####", "#....", "#....", "####.", "#....", "#....", "#####"); return true;
    case 'F': set("#####", "#....", "#....", "####.", "#....", "#....", "#...."); return true;
    case 'G': set(".###.", "#...#", "#....", "#.###", "#...#", "#...#", ".####"); return true;
    case 'H': set("#..#.", "#..#.", "#..#.", "#####", "#..#.", "#..#.", "#..#."); return true;
    case 'I': set(".###.", "..#..", "..#..", "..#..", "..#..", "..#..", ".###."); return true;
    case 'J': set("..###", "...#.", "...#.", "...#.", "#..#.", "#..#.", ".##.."); return true;
    case 'K': set("#..#.", "#.#..", "##...", "##...", "#.#..", "#..#.", "#..#."); return true;
    case 'L': set("#....", "#....", "#....", "#....", "#....", "#....", "#####"); return true;
    case 'M': set("#...#", "##.##", "#.#.#", "#.#.#", "#...#", "#...#", "#...#"); return true;
    case 'N': set("#...#", "##..#", "#.#.#", "#..##", "#...#", "#...#", "#...#"); return true;
    case 'O': set(".###.", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."); return true;
    case 'P': set("####.", "#..#.", "#..#.", "####.", "#....", "#....", "#...."); return true;
    case 'Q': set(".###.", "#...#", "#...#", "#...#", "#.#.#", "#..#.", ".##.#"); return true;
    case 'R': set("####.", "#..#.", "#..#.", "####.", "#.#..", "#..#.", "#..##"); return true;
    case 'S': set(".###.", "#...#", "#....", ".###.", "....#", "#...#", ".###."); return true;
    case 'T': set("#####", "..#..", "..#..", "..#..", "..#..", "..#..", "..#.."); return true;
    case 'U': set("#...#", "#...#", "#...#", "#...#", "#...#", "#...#", ".###."); return true;
    case 'V': set("#...#", "#...#", "#...#", "#...#", "#...#", ".#.#.", "..#.."); return true;
    case 'W': set("#...#", "#...#", "#...#", "#.#.#", "#.#.#", "##.##", "#...#"); return true;
    case 'X': set("#...#", "#...#", ".#.#.", "..#..", ".#.#.", "#...#", "#...#"); return true;
    case 'Y': set("#...#", "#...#", ".#.#.", "..#..", "..#..", "..#..", "..#.."); return true;
    case 'Z': set("#####", "....#", "...#.", "..#..", ".#...", "#....", "#####"); return true;
    case '0': set(".###.", "#...#", "#..##", "#.#.#", "##..#", "#...#", ".###."); return true;
    case '1': set("..#..", ".##..", "..#..", "..#..", "..#..", "..#..", "#####"); return true;
    case '2': set(".###.", "#...#", "....#", "...#.", "..#..", ".#...", "#####"); return true;
    case '3': set("#####", "....#", "...#.", "..##.", "....#", "#...#", ".###."); return true;
    case '4': set("...#.", "..##.", ".#.#.", "#..#.", "#####", "...#.", "...#."); return true;
    case '5': set("#####", "#....", "####.", "....#", "....#", "#...#", ".###."); return true;
    case '6': set(".###.", "#....", "#....", "####.", "#...#", "#...#", ".###."); return true;
    case '7': set("#####", "....#", "...#.", "..#..", ".#...", ".#...", ".#..."); return true;
    case '8': set(".###.", "#...#", "#...#", ".###.", "#...#", "#...#", ".###."); return true;
    case '9': set(".###.", "#...#", "#...#", ".####", "....#", "....#", ".###."); return true;
    case ' ': set(".....", ".....", ".....", ".....", ".....", ".....", "....."); return true;
    case '-': set(".....", ".....", ".....", "#####", ".....", ".....", "....."); return true;
    case '.': set(".....", ".....", ".....", ".....", ".....", ".##..", ".##.."); return true;
    case '_': set(".....", ".....", ".....", ".....", ".....", ".....", "#####"); return true;
    case ':': set(".....", ".##..", ".##..", ".....", ".##..", ".##..", "....."); return true;
    default: return false;
  }
}

void add_box(PolyMesh& m, double x0, double x1, double y0, double y1, double z0,
             double z1, const char* tag_name) {
  uint32_t b = static_cast<uint32_t>(m.verts.size());
  m.verts.push_back({x0, y0, z0});
  m.verts.push_back({x1, y0, z0});
  m.verts.push_back({x1, y1, z0});
  m.verts.push_back({x0, y1, z0});
  m.verts.push_back({x0, y0, z1});
  m.verts.push_back({x1, y0, z1});
  m.verts.push_back({x1, y1, z1});
  m.verts.push_back({x0, y1, z1});
  tag(m.add_face({b + 4, b + 5, b + 6, b + 7}), tag_name);
  tag(m.add_face({b + 0, b + 3, b + 2, b + 1}), tag_name);
  tag(m.add_face({b + 0, b + 1, b + 5, b + 4}), tag_name);
  tag(m.add_face({b + 2, b + 3, b + 7, b + 6}), tag_name);
  tag(m.add_face({b + 0, b + 4, b + 7, b + 3}), tag_name);
  tag(m.add_face({b + 1, b + 2, b + 6, b + 5}), tag_name);
}
}  // namespace

PolyMesh text3d(const std::string& text, double height, double depth, double cell) {
  PolyMesh m = new_mesh("text");
  if (height > 0.0) cell = height / 7.0;
  if (cell <= 0.0) cell = 1.0;
  double gap = 0.04 * cell;
  double x = 0.0;
  double z0 = -depth * 0.5, z1 = depth * 0.5;
  for (char c : text) {
    std::array<std::string, 7> rows;
    if (!font_rows(c, rows)) { x += 6.0 * cell; continue; }
    for (int r = 0; r < 7; ++r) {
      int s = 0;
      while (s < 5) {
        if (rows[r][static_cast<size_t>(s)] == '#') {
          int e = s;
          while (e + 1 < 5 && rows[r][static_cast<size_t>(e + 1)] == '#') ++e;
          double x0 = x + s * cell + gap * 0.5;
          double x1 = x + (e + 1) * cell - gap * 0.5;
          double y1 = -(r * cell) - gap * 0.5;
          double y0 = -((r + 1) * cell) + gap * 0.5;
          add_box(m, x0, x1, y0, y1, z0, z1, "glyph");
          s = e + 1;
        } else {
          ++s;
        }
      }
    }
    x += 6.0 * cell;
  }
  return m;
}

}  // namespace pf