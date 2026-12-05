import type { Aabb, Face, PolyMesh, Vec3 } from './types';

export const VEC_ZERO: Vec3 = { x: 0, y: 0, z: 0 };

export function v3(x: number, y: number, z: number): Vec3 {
  return { x, y, z };
}

export function vAdd(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function vSub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function vScale(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

export function vDot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function vCross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function vLenSq(a: Vec3): number {
  return a.x * a.x + a.y * a.y + a.z * a.z;
}

export function vLen(a: Vec3): number {
  return Math.sqrt(vLenSq(a));
}

export function vNorm(a: Vec3): Vec3 {
  const l = vLen(a);
  if (l <= 1e-15) return { x: 0, y: 0, z: 0 };
  return { x: a.x / l, y: a.y / l, z: a.z / l };
}

export function vLerp(a: Vec3, b: Vec3, t: number): Vec3 {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

export function vDistSq(a: Vec3, b: Vec3): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

export function vDist(a: Vec3, b: Vec3): number {
  return Math.sqrt(vDistSq(a, b));
}

// Intrinsic/extrinsic XYZ rotation matrix: Rz(rz) * Ry(ry) * Rx(rx) in degrees
export function eulerXyzDegMatrix(rxDeg: number, ryDeg: number, rzDeg: number): Float64Array {
  const rx = (rxDeg * Math.PI) / 180;
  const ry = (ryDeg * Math.PI) / 180;
  const rz = (rzDeg * Math.PI) / 180;
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);

  return new Float64Array([
    cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx,
    sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx,
    -sy,     cy * sx,                cy * cx,
  ]);
}

export function mulMat3(m: Float64Array, p: Vec3): Vec3 {
  return {
    x: m[0] * p.x + m[1] * p.y + m[2] * p.z,
    y: m[3] * p.x + m[4] * p.y + m[5] * p.z,
    z: m[6] * p.x + m[7] * p.y + m[8] * p.z,
  };
}

export function emptyAabb(): Aabb {
  return {
    min: { x: Infinity, y: Infinity, z: Infinity },
    max: { x: -Infinity, y: -Infinity, z: -Infinity },
  };
}

export function aabbInclude(b: Aabb, p: Vec3): void {
  if (p.x < b.min.x) b.min.x = p.x;
  if (p.y < b.min.y) b.min.y = p.y;
  if (p.z < b.min.z) b.min.z = p.z;
  if (p.x > b.max.x) b.max.x = p.x;
  if (p.y > b.max.y) b.max.y = p.y;
  if (p.z > b.max.z) b.max.z = p.z;
}

export function aabbSize(b: Aabb): Vec3 {
  if (b.min.x > b.max.x) return { x: 0, y: 0, z: 0 };
  return { x: b.max.x - b.min.x, y: b.max.y - b.min.y, z: b.max.z - b.min.z };
}

export function aabbCenter(b: Aabb): Vec3 {
  if (b.min.x > b.max.x) return { x: 0, y: 0, z: 0 };
  return {
    x: (b.min.x + b.max.x) * 0.5,
    y: (b.min.y + b.max.y) * 0.5,
    z: (b.min.z + b.max.z) * 0.5,
  };
}

export function aabbOverlaps(a: Aabb, b: Aabb, eps = 0): boolean {
  return (
    a.min.x <= b.max.x + eps && a.max.x >= b.min.x - eps &&
    a.min.y <= b.max.y + eps && a.max.y >= b.min.y - eps &&
    a.min.z <= b.max.z + eps && a.max.z >= b.min.z - eps
  );
}

// IEC 61966-2-1 sRGB <-> Linear transfer
export function srgbToLinear(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  return clamped <= 0.04045 ? clamped / 12.92 : Math.pow((clamped + 0.055) / 1.055, 2.4);
}

export function linearToSrgb(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  return clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
}

export function hexToSrgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full = clean.length === 3
    ? clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2]
    : clean.padEnd(6, '0');
  const n = parseInt(full.slice(0, 6), 16);
  if (Number.isNaN(n)) return [0.76, 0.79, 0.84];
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

// Origin-shifted Newell normal (prevents catastrophic cancellation at large coordinates)
export function originShiftedNewellNormal(verts: Vec3[], fv: number[]): Vec3 {
  const n = fv.length;
  if (n < 3) return { x: 0, y: 0, z: 0 };
  const o = verts[fv[0]];
  if (!o) return { x: 0, y: 0, z: 0 };
  if (n === 3) {
    const a = vSub(verts[fv[1]], o);
    const b = vSub(verts[fv[2]], o);
    return vNorm(vCross(a, b));
  }
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < n; i++) {
    const a = vSub(verts[fv[i]], o);
    const b = vSub(verts[fv[(i + 1) % n]], o);
    nx += (a.y - b.y) * (a.z + b.z);
    ny += (a.z - b.z) * (a.x + b.x);
    nz += (a.x - b.x) * (a.y + b.y);
  }
  return vNorm({ x: nx, y: ny, z: nz });
}

export function faceArea(verts: Vec3[], fv: number[]): number {
  const tris = triangulateFaceIndices(verts, fv);
  let sum = 0;
  for (let i = 0; i < tris.length; i += 3) {
    const a = verts[tris[i]];
    const b = verts[tris[i + 1]];
    const c = verts[tris[i + 2]];
    sum += 0.5 * vLen(vCross(vSub(b, a), vSub(c, a)));
  }
  return sum;
}

export function faceCentroid(verts: Vec3[], fv: number[]): Vec3 {
  let x = 0, y = 0, z = 0;
  for (const vi of fv) {
    const p = verts[vi];
    x += p.x; y += p.y; z += p.z;
  }
  const inv = fv.length > 0 ? 1 / fv.length : 0;
  return { x: x * inv, y: y * inv, z: z * inv };
}

export function orthonormalBasis(n: Vec3): { u: Vec3; v: Vec3 } {
  const up = Math.abs(n.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
  const u = vNorm(vCross(up, n));
  const v = vCross(n, u);
  return { u, v };
}

// Quad shorter-diagonal split + planar ear-clipping n-gon triangulation
export function triangulateFaceIndices(verts: Vec3[], fv: number[]): number[] {
  const n = fv.length;
  if (n < 3) return [];
  if (n === 3) return [fv[0], fv[1], fv[2]];
  if (n === 4) {
    const d02 = vDistSq(verts[fv[0]], verts[fv[2]]);
    const d13 = vDistSq(verts[fv[1]], verts[fv[3]]);
    if (d02 <= d13) {
      return [fv[0], fv[1], fv[2], fv[0], fv[2], fv[3]];
    }
    return [fv[1], fv[2], fv[3], fv[1], fv[3], fv[0]];
  }

  // Project onto orthonormal plane basis perpendicular to Newell normal
  const normal = originShiftedNewellNormal(verts, fv);
  if (vLenSq(normal) < 1e-18) {
    const out: number[] = [];
    for (let i = 1; i + 1 < n; i++) out.push(fv[0], fv[i], fv[i + 1]);
    return out;
  }
  const { u, v } = orthonormalBasis(normal);
  const o = verts[fv[0]];
  const pts2d = fv.map((vi) => {
    const d = vSub(verts[vi], o);
    return { vi, x: vDot(d, u), y: vDot(d, v) };
  });

  const ring = pts2d.map((_, i) => i);
  const tris: number[] = [];
  let guard = n * n + 10;

  const cross2 = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) =>
    (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

  const ptInTri = (px: number, py: number, ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => {
    const c1 = cross2(ax, ay, bx, by, px, py);
    const c2 = cross2(bx, by, cx, cy, px, py);
    const c3 = cross2(cx, cy, ax, ay, px, py);
    return c1 >= -1e-11 && c2 >= -1e-11 && c3 >= -1e-11;
  };

  while (ring.length > 3 && guard-- > 0) {
    let clipped = false;
    const m = ring.length;
    for (let i = 0; i < m; i++) {
      const prev = pts2d[ring[(i + m - 1) % m]];
      const curr = pts2d[ring[i]];
      const next = pts2d[ring[(i + 1) % m]];
      if (cross2(prev.x, prev.y, curr.x, curr.y, next.x, next.y) <= 1e-12) continue;

      let hasInside = false;
      for (let j = 0; j < m; j++) {
        if (j === i || j === (i + m - 1) % m || j === (i + 1) % m) continue;
        const p = pts2d[ring[j]];
        // Ignore bridge coordinate duplicates
        if (
          (Math.abs(p.x - prev.x) < 1e-9 && Math.abs(p.y - prev.y) < 1e-9) ||
          (Math.abs(p.x - curr.x) < 1e-9 && Math.abs(p.y - curr.y) < 1e-9) ||
          (Math.abs(p.x - next.x) < 1e-9 && Math.abs(p.y - next.y) < 1e-9)
        ) {
          continue;
        }
        if (ptInTri(p.x, p.y, prev.x, prev.y, curr.x, curr.y, next.x, next.y)) {
          hasInside = true;
          break;
        }
      }

      if (!hasInside) {
        tris.push(prev.vi, curr.vi, next.vi);
        ring.splice(i, 1);
        clipped = true;
        break;
      }
    }
    if (!clipped) break;
  }

  if (ring.length === 3) {
    tris.push(pts2d[ring[0]].vi, pts2d[ring[1]].vi, pts2d[ring[2]].vi);
  } else if (ring.length > 3) {
    // Fan fallback for slightly non-planar polygons
    for (let i = 1; i + 1 < ring.length; i++) {
      tris.push(pts2d[ring[0]].vi, pts2d[ring[i]].vi, pts2d[ring[i + 1]].vi);
    }
  }
  return tris;
}

export function meshToFlatBuffers(mesh: PolyMesh): {
  vertsF64: Float64Array;
  trisU32: Uint32Array;
  triFaceIdx: Uint32Array;
} {
  const vertsF64 = new Float64Array(mesh.verts.length * 3);
  for (let i = 0; i < mesh.verts.length; i++) {
    const v = mesh.verts[i];
    vertsF64[i * 3] = v.x;
    vertsF64[i * 3 + 1] = v.y;
    vertsF64[i * 3 + 2] = v.z;
  }
  const triList: number[] = [];
  const faceMap: number[] = [];
  for (let fi = 0; fi < mesh.faces.length; fi++) {
    const f = mesh.faces[fi];
    const t = triangulateFaceIndices(mesh.verts, f.verts);
    for (let k = 0; k < t.length; k += 3) {
      triList.push(t[k], t[k + 1], t[k + 2]);
      faceMap.push(fi);
    }
  }
  return {
    vertsF64,
    trisU32: new Uint32Array(triList),
    triFaceIdx: new Uint32Array(faceMap),
  };
}

export function cloneMesh(mesh: PolyMesh): PolyMesh {
  return {
    verts: mesh.verts.map((p) => ({ x: p.x, y: p.y, z: p.z })),
    faces: mesh.faces.map((f) => ({
      verts: [...f.verts],
      lineage: f.lineage,
      tags: [...f.tags],
      opId: f.opId,
      matId: f.matId,
      uvs: f.uvs ? f.uvs.map(([u, v]) => [u, v] as [number, number]) : undefined,
    })),
    materials: mesh.materials.map((m) => ({
      ...m,
      colorSrgb: [...m.colorSrgb] as [number, number, number, number],
      emissiveSrgb: [...m.emissiveSrgb] as [number, number, number],
    })),
    smoothAngleDeg: mesh.smoothAngleDeg,
    weightedNormals: mesh.weightedNormals,
    nextLineage: mesh.nextLineage,
  };
}

// Area & angle-weighted corner shading normals per face corner
export function computeCornerShadingNormals(mesh: PolyMesh): Vec3[][] {
  const fCount = mesh.faces.length;
  const fNormals: Vec3[] = new Array(fCount);
  const fAreas: number[] = new Array(fCount);
  const vertFaces: number[][] = Array.from({ length: mesh.verts.length }, () => []);

  for (let fi = 0; fi < fCount; fi++) {
    const f = mesh.faces[fi];
    fNormals[fi] = originShiftedNewellNormal(mesh.verts, f.verts);
    fAreas[fi] = faceArea(mesh.verts, f.verts);
    for (const vi of f.verts) {
      if (vi >= 0 && vi < vertFaces.length) vertFaces[vi].push(fi);
    }
  }

  if (mesh.smoothAngleDeg === null) {
    return mesh.faces.map((f, fi) => f.verts.map(() => fNormals[fi]));
  }

  const cosThresh = Math.cos((mesh.smoothAngleDeg * Math.PI) / 180) - 1e-6;
  const result: Vec3[][] = new Array(fCount);

  for (let fi = 0; fi < fCount; fi++) {
    const f: Face = mesh.faces[fi];
    const fn0 = fNormals[fi];
    const corners: Vec3[] = new Array(f.verts.length);
    for (let ci = 0; ci < f.verts.length; ci++) {
      const vi = f.verts[ci];
      let sx = 0, sy = 0, sz = 0;
      const incident = vertFaces[vi];
      for (let k = 0; k < incident.length; k++) {
        const nfi = incident[k];
        const fn1 = fNormals[nfi];
        if (vLenSq(fn1) < 1e-18) continue;
        if (vLenSq(fn0) > 1e-18 && vDot(fn0, fn1) < cosThresh) continue;

        // Compute corner opening angle weight
        const nf = mesh.faces[nfi];
        const idx = nf.verts.indexOf(vi);
        const prevV = mesh.verts[nf.verts[(idx + nf.verts.length - 1) % nf.verts.length]];
        const curV = mesh.verts[vi];
        const nextV = mesh.verts[nf.verts[(idx + 1) % nf.verts.length]];
        const e1 = vNorm(vSub(prevV, curV));
        const e2 = vNorm(vSub(nextV, curV));
        const ang = Math.max(Math.acos(Math.max(-1, Math.min(1, vDot(e1, e2)))), 1e-4);
        const w = (mesh.weightedNormals ? Math.max(fAreas[nfi], 1e-12) : 1.0) * ang;
        sx += fn1.x * w;
        sy += fn1.y * w;
        sz += fn1.z * w;
      }
      const n = vNorm({ x: sx, y: sy, z: sz });
      corners[ci] = vLenSq(n) > 1e-18 ? n : fn0;
    }
    result[fi] = corners;
  }
  return result;
}
