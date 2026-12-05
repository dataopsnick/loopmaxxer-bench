#include "polyforge/core/importers.hpp"

#include <cctype>
#include <cstring>
#include <sstream>

#include "polyforge/core/mesh_ops.hpp"

namespace pf {

namespace {
float rd_f32(const uint8_t* p) {
  uint32_t u = static_cast<uint32_t>(p[0]) | (static_cast<uint32_t>(p[1]) << 8) |
               (static_cast<uint32_t>(p[2]) << 16) | (static_cast<uint32_t>(p[3]) << 24);
  float f;
  std::memcpy(&f, &u, sizeof(f));
  return f;
}
uint32_t rd_u32(const uint8_t* p) {
  return static_cast<uint32_t>(p[0]) | (static_cast<uint32_t>(p[1]) << 8) |
         (static_cast<uint32_t>(p[2]) << 16) | (static_cast<uint32_t>(p[3]) << 24);
}
uint16_t rd_u16(const uint8_t* p) {
  return static_cast<uint16_t>(p[0] | (p[1] << 8));
}
}  // namespace

ImportResult import_stl(const std::vector<uint8_t>& bytes) {
  ImportResult r;
  const size_t n = bytes.size();
  if (n >= 84 && (n - 84) % 50 == 0) {
    uint32_t count = rd_u32(bytes.data() + 80);
    if (count * 50 + 84 == n) {
      PolyMesh m;
      m.ensure_material();
      m.verts.reserve(count * 3);
      for (uint32_t i = 0; i < count; ++i) {
        const uint8_t* tri = bytes.data() + 84 + i * 50;
        for (int v = 0; v < 3; ++v) {
          const uint8_t* p = tri + 12 + v * 12;
          m.verts.push_back({rd_f32(p), rd_f32(p + 4), rd_f32(p + 8)});
        }
        m.add_face({i * 3, i * 3 + 1, i * 3 + 2});
      }
      weld_vertices(m, 1e-5);
      r.mesh = std::move(m);
      r.ok = true;
      return r;
    }
  }
  // ASCII STL fallback.
  std::string s(bytes.begin(), bytes.end());
  PolyMesh m;
  m.ensure_material();
  std::istringstream in(s);
  std::string tok;
  std::vector<Vec3> tri;
  while (in >> tok) {
    if (tok == "vertex") {
      double x, y, z;
      if (in >> x >> y >> z) tri.push_back({x, y, z});
    } else if (tok == "endfacet") {
      if (tri.size() == 3) {
        uint32_t b = static_cast<uint32_t>(m.verts.size());
        m.verts.insert(m.verts.end(), tri.begin(), tri.end());
        m.add_face({b, b + 1, b + 2});
      }
      tri.clear();
    }
  }
  if (m.faces.empty()) {
    r.error = "unrecognized STL";
    return r;
  }
  weld_vertices(m, 1e-5);
  r.mesh = std::move(m);
  r.ok = true;
  return r;
}

ImportResult import_obj(const std::string& text) {
  ImportResult r;
  PolyMesh m;
  m.ensure_material();
  std::istringstream in(text);
  std::string line;
  std::vector<uint32_t> cur;
  while (std::getline(in, line)) {
    if (line.empty()) continue;
    if (line[0] == '#') continue;
    std::istringstream ls(line);
    std::string key;
    ls >> key;
    if (key == "v") {
      double x, y, z;
      if (ls >> x >> y >> z) m.verts.push_back({x, y, z});
    } else if (key == "f") {
      cur.clear();
      std::string tok;
      while (ls >> tok) {
        // v[/vt[/vn]]
        int vi = 0;
        size_t slash = tok.find('/');
        std::string vpart = slash == std::string::npos ? tok : tok.substr(0, slash);
        try { vi = std::stoi(vpart); } catch (...) { vi = 0; }
        if (vi < 0) vi = static_cast<int>(m.verts.size()) + vi;
        else vi -= 1;
        if (vi >= 0 && vi < static_cast<int>(m.verts.size())) cur.push_back(static_cast<uint32_t>(vi));
      }
      if (cur.size() >= 3) {
        Face f;
        for (auto v : cur) f.verts.push_back(v);
        f.lineage = m.claim_lineage();
        m.faces.push_back(std::move(f));
      }
    }
  }
  if (m.faces.empty()) {
    r.error = "no faces parsed";
    return r;
  }
  weld_vertices(m, 1e-5);
  r.mesh = std::move(m);
  r.ok = true;
  return r;
}

}  // namespace pf