// PolyForge3D -- clean-room math foundations.
// Right-handed frame: +X right, +Y back/depth, +Z up. Unitless double storage.
#pragma once

#include <array>
#include <cmath>
#include <cstdint>
#include <limits>

namespace pf {

constexpr double kPi = 3.14159265358979323846;
constexpr double kEps = 1e-15;
constexpr double kInf = std::numeric_limits<double>::infinity();

inline double deg2rad(double d) { return d * (kPi / 180.0); }
inline double rad2deg(double r) { return r * (180.0 / kPi); }
inline double clamp01(double x) { return x < 0.0 ? 0.0 : (x > 1.0 ? 1.0 : x); }
inline double clampd(double x, double lo, double hi) { return x < lo ? lo : (x > hi ? hi : x); }

// 3x3 matrix stored row-major as a[3][3]; a[0] = row 0.
using Mat3 = std::array<std::array<double, 3>, 3>;

inline Mat3 mat3_identity() {
  return {{{1.0, 0.0, 0.0}, {0.0, 1.0, 0.0}, {0.0, 0.0, 1.0}}};
}

inline Mat3 mat3_mul(const Mat3& a, const Mat3& b) {
  Mat3 r{};
  for (int i = 0; i < 3; ++i)
    for (int j = 0; j < 3; ++j) {
      double s = 0.0;
      for (int k = 0; k < 3; ++k) s += a[i][k] * b[k][j];
      r[i][j] = s;
    }
  return r;
}

inline Mat3 mat3_rot_x(double deg) {
  double c = std::cos(deg2rad(deg)), s = std::sin(deg2rad(deg));
  return {{{1.0, 0.0, 0.0}, {0.0, c, -s}, {0.0, s, c}}};
}
inline Mat3 mat3_rot_y(double deg) {
  double c = std::cos(deg2rad(deg)), s = std::sin(deg2rad(deg));
  return {{{c, 0.0, s}, {0.0, 1.0, 0.0}, {-s, 0.0, c}}};
}
inline Mat3 mat3_rot_z(double deg) {
  double c = std::cos(deg2rad(deg)), s = std::sin(deg2rad(deg));
  return {{{c, -s, 0.0}, {s, c, 0.0}, {0.0, 0.0, 1.0}}};
}

struct Vec3 {
  double x = 0.0, y = 0.0, z = 0.0;

  static Vec3 zero() { return {0.0, 0.0, 0.0}; }

  Vec3 operator+(const Vec3& o) const { return {x + o.x, y + o.y, z + o.z}; }
  Vec3 operator-(const Vec3& o) const { return {x - o.x, y - o.y, z - o.z}; }
  Vec3 operator-() const { return {-x, -y, -z}; }
  Vec3 operator*(double s) const { return {x * s, y * s, z * s}; }
  Vec3 operator/(double s) const { return {x / s, y / s, z / s}; }
  Vec3& operator+=(const Vec3& o) { x += o.x; y += o.y; z += o.z; return *this; }
  Vec3& operator-=(const Vec3& o) { x -= o.x; y -= o.y; z -= o.z; return *this; }
  Vec3& operator*=(double s) { x *= s; y *= s; z *= s; return *this; }

  double dot(const Vec3& o) const { return x * o.x + y * o.y + z * o.z; }
  Vec3 cross(const Vec3& o) const {
    return {y * o.z - z * o.y, z * o.x - x * o.z, x * o.y - y * o.x};
  }
  double len_sq() const { return dot(*this); }
  double len() const { return std::sqrt(len_sq()); }
  Vec3 normalized() const {
    double l = len();
    if (l <= kEps) return zero();
    return {x / l, y / l, z / l};
  }
  Vec3 lerp(const Vec3& b, double t) const { return *this + (b - *this) * t; }
  Vec3 min(const Vec3& o) const {
    return {x < o.x ? x : o.x, y < o.y ? y : o.y, z < o.z ? z : o.z};
  }
  Vec3 max(const Vec3& o) const {
    return {x > o.x ? x : o.x, y > o.y ? y : o.y, z > o.z ? z : o.z};
  }
  bool is_finite() const {
    return std::isfinite(x) && std::isfinite(y) && std::isfinite(z);
  }

  // Intrinsic/extrinsic XYZ angles (degrees): p_out = Rz*Ry*Rx*p_in.
  static Mat3 euler_xyz_deg_matrix(double rx, double ry, double rz) {
    return mat3_mul(mat3_mul(mat3_rot_z(rz), mat3_rot_y(ry)), mat3_rot_x(rx));
  }

  Vec3 mul_mat3(const Mat3& m) const {
    return {m[0][0] * x + m[0][1] * y + m[0][2] * z,
            m[1][0] * x + m[1][1] * y + m[1][2] * z,
            m[2][0] * x + m[2][1] * y + m[2][2] * z};
  }

  bool operator==(const Vec3& o) const { return x == o.x && y == o.y && z == o.z; }
  bool operator!=(const Vec3& o) const { return !(*this == o); }
};

inline Vec3 operator*(double s, const Vec3& v) { return v * s; }

struct Aabb {
  Vec3 min{kInf, kInf, kInf};
  Vec3 max{-kInf, -kInf, -kInf};

  void include(const Vec3& p) {
    min = min.min(p);
    max = max.max(p);
  }
  void include(const Aabb& o) {
    min = min.min(o.min);
    max = max.max(o.max);
  }
  bool is_valid() const { return min.x <= max.x && min.y <= max.y && min.z <= max.z; }
  Vec3 size() const { return is_valid() ? (max - min) : Vec3::zero(); }
  Vec3 center() const { return is_valid() ? (min + max) * 0.5 : Vec3::zero(); }
  bool overlaps(const Aabb& o, double eps = 0.0) const {
    return min.x <= o.max.x + eps && max.x >= o.min.x - eps &&
           min.y <= o.max.y + eps && max.y >= o.min.y - eps &&
           min.z <= o.max.z + eps && max.z >= o.min.z - eps;
  }
  double diagonal() const { return size().len(); }
  static Aabb empty() { return Aabb{}; }
  Aabb expanded(double eps) const {
    Aabb r;
    r.min = min - Vec3{eps, eps, eps};
    r.max = max + Vec3{eps, eps, eps};
    return r;
  }
};

// Unit quaternion stored [x, y, z, w], canonical hemisphere w >= 0.
struct Quat {
  double x = 0.0, y = 0.0, z = 0.0, w = 1.0;

  static Quat identity() { return {0.0, 0.0, 0.0, 1.0}; }
  static Quat from_axis_angle(const Vec3& axis, double deg) {
    Vec3 a = axis.normalized();
    double h = deg2rad(deg) * 0.5;
    double s = std::sin(h);
    return Quat{a.x * s, a.y * s, a.z * s, std::cos(h)}.canonical();
  }
  static Quat from_euler_xyz(double rx, double ry, double rz) {
    Quat qx = from_axis_angle({1, 0, 0}, rx);
    Quat qy = from_axis_angle({0, 1, 0}, ry);
    Quat qz = from_axis_angle({0, 0, 1}, rz);
    return mul(mul(qz, qy), qx).canonical();
  }
  Quat canonical() const { return w < 0.0 ? Quat{-x, -y, -z, -w} : *this; }
  double len_sq() const { return x * x + y * y + z * z + w * w; }
  Quat normalized() const {
    double l = std::sqrt(len_sq());
    if (l <= kEps) return identity();
    return Quat{x / l, y / l, z / l, w / l}.canonical();
  }
  static Quat mul(const Quat& a, const Quat& b) {
    return Quat{a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
                a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
                a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
                a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z};
  }
  static Vec3 rotate(const Quat& q, const Vec3& v) {
    Quat qv{v.x, v.y, v.z, 0.0};
    Quat qc{-q.x, -q.y, -q.z, q.w};
    Quat r = mul(mul(q, qv), qc);
    return {r.x, r.y, r.z};
  }
  Mat3 to_mat3() const {
    double xx = x * x, yy = y * y, zz = z * z;
    double xy = x * y, xz = x * z, yz = y * z;
    double wx = w * x, wy = w * y, wz = w * z;
    return {{{1.0 - 2.0 * (yy + zz), 2.0 * (xy - wz), 2.0 * (xz + wy)},
             {2.0 * (xy + wz), 1.0 - 2.0 * (xx + zz), 2.0 * (yz - wx)},
             {2.0 * (xz - wy), 2.0 * (yz + wx), 1.0 - 2.0 * (xx + yy)}}};
  }
};

// Translation-Rotation-Scale transform.
struct Trs {
  double translation[3] = {0.0, 0.0, 0.0};
  double rotation[4] = {0.0, 0.0, 0.0, 1.0};  // quaternion x,y,z,w
  double scale[3] = {1.0, 1.0, 1.0};

  Quat quat() const { return Quat{rotation[0], rotation[1], rotation[2], rotation[3]}; }
  Vec3 tvec() const { return {translation[0], translation[1], translation[2]}; }

  static Trs identity() { return Trs{}; }

  Vec3 apply(const Vec3& p) const {
    Quat q = quat();
    return Quat::rotate(q, Vec3{p.x * scale[0], p.y * scale[1], p.z * scale[2]}) + tvec();
  }

  Mat3 basis() const {
    Mat3 m = quat().to_mat3();
    for (int i = 0; i < 3; ++i) {
      m[0][i] *= scale[0];
      m[1][i] *= scale[1];
      m[2][i] *= scale[2];
    }
    return m;
  }
};

}  // namespace pf