#include "polyforge/core/render.hpp"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <string>

#include "polyforge/core/mesh_ops.hpp"
#include "polyforge/core/png.hpp"

namespace pf {

namespace {

struct Cam {
  Vec3 right, up, fwd;
};

Cam make_cam(const char* view) {
  std::string v = view ? view : "iso";
  Vec3 eye;
  if (v == "front") eye = {0, 1, 0};
  else if (v == "back") eye = {0, -1, 0};
  else if (v == "left") eye = {1, 0, 0};
  else if (v == "right") eye = {-1, 0, 0};
  else if (v == "top") eye = {0, 0, 1};
  else eye = {-1, 1, -0.78};  // iso
  Vec3 fwd = eye * -1.0;
  fwd = fwd.normalized();
  Vec3 world_up = std::abs(fwd.z) < 0.99 ? Vec3{0, 0, 1} : Vec3{1, 0, 0};
  Cam c;
  c.right = fwd.cross(world_up).normalized();
  c.up = c.right.cross(fwd).normalized();
  c.fwd = fwd;
  return c;
}

}  // namespace

std::vector<uint8_t> render_png(const PolyMesh& m, int w, int h, const char* view) {
  if (w < 1) w = 512;
  if (h < 1) h = 512;
  std::vector<uint8_t> rgb(static_cast<size_t>(w) * h * 3, 0);
  std::vector<float> zbuf(static_cast<size_t>(w) * h, 1e30f);

  PolyMesh t = triangulated(m);
  std::vector<Vec3> fn = face_normals(t);
  Cam c = make_cam(view);
  Aabb bb = t.bounds();

  // Project all vertices.
  std::vector<Vec3> sx(t.verts.size());
  for (size_t i = 0; i < t.verts.size(); ++i) {
    Vec3 d = t.verts[i] - bb.center();
    sx[i] = {d.dot(c.right), d.dot(c.up), d.dot(c.fwd)};
  }

  // Fit to 86% of viewport.
  float minx = 1e30f, maxx = -1e30f, miny = 1e30f, maxy = -1e30f;
  for (auto& p : sx) {
    minx = std::min(minx, static_cast<float>(p.x));
    maxx = std::max(maxx, static_cast<float>(p.x));
    miny = std::min(miny, static_cast<float>(p.y));
    maxy = std::max(maxy, static_cast<float>(p.y));
  }
  float scx = (maxx - minx) > 0 ? 0.86f * w / (maxx - minx) : 1.0f;
  float scy = (maxy - miny) > 0 ? 0.86f * h / (maxy - miny) : 1.0f;
  float sc = std::min(scx, scy);
  float ox = w * 0.5f, oy = h * 0.5f;
  for (auto& p : sx) {
    p.x = (p.x - (minx + maxx) * 0.5f) * sc + ox;
    p.y = (p.y - (miny + maxy) * 0.5f) * sc + oy;
  }

  auto edge = [&](float ax, float ay, float bx, float by, float px, float py) {
    return (px - ax) * (by - ay) - (py - ay) * (bx - ax);
  };

  for (size_t fi = 0; fi < t.faces.size(); ++fi) {
    const Face& f = t.faces[fi];
    Vec3 p0 = sx[f.verts[0]], p1 = sx[f.verts[1]], p2 = sx[f.verts[2]];
    int minxi = std::max(0, static_cast<int>(std::floor(std::min({p0.x, p1.x, p2.x}))));
    int maxxi = std::min(w - 1, static_cast<int>(std::ceil(std::max({p0.x, p1.x, p2.x}))));
    int minyi = std::max(0, static_cast<int>(std::floor(std::min({p0.y, p1.y, p2.y}))));
    int maxyi = std::min(h - 1, static_cast<int>(std::ceil(std::max({p0.y, p1.y, p2.y}))));
    float area = edge(p0.x, p0.y, p1.x, p1.y, p2.x, p2.y);
    if (std::abs(area) < 1e-9f) continue;
    Vec3 n = fn[fi];
    float ndot = static_cast<float>(n.dot(Vec3{-0.4, -0.6, 0.7}));
    if (n.dot(c.fwd) > 0) continue;  // backface cull
    float lum = 0.35f + 0.65f * std::max(0.0f, std::abs(ndot));
    uint8_t r = static_cast<uint8_t>(200.0f * lum + 30.0f);
    uint8_t g = static_cast<uint8_t>(215.0f * lum + 25.0f);
    uint8_t b = static_cast<uint8_t>(235.0f * lum + 20.0f);
    for (int y = minyi; y <= maxyi; ++y) {
      for (int x = minxi; x <= maxxi; ++x) {
        float px = x + 0.5f, py = y + 0.5f;
        float e0 = edge(p0.x, p0.y, p1.x, p1.y, px, py);
        float e1 = edge(p1.x, p1.y, p2.x, p2.y, px, py);
        float e2 = edge(p2.x, p2.y, p0.x, p0.y, px, py);
        if ((area > 0 && (e0 < 0 || e1 < 0 || e2 < 0)) ||
            (area < 0 && (e0 > 0 || e1 > 0 || e2 > 0)))
          continue;
        // barycentric for z
        float za = e0 / area, zb = e1 / area;
        float depth = p0.z + (p1.z - p0.z) * zb + (p2.z - p0.z) * (1.0f - za - zb);
        size_t idx = static_cast<size_t>(y) * w + x;
        if (depth < zbuf[idx]) {
          zbuf[idx] = depth;
          rgb[idx * 3 + 0] = r;
          rgb[idx * 3 + 1] = g;
          rgb[idx * 3 + 2] = b;
        }
      }
    }
  }
  return encode_png_rgb(w, h, rgb);
}

}  // namespace pf