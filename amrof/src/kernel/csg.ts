import type { Aabb, Face, PbrMaterial, PolyMesh, Vec3 } from './types';
import { DEFAULT_MATERIAL } from './types';
import {
  aabbCenter,
  aabbInclude,
  aabbOverlaps,
  aabbSize,
  emptyAabb,
  vCross,
  vDot,
  vLen,
  vLerp,
  vNorm,
  vSub,
} from './math';
import { BvhTri, pointToTriangleDistSq, TriBvh } from './bvh';
import { computeMeshInvariants, weldAndClean } from './topology';

export type BooleanOpKind = 'union' | 'difference' | 'intersect';

interface CutPlane {
  normal: Vec3;
  d: number;
  bbox: Aabb;
}

const PLANE_EPS = 1e-7;
const COPLANAR_DOT = 1.0 - 1e-6;

function polyAabb(poly: Vec3[]): Aabb {
  const b = emptyAabb();
  for (const p of poly) aabbInclude(b, p);
  return b;
}

// Split a convex polygon by a plane; returns [frontPolys, backPolys] (each 0 or 1 polygon)
function splitConvexPolygonByPlane(poly: Vec3[], normal: Vec3, d: number): Vec3[][] {
  const n = poly.length;
  if (n < 3) return [];
  const dists = new Float64Array(n);
  let hasPos = false;
  let hasNeg = false;
  for (let i = 0; i < n; i++) {
    const dist = vDot(normal, poly[i]) - d;
    dists[i] = dist;
    if (dist > PLANE_EPS) hasPos = true;
    else if (dist < -PLANE_EPS) hasNeg = true;
  }
  if (!hasPos || !hasNeg) return [poly];

  const front: Vec3[] = [];
  const back: Vec3[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const pi = poly[i], pj = poly[j];
    const di = dists[i], dj = dists[j];
    const ti = di > PLANE_EPS ? 1 : di < -PLANE_EPS ? -1 : 0;
    const tj = dj > PLANE_EPS ? 1 : dj < -PLANE_EPS ? -1 : 0;

    if (ti >= 0) front.push(pi);
    if (ti <= 0) back.push(pi);

    if ((ti === 1 && tj === -1) || (ti === -1 && tj === 1)) {
      const t = di / (di - dj);
      const mid = vLerp(pi, pj, t);
      front.push(mid);
      back.push(mid);
    }
  }
  const out: Vec3[][] = [];
  if (front.length >= 3) out.push(front);
  if (back.length >= 3) out.push(back);
  return out.length > 0 ? out : [poly];
}

function polyCentroid(poly: Vec3[]): Vec3 {
  let x = 0, y = 0, z = 0;
  for (const p of poly) {
    x += p.x; y += p.y; z += p.z;
  }
  const inv = 1 / poly.length;
  return { x: x * inv, y: y * inv, z: z * inv };
}

function appendFragment(
  poly: Vec3[],
  flip: boolean,
  matId: number,
  vertsOut: Vec3[],
  facesOut: Face[],
  opId: number
): void {
  if (poly.length < 3) return;
  const base = vertsOut.length;
  for (const p of poly) vertsOut.push({ x: p.x, y: p.y, z: p.z });
  // Fan-triangulate convex clipped polygon
  for (let i = 1; i + 1 < poly.length; i++) {
    const a = base;
    const b = flip ? base + i + 1 : base + i;
    const c = flip ? base + i : base + i + 1;
    const v0 = vertsOut[a], v1 = vertsOut[b], v2 = vertsOut[c];
    const area2 = vLen(vCross(vSub(v1, v0), vSub(v2, v0)));
    if (area2 <= 1e-13) continue;
    facesOut.push({
      verts: [a, b, c],
      lineage: facesOut.length + 1,
      tags: ['csg'],
      opId,
      matId,
    });
  }
}

function processCsgSide(
  srcBvh: TriBvh,
  otherBvh: TriBvh,
  isSideA: boolean,
  op: BooleanOpKind,
  matOffset: number,
  vertsOut: Vec3[],
  facesOut: Face[]
): void {
  const otherRoot = otherBvh.rootAabb;

  for (let ti = 0; ti < srcBvh.tris.length; ti++) {
    const tri = srcBvh.tris[ti];
    const matId = tri.matId + matOffset;

    // OPT-05: Triangles completely outside opposing solid's root AABB bypass clipping
    if (!aabbOverlaps(tri.bbox, otherRoot, 1e-5)) {
      const keep =
        op === 'union'
          ? true
          : op === 'difference'
            ? isSideA
            : false;
      if (keep) {
        appendFragment([tri.v0, tri.v1, tri.v2], false, matId, vertsOut, facesOut, isSideA ? 1 : 2);
      }
      continue;
    }

    const candidates = otherBvh.queryAabb(tri.bbox, 1e-5);
    const cutPlanes: CutPlane[] = [];
    const coplanarCands: BvhTri[] = [];

    for (let k = 0; k < candidates.length; k++) {
      const tb = otherBvh.tris[candidates[k]];
      const dotN = vDot(tri.normal, tb.normal);

      if (Math.abs(dotN) > COPLANAR_DOT) {
        const distPlane = Math.abs(vDot(tb.normal, tri.v0) - tb.d);
        if (distPlane < 1e-5) {
          coplanarCands.push(tb);
          // Add edge-perpendicular cut planes of tb so coplanar overlap splits cleanly
          const pts = [tb.v0, tb.v1, tb.v2];
          for (let e = 0; e < 3; e++) {
            const p0 = pts[e];
            const p1 = pts[(e + 1) % 3];
            const en = vNorm(vCross(tb.normal, vSub(p1, p0)));
            if (vLen(en) > 0.5) {
              cutPlanes.push({ normal: en, d: vDot(en, p0), bbox: tb.bbox });
            }
          }
        }
        continue;
      }

      // Check triangle straddles tb's plane AND tb straddles tri's plane
      const d0 = vDot(tb.normal, tri.v0) - tb.d;
      const d1 = vDot(tb.normal, tri.v1) - tb.d;
      const d2 = vDot(tb.normal, tri.v2) - tb.d;
      const allPosA = d0 > PLANE_EPS && d1 > PLANE_EPS && d2 > PLANE_EPS;
      const allNegA = d0 < -PLANE_EPS && d1 < -PLANE_EPS && d2 < -PLANE_EPS;
      if (allPosA || allNegA) continue;

      const b0 = vDot(tri.normal, tb.v0) - tri.d;
      const b1 = vDot(tri.normal, tb.v1) - tri.d;
      const b2 = vDot(tri.normal, tb.v2) - tri.d;
      const allPosB = b0 > PLANE_EPS && b1 > PLANE_EPS && b2 > PLANE_EPS;
      const allNegB = b0 < -PLANE_EPS && b1 < -PLANE_EPS && b2 < -PLANE_EPS;
      if (allPosB || allNegB) continue;

      // Deduplicate similar cut planes
      let dup = false;
      for (let p = 0; p < cutPlanes.length; p++) {
        const cp = cutPlanes[p];
        const dn = vDot(cp.normal, tb.normal);
        if (Math.abs(dn) > 1 - 1e-7) {
          const dd = dn > 0 ? Math.abs(cp.d - tb.d) : Math.abs(cp.d + tb.d);
          if (dd < 1e-6) {
            aabbInclude(cp.bbox, tb.bbox.min);
            aabbInclude(cp.bbox, tb.bbox.max);
            dup = true;
            break;
          }
        }
      }
      if (!dup) {
        cutPlanes.push({
          normal: tb.normal,
          d: tb.d,
          bbox: { min: { ...tb.bbox.min }, max: { ...tb.bbox.max } },
        });
      }
    }

    // Clip triangle sequentially against local cut planes (capped at 512 fragments)
    let frags: Vec3[][] = [[tri.v0, tri.v1, tri.v2]];
    for (let p = 0; p < cutPlanes.length; p++) {
      const cp = cutPlanes[p];
      const next: Vec3[][] = [];
      for (let f = 0; f < frags.length; f++) {
        const poly = frags[f];
        if (!aabbOverlaps(polyAabb(poly), cp.bbox, 1e-5)) {
          next.push(poly);
          continue;
        }
        const split = splitConvexPolygonByPlane(poly, cp.normal, cp.d);
        for (const s of split) {
          if (next.length < 512) next.push(s);
        }
      }
      frags = next;
    }

    // Classify each fragment against opposing solid
    for (let f = 0; f < frags.length; f++) {
      const poly = frags[f];
      const c = polyCentroid(poly);

      // Coplanar classification check (finite triangle clamp via pointToTriangleDistSq)
      let coplanarState: 'none' | 'same' | 'opp' = 'none';
      for (let k = 0; k < coplanarCands.length; k++) {
        const tb = coplanarCands[k];
        if (Math.abs(vDot(tb.normal, c) - tb.d) < 1e-5) {
          if (pointToTriangleDistSq(c, tb.v0, tb.v1, tb.v2) < 1e-10) {
            coplanarState = vDot(tri.normal, tb.normal) > 0 ? 'same' : 'opp';
            break;
          }
        }
      }

      let keep = false;
      let flip = false;

      if (coplanarState !== 'none') {
        if (op === 'union') {
          keep = isSideA && coplanarState === 'same';
        } else if (op === 'difference') {
          keep = isSideA && coplanarState === 'opp';
        } else {
          keep = isSideA && coplanarState === 'same';
        }
      } else {
        const inside = otherBvh.isPointInside(c);
        if (op === 'union') {
          keep = !inside;
        } else if (op === 'difference') {
          if (isSideA) {
            keep = !inside;
          } else {
            keep = inside;
            flip = true;
          }
        } else {
          keep = inside;
        }
      }

      if (keep) {
        appendFragment(poly, flip, matId, vertsOut, facesOut, isSideA ? 1 : 2);
      }
    }
  }
}

// Cancel exact duplicate/opposing triangles sharing canonical vertex triple
function cancelOpposingTriangles(mesh: PolyMesh): PolyMesh {
  const counts = new Map<string, { face: Face; net: number }>();
  for (const f of mesh.faces) {
    if (f.verts.length !== 3) continue;
    const [a, b, c] = f.verts;
    if (a === b || b === c || c === a) continue;
    // Canonical sorted key + orientation parity
    const sorted = [a, b, c].sort((x, y) => x - y);
    const key = `${sorted[0]}_${sorted[1]}_${sorted[2]}`;
    // Determine if (a,b,c) is even permutation of sorted
    let inv = 0;
    if (a > b) inv++;
    if (b > c) inv++;
    if (a > c) inv++;
    const sign = (inv & 1) === 0 ? 1 : -1;
    const prev = counts.get(key);
    if (prev) {
      prev.net += sign;
    } else {
      counts.set(key, { face: f, net: sign });
    }
  }

  const outFaces: Face[] = [];
  for (const entry of counts.values()) {
    if (entry.net !== 0) {
      outFaces.push(entry.face);
    }
  }
  return { ...mesh, faces: outFaces };
}

function runCsgCore(meshA: PolyMesh, meshB: PolyMesh, op: BooleanOpKind, nudgeIdx = 0): PolyMesh {
  // Feature-aware normalization (Step 1 of Section 2)
  const boxA = emptyAabb();
  for (const v of meshA.verts) aabbInclude(boxA, v);
  const boxB = emptyAabb();
  for (const v of meshB.verts) aabbInclude(boxB, v);
  const combined = emptyAabb();
  aabbInclude(combined, boxA.min); aabbInclude(combined, boxA.max);
  aabbInclude(combined, boxB.min); aabbInclude(combined, boxB.max);

  const center = aabbCenter(combined);
  const ext = aabbSize(combined);
  const rawScale = Math.max(ext.x, ext.y, ext.z, 1e-9);
  const sA = aabbSize(boxA);
  const sB = aabbSize(boxB);
  const dims = [sA.x, sA.y, sA.z, sB.x, sB.y, sB.z].filter((d) => d > rawScale * 1e-12);
  const feature = dims.length > 0 ? Math.min(...dims) : rawScale;
  const normScale = rawScale > 32 * feature ? Math.max(feature * 32, rawScale / 1e6) : rawScale;
  const invScale = 1 / normScale;

  // Optional tiny deterministic perturbation on retry attempts 1..3
  const nudges: [number, number, number, number][] = [
    [0, 0, 0, 1],
    [1.7e-5, -1.3e-5, 2.1e-5, 1 + 1.9e-5],
    [-2.4e-5, 2.9e-5, -1.6e-5, 1 - 2.3e-5],
    [3.8e-5, 1.9e-5, -3.1e-5, 1 + 3.7e-5],
  ];
  const [nx, ny, nz, ns] = nudges[nudgeIdx] ?? nudges[0];
  const bCenter = aabbCenter(boxB);

  const normA: PolyMesh = {
    ...meshA,
    verts: meshA.verts.map((v) => ({
      x: (v.x - center.x) * invScale,
      y: (v.y - center.y) * invScale,
      z: (v.z - center.z) * invScale,
    })),
  };

  const normB: PolyMesh = {
    ...meshB,
    verts: meshB.verts.map((v) => {
      const bx = (v.x - bCenter.x) * ns + bCenter.x;
      const by = (v.y - bCenter.y) * ns + bCenter.y;
      const bz = (v.z - bCenter.z) * ns + bCenter.z;
      return {
        x: (bx - center.x) * invScale + nx,
        y: (by - center.y) * invScale + ny,
        z: (bz - center.z) * invScale + nz,
      };
    }),
  };

  const bvhA = TriBvh.fromMesh(normA);
  const bvhB = TriBvh.fromMesh(normB);

  const materials: PbrMaterial[] = [
    ...(meshA.materials.length > 0 ? meshA.materials : [{ ...DEFAULT_MATERIAL }]),
    ...(meshB.materials.length > 0 ? meshB.materials : [{ ...DEFAULT_MATERIAL }]),
  ];
  const matOffset = meshA.materials.length > 0 ? meshA.materials.length : 1;

  const vertsOut: Vec3[] = [];
  const facesOut: Face[] = [];

  processCsgSide(bvhA, bvhB, true, op, 0, vertsOut, facesOut);
  processCsgSide(bvhB, bvhA, false, op, matOffset, vertsOut, facesOut);

  let assembled: PolyMesh = {
    verts: vertsOut,
    faces: facesOut,
    materials,
    smoothAngleDeg: meshA.smoothAngleDeg,
    weightedNormals: meshA.weightedNormals,
    nextLineage: facesOut.length + 1,
  };

  assembled = weldAndClean(assembled, 1e-6);
  assembled = cancelOpposingTriangles(assembled);
  assembled = weldAndClean(assembled, 1e-6);

  // Denormalize back to world coordinates
  for (const v of assembled.verts) {
    v.x = v.x * normScale + center.x;
    v.y = v.y * normScale + center.y;
    v.z = v.z * normScale + center.z;
  }

  return assembled;
}

export function booleanOp(meshA: PolyMesh, meshB: PolyMesh, op: BooleanOpKind): PolyMesh {
  if (meshA.faces.length === 0) return op === 'union' ? meshB : meshA;
  if (meshB.faces.length === 0) return op === 'intersect' ? meshB : meshA;

  let best = runCsgCore(meshA, meshB, op, 0);
  let bestInv = computeMeshInvariants(best);
  if (bestInv.watertight || (bestInv.boundaryEdges === 0 && bestInv.nonManifoldEdges === 0)) {
    return best;
  }

  // Deterministic perturbation retries if bad edges remain
  let bestBad = bestInv.boundaryEdges + bestInv.nonManifoldEdges * 4;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const cand = runCsgCore(meshA, meshB, op, attempt);
    const inv = computeMeshInvariants(cand);
    const bad = inv.boundaryEdges + inv.nonManifoldEdges * 4;
    if (inv.watertight) return cand;
    if (bad < bestBad && cand.faces.length > 0) {
      best = cand;
      bestBad = bad;
    }
  }
  return best;
}
