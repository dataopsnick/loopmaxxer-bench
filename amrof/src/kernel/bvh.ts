import type { Aabb, PolyMesh, Vec3 } from './types';
import {
  aabbInclude,
  aabbOverlaps,
  emptyAabb,
  meshToFlatBuffers,
  vCross,
  vDot,
  vLen,
  vSub,
} from './math';

export interface BvhTri {
  v0: Vec3;
  v1: Vec3;
  v2: Vec3;
  normal: Vec3;
  d: number; // plane dot(n, v0)
  bbox: Aabb;
  centroid: Vec3;
  faceIdx: number;
  matId: number;
}

interface BvhNode {
  minX: number; minY: number; minZ: number;
  maxX: number; maxY: number; maxZ: number;
  leftOrStart: number;
  right: number;
  count: number; // >0 => leaf, 0 => internal
}

// Irrational positive-octant rays from spec Section 2
const R0: Vec3 = { x: 0.7310552815, y: 0.5178911243, z: 0.4442371891 };
const R1: Vec3 = { x: 0.3917284512, y: 0.8129471638, z: 0.4309184726 };
const INV_R0: Vec3 = { x: 1 / R0.x, y: 1 / R0.y, z: 1 / R0.z };
const INV_R1: Vec3 = { x: 1 / R1.x, y: 1 / R1.y, z: 1 / R1.z };

// OPT-03: Flat Binary BVH with median partitioning along longest centroid axis
export class TriBvh {
  readonly tris: BvhTri[];
  readonly order: Uint32Array;
  readonly nodes: BvhNode[] = [];
  readonly rootAabb: Aabb;

  constructor(tris: BvhTri[]) {
    this.tris = tris;
    this.order = new Uint32Array(tris.length);
    for (let i = 0; i < tris.length; i++) this.order[i] = i;

    if (tris.length === 0) {
      this.rootAabb = emptyAabb();
      return;
    }
    this.buildNode(0, tris.length);
    const r = this.nodes[0];
    this.rootAabb = {
      min: { x: r.minX, y: r.minY, z: r.minZ },
      max: { x: r.maxX, y: r.maxY, z: r.maxZ },
    };
  }

  static fromMesh(mesh: PolyMesh): TriBvh {
    const { trisU32, triFaceIdx } = meshToFlatBuffers(mesh);
    const tris: BvhTri[] = [];
    const nT = trisU32.length / 3;
    for (let i = 0; i < nT; i++) {
      const v0 = mesh.verts[trisU32[i * 3]];
      const v1 = mesh.verts[trisU32[i * 3 + 1]];
      const v2 = mesh.verts[trisU32[i * 3 + 2]];
      const cr = vCross(vSub(v1, v0), vSub(v2, v0));
      const len = vLen(cr);
      if (len <= 1e-15) continue;
      const normal = { x: cr.x / len, y: cr.y / len, z: cr.z / len };
      const bbox = emptyAabb();
      aabbInclude(bbox, v0);
      aabbInclude(bbox, v1);
      aabbInclude(bbox, v2);
      const fi = triFaceIdx[i];
      tris.push({
        v0,
        v1,
        v2,
        normal,
        d: vDot(normal, v0),
        bbox,
        centroid: {
          x: (v0.x + v1.x + v2.x) / 3,
          y: (v0.y + v1.y + v2.y) / 3,
          z: (v0.z + v1.z + v2.z) / 3,
        },
        faceIdx: fi,
        matId: mesh.faces[fi]?.matId ?? 0,
      });
    }
    return new TriBvh(tris);
  }

  private buildNode(start: number, end: number): number {
    const nodeIdx = this.nodes.length;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    let cMinX = Infinity, cMinY = Infinity, cMinZ = Infinity;
    let cMaxX = -Infinity, cMaxY = -Infinity, cMaxZ = -Infinity;

    for (let i = start; i < end; i++) {
      const t = this.tris[this.order[i]];
      if (t.bbox.min.x < minX) minX = t.bbox.min.x;
      if (t.bbox.min.y < minY) minY = t.bbox.min.y;
      if (t.bbox.min.z < minZ) minZ = t.bbox.min.z;
      if (t.bbox.max.x > maxX) maxX = t.bbox.max.x;
      if (t.bbox.max.y > maxY) maxY = t.bbox.max.y;
      if (t.bbox.max.z > maxZ) maxZ = t.bbox.max.z;

      if (t.centroid.x < cMinX) cMinX = t.centroid.x;
      if (t.centroid.y < cMinY) cMinY = t.centroid.y;
      if (t.centroid.z < cMinZ) cMinZ = t.centroid.z;
      if (t.centroid.x > cMaxX) cMaxX = t.centroid.x;
      if (t.centroid.y > cMaxY) cMaxY = t.centroid.y;
      if (t.centroid.z > cMaxZ) cMaxZ = t.centroid.z;
    }

    const count = end - start;
    if (count <= 8) {
      this.nodes.push({
        minX, minY, minZ, maxX, maxY, maxZ,
        leftOrStart: start,
        right: 0,
        count,
      });
      return nodeIdx;
    }

    const ex = cMaxX - cMinX;
    const ey = cMaxY - cMinY;
    const ez = cMaxZ - cMinZ;
    const axis = ex >= ey && ex >= ez ? 0 : ey >= ez ? 1 : 2;

    const sub = Array.from(this.order.subarray(start, end));
    sub.sort((a, b) => {
      const ca = this.tris[a].centroid;
      const cb = this.tris[b].centroid;
      return axis === 0 ? ca.x - cb.x : axis === 1 ? ca.y - cb.y : ca.z - cb.z;
    });
    for (let i = 0; i < sub.length; i++) this.order[start + i] = sub[i];

    const mid = start + (count >> 1);
    this.nodes.push({
      minX, minY, minZ, maxX, maxY, maxZ,
      leftOrStart: 0,
      right: 0,
      count: 0,
    });
    const left = this.buildNode(start, mid);
    const right = this.buildNode(mid, end);
    this.nodes[nodeIdx].leftOrStart = left;
    this.nodes[nodeIdx].right = right;
    return nodeIdx;
  }

  // Iterative AABB overlap query (fixed 64-entry stack)
  queryAabb(box: Aabb, eps = 1e-6): number[] {
    const hits: number[] = [];
    if (this.nodes.length === 0) return hits;
    const stack = new Int32Array(64);
    let sp = 0;
    stack[sp++] = 0;
    while (sp > 0) {
      const n = this.nodes[stack[--sp]];
      if (
        n.minX > box.max.x + eps || n.maxX < box.min.x - eps ||
        n.minY > box.max.y + eps || n.maxY < box.min.y - eps ||
        n.minZ > box.max.z + eps || n.maxZ < box.min.z - eps
      ) {
        continue;
      }
      if (n.count > 0) {
        const end = n.leftOrStart + n.count;
        for (let i = n.leftOrStart; i < end; i++) {
          const ti = this.order[i];
          if (aabbOverlaps(this.tris[ti].bbox, box, eps)) hits.push(ti);
        }
      } else {
        if (sp < 62) {
          stack[sp++] = n.leftOrStart;
          stack[sp++] = n.right;
        }
      }
    }
    return hits;
  }

  // OPT-04: Pre-shifted branchless positive-octant ray parity test
  private rayParitySingle(p: Vec3, dir: Vec3, invDir: Vec3): -1 | 0 | 1 {
    if (this.nodes.length === 0) return 0;
    const pLoX = p.x + 1e-4, pLoY = p.y + 1e-4, pLoZ = p.z + 1e-4;
    const pHiX = p.x - 1e-4, pHiY = p.y - 1e-4, pHiZ = p.z - 1e-4;

    const stack = new Int32Array(64);
    let sp = 0;
    stack[sp++] = 0;
    let hits = 0;

    while (sp > 0) {
      const n = this.nodes[stack[--sp]];
      // Positive-octant ray: tmax = min((max - pHi)*invDir), tmin = max((min - pLo)*invDir)
      const tx1 = (n.minX - pLoX) * invDir.x;
      const tx2 = (n.maxX - pHiX) * invDir.x;
      const ty1 = (n.minY - pLoY) * invDir.y;
      const ty2 = (n.maxY - pHiY) * invDir.y;
      const tz1 = (n.minZ - pLoZ) * invDir.z;
      const tz2 = (n.maxZ - pHiZ) * invDir.z;

      const tmin = Math.max(tx1, ty1, tz1);
      const tmax = Math.min(tx2, ty2, tz2);
      if (tmax < 0 || tmax < tmin) continue;

      if (n.count > 0) {
        const end = n.leftOrStart + n.count;
        for (let i = n.leftOrStart; i < end; i++) {
          const tri = this.tris[this.order[i]];
          const e1x = tri.v1.x - tri.v0.x, e1y = tri.v1.y - tri.v0.y, e1z = tri.v1.z - tri.v0.z;
          const e2x = tri.v2.x - tri.v0.x, e2y = tri.v2.y - tri.v0.y, e2z = tri.v2.z - tri.v0.z;
          const px = dir.y * e2z - dir.z * e2y;
          const py = dir.z * e2x - dir.x * e2z;
          const pz = dir.x * e2y - dir.y * e2x;
          const det = e1x * px + e1y * py + e1z * pz;
          if (Math.abs(det) < 1e-10) continue;
          const invDet = 1 / det;
          const tx = p.x - tri.v0.x, ty = p.y - tri.v0.y, tz = p.z - tri.v0.z;
          const u = (tx * px + ty * py + tz * pz) * invDet;
          if (u < -1e-6 || u > 1 + 1e-6) continue;
          const qx = ty * e1z - tz * e1y;
          const qy = tz * e1x - tx * e1z;
          const qz = tx * e1y - ty * e1x;
          const v = (dir.x * qx + dir.y * qy + dir.z * qz) * invDet;
          const w = 1 - u - v;
          if (v < -1e-6 || w < -1e-6) continue;
          const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
          if (t < -1e-6) continue;
          if (t < 1e-6 || u < 1e-6 || v < 1e-6 || w < 1e-6) return -1;
          hits++;
        }
      } else {
        if (sp < 62) {
          stack[sp++] = n.leftOrStart;
          stack[sp++] = n.right;
        }
      }
    }
    return (hits & 1) === 1 ? 1 : 0;
  }

  // Exact Van Oosterom & Strackee solid-angle winding number fallback
  windingNumber(p: Vec3): number {
    let omegaSum = 0;
    for (let i = 0; i < this.tris.length; i++) {
      const t = this.tris[i];
      const ax = t.v0.x - p.x, ay = t.v0.y - p.y, az = t.v0.z - p.z;
      const bx = t.v1.x - p.x, by = t.v1.y - p.y, bz = t.v1.z - p.z;
      const cx = t.v2.x - p.x, cy = t.v2.y - p.y, cz = t.v2.z - p.z;
      const la = Math.sqrt(ax * ax + ay * ay + az * az);
      const lb = Math.sqrt(bx * bx + by * by + bz * bz);
      const lc = Math.sqrt(cx * cx + cy * cy + cz * cz);
      if (la < 1e-12 || lb < 1e-12 || lc < 1e-12) continue;
      const num =
        ax * (by * cz - bz * cy) +
        ay * (bz * cx - bx * cz) +
        az * (bx * cy - by * cx);
      const den =
        la * lb * lc +
        (ax * bx + ay * by + az * bz) * lc +
        (bx * cx + by * cy + bz * cz) * la +
        (cx * ax + cy * ay + cz * az) * lb;
      omegaSum += 2 * Math.atan2(num, den);
    }
    return omegaSum / (4 * Math.PI);
  }

  // Primary R0 -> R1 ray parity with exact solid-angle winding fallback
  isPointInside(p: Vec3): boolean {
    if (this.nodes.length === 0) return false;
    const r = this.nodes[0];
    if (
      p.x < r.minX - 1e-6 || p.x > r.maxX + 1e-6 ||
      p.y < r.minY - 1e-6 || p.y > r.maxY + 1e-6 ||
      p.z < r.minZ - 1e-6 || p.z > r.maxZ + 1e-6
    ) {
      return false;
    }
    const r0 = this.rayParitySingle(p, R0, INV_R0);
    if (r0 !== -1) return r0 === 1;
    const r1 = this.rayParitySingle(p, R1, INV_R1);
    if (r1 !== -1) return r1 === 1;
    return Math.abs(this.windingNumber(p)) > 0.5;
  }

  // General raycast closest positive hit (for wall thickness & clearance queries)
  raycastClosest(origin: Vec3, dir: Vec3, minT = 1e-5, maxT = 1e9): number {
    if (this.nodes.length === 0) return Infinity;
    const invX = Math.abs(dir.x) > 1e-12 ? 1 / dir.x : 1e12;
    const invY = Math.abs(dir.y) > 1e-12 ? 1 / dir.y : 1e12;
    const invZ = Math.abs(dir.z) > 1e-12 ? 1 / dir.z : 1e12;
    let bestT = maxT;
    const stack = new Int32Array(64);
    let sp = 0;
    stack[sp++] = 0;

    while (sp > 0) {
      const n = this.nodes[stack[--sp]];
      const tx1 = (n.minX - origin.x) * invX, tx2 = (n.maxX - origin.x) * invX;
      const ty1 = (n.minY - origin.y) * invY, ty2 = (n.maxY - origin.y) * invY;
      const tz1 = (n.minZ - origin.z) * invZ, tz2 = (n.maxZ - origin.z) * invZ;
      const tmin = Math.max(Math.min(tx1, tx2), Math.min(ty1, ty2), Math.min(tz1, tz2));
      const tmax = Math.min(Math.max(tx1, tx2), Math.max(ty1, ty2), Math.max(tz1, tz2));
      if (tmax < minT || tmin > bestT || tmax < tmin) continue;

      if (n.count > 0) {
        const end = n.leftOrStart + n.count;
        for (let i = n.leftOrStart; i < end; i++) {
          const tri = this.tris[this.order[i]];
          const e1x = tri.v1.x - tri.v0.x, e1y = tri.v1.y - tri.v0.y, e1z = tri.v1.z - tri.v0.z;
          const e2x = tri.v2.x - tri.v0.x, e2y = tri.v2.y - tri.v0.y, e2z = tri.v2.z - tri.v0.z;
          const px = dir.y * e2z - dir.z * e2y;
          const py = dir.z * e2x - dir.x * e2z;
          const pz = dir.x * e2y - dir.y * e2x;
          const det = e1x * px + e1y * py + e1z * pz;
          if (Math.abs(det) < 1e-12) continue;
          const invDet = 1 / det;
          const tx = origin.x - tri.v0.x, ty = origin.y - tri.v0.y, tz = origin.z - tri.v0.z;
          const u = (tx * px + ty * py + tz * pz) * invDet;
          if (u < -1e-6 || u > 1 + 1e-6) continue;
          const qx = ty * e1z - tz * e1y;
          const qy = tz * e1x - tx * e1z;
          const qz = tx * e1y - ty * e1x;
          const v = (dir.x * qx + dir.y * qy + dir.z * qz) * invDet;
          if (v < -1e-6 || u + v > 1 + 1e-6) continue;
          const t = (e2x * qx + e2y * qy + e2z * qz) * invDet;
          if (t >= minT && t < bestT) bestT = t;
        }
      } else if (sp < 62) {
        stack[sp++] = n.leftOrStart;
        stack[sp++] = n.right;
      }
    }
    return bestT < maxT ? bestT : Infinity;
  }
}

export function pointToTriangleDistSq(p: Vec3, a: Vec3, b: Vec3, c: Vec3): number {
  const ab = vSub(b, a);
  const ac = vSub(c, a);
  const ap = vSub(p, a);
  const d1 = vDot(ab, ap), d2 = vDot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return vDot(ap, ap);

  const bp = vSub(p, b);
  const d3 = vDot(ab, bp), d4 = vDot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return vDot(bp, bp);

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    const q = { x: a.x + ab.x * v - p.x, y: a.y + ab.y * v - p.y, z: a.z + ab.z * v - p.z };
    return vDot(q, q);
  }

  const cp = vSub(p, c);
  const d5 = vDot(ab, cp), d6 = vDot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return vDot(cp, cp);

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    const q = { x: a.x + ac.x * w - p.x, y: a.y + ac.y * w - p.y, z: a.z + ac.z * w - p.z };
    return vDot(q, q);
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    const q = {
      x: b.x + (c.x - b.x) * w - p.x,
      y: b.y + (c.y - b.y) * w - p.y,
      z: b.z + (c.z - b.z) * w - p.z,
    };
    return vDot(q, q);
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  const q = {
    x: a.x + ab.x * v + ac.x * w - p.x,
    y: a.y + ab.y * v + ac.y * w - p.y,
    z: a.z + ab.z * v + ac.z * w - p.z,
  };
  return vDot(q, q);
}
