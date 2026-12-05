#include "polyforge/core/exporters.hpp"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <string>

#include "polyforge/core/mesh_ops.hpp"

namespace pf {

namespace {
void put_le32(std::vector<uint8_t>& b, uint32_t v) {
  b.push_back(static_cast<uint8_t>(v & 0xFF));
  b.push_back(static_cast<uint8_t>((v >> 8) & 0xFF));
  b.push_back(static_cast<uint8_t>((v >> 16) & 0xFF));
  b.push_back(static_cast<uint8_t>((v >> 24) & 0xFF));
}
void put_le16(std::vector<uint8_t>& b, uint16_t v) {
  b.push_back(static_cast<uint8_t>(v & 0xFF));
  b.push_back(static_cast<uint8_t>((v >> 8) & 0xFF));
}
void put_f32(std::vector<uint8_t>& b, float f) {
  uint32_t u;
  std::memcpy(&u, &f, sizeof(f));
  put_le32(b, u);
}
}  // namespace

std::vector<uint8_t> export_stl_binary(const PolyMesh& m) {
  PolyMesh t = triangulated(m);
  std::vector<Vec3> fn = face_normals(t);
  std::vector<uint8_t> out(80, 0);
  put_le32(out, static_cast<uint32_t>(t.faces.size()));
  for (size_t fi = 0; fi < t.faces.size(); ++fi) {
    Vec3 n = fn[fi];
    put_f32(out, static_cast<float>(n.x));
    put_f32(out, static_cast<float>(n.y));
    put_f32(out, static_cast<float>(n.z));
    for (int k = 0; k < 3; ++k) {
      const Vec3& p = t.verts[t.faces[fi].verts[k]];
      put_f32(out, static_cast<float>(p.x));
      put_f32(out, static_cast<float>(p.y));
      put_f32(out, static_cast<float>(p.z));
    }
    put_le16(out, 0);
  }
  return out;
}

std::string export_stl_ascii(const PolyMesh& m) {
  PolyMesh t = triangulated(m);
  std::vector<Vec3> fn = face_normals(t);
  std::string s = "solid polyforge\n";
  char buf[256];
  for (size_t fi = 0; fi < t.faces.size(); ++fi) {
    Vec3 n = fn[fi];
    std::snprintf(buf, sizeof(buf), "  facet normal %g %g %g\n    outer loop\n",
                  n.x, n.y, n.z);
    s += buf;
    for (int k = 0; k < 3; ++k) {
      const Vec3& p = t.verts[t.faces[fi].verts[k]];
      std::snprintf(buf, sizeof(buf), "      vertex %g %g %g\n", p.x, p.y, p.z);
      s += buf;
    }
    s += "    endloop\n  endfacet\n";
  }
  s += "endsolid polyforge\n";
  return s;
}

std::string export_obj(const PolyMesh& m) {
  std::string s = "# PolyForge3D OBJ export\n";
  char buf[256];
  for (const auto& v : m.verts) {
    std::snprintf(buf, sizeof(buf), "v %g %g %g\n", v.x, v.y, v.z);
    s += buf;
  }
  for (const auto& f : m.faces) {
    s += "f";
    for (auto vi : f.verts) {
      std::snprintf(buf, sizeof(buf), " %u", vi + 1);
      s += buf;
    }
    s += "\n";
  }
  return s;
}

std::vector<uint8_t> export_glb(const PolyMesh& m, double meters_per_unit) {
  PolyMesh t = triangulated(m);
  size_t V = t.verts.size();
  size_t F = t.faces.size();
  bool u16 = V < 65535;

  std::vector<uint8_t> bin;
  bin.reserve(V * 12 + F * (u16 ? 6 : 12) + 16);
  auto to_yup = [&](const Vec3& p) {
    return Vec3{p.x, p.z, -p.y} * meters_per_unit;
  };
  float minp[3] = {1e30f, 1e30f, 1e30f};
  float maxp[3] = {-1e30f, -1e30f, -1e30f};
  for (size_t i = 0; i < V; ++i) {
    Vec3 p = to_yup(t.verts[i]);
    for (int a = 0; a < 3; ++a) {
      float v = static_cast<float>(a == 0 ? p.x : a == 1 ? p.y : p.z);
      minp[a] = std::min(minp[a], v);
      maxp[a] = std::max(maxp[a], v);
      put_f32(bin, v);
    }
  }
  size_t pos_len = V * 12;
  while (bin.size() % 4) bin.push_back(0);

  size_t idx_off = bin.size();
  for (const auto& f : t.faces) {
    if (u16) {
      put_le16(bin, static_cast<uint16_t>(f.verts[0]));
      put_le16(bin, static_cast<uint16_t>(f.verts[1]));
      put_le16(bin, static_cast<uint16_t>(f.verts[2]));
    } else {
      put_le32(bin, f.verts[0]);
      put_le32(bin, f.verts[1]);
      put_le32(bin, f.verts[2]);
    }
  }
  size_t idx_len = bin.size() - idx_off;
  while (bin.size() % 4) bin.push_back(0);

  char numbuf[64];
  std::string json;
  json += "{\"asset\":{\"version\":\"2.0\",\"generator\":\"PolyForge3D\"},";
  json += "\"scene\":0,\"scenes\":[{\"nodes\":[0]}],\"nodes\":[{\"mesh\":0}],";
  json += "\"meshes\":[{\"primitives\":[{\"attributes\":{\"POSITION\":0},\"indices\":1,\"material\":0}]}],";
  json += "\"materials\":[{\"pbrMetallicRoughness\":{\"baseColorFactor\":[0.78,0.80,0.84,1.0],\"metallicFactor\":0.0,\"roughnessFactor\":0.55}}],";
  json += "\"buffers\":[{\"byteLength\":";
  json += std::to_string(bin.size());
  json += "}],\"bufferViews\":[{\"buffer\":0,\"byteOffset\":0,\"byteLength\":";
  json += std::to_string(pos_len);
  json += "},{\"buffer\":0,\"byteOffset\":";
  json += std::to_string(idx_off);
  json += ",\"byteLength\":";
  json += std::to_string(idx_len);
  json += "}],\"accessors\":[{\"bufferView\":0,\"componentType\":5126,\"count\":";
  json += std::to_string(V);
  json += ",\"type\":\"VEC3\",\"min\":[";
  for (int a = 0; a < 3; ++a) {
    std::snprintf(numbuf, sizeof(numbuf), "%g", minp[a]);
    json += numbuf;
    if (a < 2) json += ",";
  }
  json += "],\"max\":[";
  for (int a = 0; a < 3; ++a) {
    std::snprintf(numbuf, sizeof(numbuf), "%g", maxp[a]);
    json += numbuf;
    if (a < 2) json += ",";
  }
  json += "]},{\"bufferView\":1,\"componentType\":";
  json += u16 ? "5123" : "5125";
  json += ",\"count\":";
  json += std::to_string(F * 3);
  json += ",\"type\":\"SCALAR\"}]}";

  // Pad JSON to 4-byte boundary with spaces.
  while (json.size() % 4) json += ' ';

  size_t total = 12 + 8 + json.size() + 8 + bin.size();
  std::vector<uint8_t> glb;
  // header
  put_le32(glb, 0x46546C67u);  // "glTF"
  put_le32(glb, 2);
  put_le32(glb, static_cast<uint32_t>(total));
  put_le32(glb, static_cast<uint32_t>(json.size()));
  put_le32(glb, 0x4E4F534Au);  // "JSON"
  for (char ch : json) glb.push_back(static_cast<uint8_t>(ch));
  put_le32(glb, static_cast<uint32_t>(bin.size()));
  put_le32(glb, 0x004E4942u);  // "BIN\0"
  glb.insert(glb.end(), bin.begin(), bin.end());
  return glb;
}

}  // namespace pf