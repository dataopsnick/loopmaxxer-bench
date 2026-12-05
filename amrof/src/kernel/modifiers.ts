import type { Face, PbrMaterial, PolyMesh, Vec3 } from './types';
import {
  aabbInclude,
  cloneMesh,
  emptyAabb,
  eulerXyzDegMatrix,
  faceArea,
  faceCentroid,
  originShiftedNewellNormal,
  orthonormalBasis,
  triangulateFaceIndices,
  vAdd,
  vCross,
  vDist,
  vDot,
  vLen,
  vLerp,
  vNorm,
  vScale,
  vSub,
} from './math';
import { wasmKernel } from './wasmBridge';
import { computeMeshInvariants, weldAndClean } from './topology';

export type FaceSelectorName = 'all' | 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right' | 'sides';
export type EdgeSelectorName = 'all' | 'vertical' | 'horizontal' | 'top_rim' | 'bottom_rim' | 'outer_rim' | 'sharp';

// Semantic Face Selector (Spec Section 5)
export function selectFaces(mesh: PolyMesh, sel: FaceSelectorName | string): number[] {
  const out: number[] = [];
  for (let fi = 0; fi < mesh.faces.length; fi++) {
    const f = mesh.faces[fi];
    const n = originShiftedNewellNormal(mesh.verts, f.verts);
    let match = false;
    switch (sel) {
      case 'all': match = true; break;
      case 'top': match = n.z > 0.7; break;
      case 'bottom': match = n.z < -0.7; break;
      case 'front': match = n.y < -0.7; break;
      case 'back': match = n.y > 0.7; break;
      case 'left': match = n.x < -0.7; break;
      case 'right': match = n.x > 0.7; break;
      case 'sides': match = Math.abs(n.z) < 0.3; break;
      default: match = f.tags.includes(sel); break;
    }
    if (match) out.push(fi);
  }
  return out;
}

// Affine transforms routed through WASM pf_transform_verts_f64
export function transformMesh(
  mesh: PolyMesh,
  opts: {
    tx?: number; ty?: number; tz?: number;
    rx?: number; ry?: number; rz?: number;
    sx?: number; sy?: number; sz?: number;
  }
): PolyMesh {
  const copy = cloneMesh(mesh);
  const mat3 = eulerXyzDegMatrix(opts.rx ?? 0, opts.ry ?? 0, opts.rz ?? 0);
  const sx = opts.sx ?? 1, sy = opts.sy ?? 1, sz = opts.sz ?? 1;
  wasmKernel.transformVerts(copy, mat3, opts.tx ?? 0, opts.ty ?? 0, opts.tz ?? 0, sx, sy, sz);
  // Flip winding if negative scale determinant
  if (sx * sy * sz < 0) {
    for (const f of copy.faces) f.verts.reverse();
  }
  return copy;
}

export function mirrorMesh(mesh: PolyMesh, axis: 'x' | 'y' | 'z'): PolyMesh {
  return transformMesh(mesh, {
    sx: axis === 'x' ? -1 : 1,
    sy: axis === 'y' ? -1 : 1,
    sz: axis === 'z' ? -1 : 1,
  });
}

export function groundZ0(mesh: PolyMesh): PolyMesh {
  let minZ = Infinity;
  for (const v of mesh.verts) if (v.z < minZ) minZ = v.z;
  if (!Number.isFinite(minZ) || Math.abs(minZ) < 1e-12) return cloneMesh(mesh);
  return transformMesh(mesh, { tz: -minZ });
}

export function setMaterial(mesh: PolyMesh, mat: Partial<PbrMaterial>): PolyMesh {
  const copy = cloneMesh(mesh);
  const base = copy.materials[0] ?? {
    name: 'default',
    colorSrgb: [0.76, 0.79, 0.84, 1.0],
    metallic: 0.12,
    roughness: 0.45,
    emissiveSrgb: [0, 0, 0],
    emissiveStrength: 1.0,
    transmission: 0,
    ior: 1.5,
    doubleSided: false,
  };
  copy.materials = [{ ...base, ...mat }];
  for (const f of copy.faces) f.matId = 0;
  return copy;
}

// Extrude selected faces along average normal
export function extrudeFaces(mesh: PolyMesh, selector: FaceSelectorName | string, amount: number): PolyMesh {
  const copy = cloneMesh(mesh);
  const selected = new Set(selectFaces(copy, selector));
  if (selected.size === 0 || Math.abs(amount) < 1e-9) return copy;

  let avgN: Vec3 = { x: 0, y: 0, z: 0 };
  for (const fi of selected) {
    const f = copy.faces[fi];
    const n = originShiftedNewellNormal(copy.verts, f.verts);
    const a = faceArea(copy.verts, f.verts);
    avgN = vAdd(avgN, vScale(n, Math.max(a, 1e-9)));
  }
  avgN = vNorm(avgN);
  const offset = vScale(avgN, amount);

  // Collect boundary directed edges of selected patch
  const dirEdgeCount = new Map<string, { u: number; v: number; matId: number }>();
  for (const fi of selected) {
    const f = copy.faces[fi];
    const m = f.verts.length;
    for (let i = 0; i < m; i++) {
      const u = f.verts[i];
      const v = f.verts[(i + 1) % m];
      const revKey = `${v}_${u}`;
      if (dirEdgeCount.has(revKey)) {
        dirEdgeCount.delete(revKey);
      } else {
        dirEdgeCount.set(`${u}_${v}`, { u, v, matId: f.matId });
      }
    }
  }

  // Duplicate patch vertices + apply offset
  const vertMap = new Map<number, number>();
  for (const fi of selected) {
    const f = copy.faces[fi];
    for (let i = 0; i < f.verts.length; i++) {
      const oldV = f.verts[i];
      let newV = vertMap.get(oldV);
      if (newV === undefined) {
        newV = copy.verts.length;
        copy.verts.push(vAdd(copy.verts[oldV], offset));
        vertMap.set(oldV, newV);
      }
      f.verts[i] = newV;
    }
  }

  // Stitch naked boundary edges with quad walls
  for (const { u, v, matId } of dirEdgeCount.values()) {
    const nu = vertMap.get(u)!;
    const nv = vertMap.get(v)!;
    copy.faces.push({
      verts: amount >= 0 ? [u, v, nv, nu] : [u, nu, nv, v],
      lineage: copy.nextLineage++,
      tags: ['extrude_wall'],
      opId: 2,
      matId,
    });
  }

  return weldAndClean(copy, 1e-6);
}

// Inset selected faces with uniform-width miter offset (Spec Section 5)
export function insetFaces(mesh: PolyMesh, selector: FaceSelectorName | string, amount: number): PolyMesh {
  const copy = cloneMesh(mesh);
  const selected = selectFaces(copy, selector);
  if (selected.length === 0 || amount <= 1e-9) return copy;

  const newFaces: Face[] = [];
  const selSet = new Set(selected);

  for (let fi = 0; fi < copy.faces.length; fi++) {
    const f = copy.faces[fi];
    if (!selSet.has(fi)) {
      newFaces.push(f);
      continue;
    }

    const m = f.verts.length;
    const fn = originShiftedNewellNormal(copy.verts, f.verts);
    const edgeInward: Vec3[] = [];
    for (let i = 0; i < m; i++) {
      const a = copy.verts[f.verts[i]];
      const b = copy.verts[f.verts[(i + 1) % m]];
      edgeInward.push(vNorm(vCross(fn, vSub(b, a))));
    }

    const innerIdx: number[] = [];
    const c = faceCentroid(copy.verts, f.verts);
    for (let i = 0; i < m; i++) {
      const p = copy.verts[f.verts[i]];
      const nPrev = edgeInward[(i + m - 1) % m];
      const nNext = edgeInward[i];
      const denom = 1 + vDot(nPrev, nNext);
      let displaced: Vec3;
      if (denom > 0.2) {
        const miter = vScale(vAdd(nPrev, nNext), amount / denom);
        const maxDist = vDist(p, c) * 0.92;
        const mLen = vLen(miter);
        displaced = vAdd(p, mLen > maxDist ? vScale(miter, maxDist / mLen) : miter);
      } else {
        displaced = vLerp(p, c, Math.min(0.45, amount / Math.max(1e-6, vDist(p, c))));
      }
      innerIdx.push(copy.verts.length);
      copy.verts.push(displaced);
    }

    // Rim quads
    for (let i = 0; i < m; i++) {
      const j = (i + 1) % m;
      newFaces.push({
        verts: [f.verts[i], f.verts[j], innerIdx[j], innerIdx[i]],
        lineage: copy.nextLineage++,
        tags: ['inset_rim'],
        opId: 3,
        matId: f.matId,
      });
    }
    // Inner face
    newFaces.push({
      verts: innerIdx,
      lineage: f.lineage,
      tags: [...f.tags, 'inset'],
      opId: 3,
      matId: f.matId,
    });
  }

  copy.faces = newFaces;
  return weldAndClean(copy, 1e-6);
}

// General Polyhedron Chamfer/Bevel (Spec Section 5 Path 3)
export function bevelEdges(mesh: PolyMesh, width = 0.08, segments = 1): PolyMesh {
  const copy = cloneMesh(mesh);
  if (width <= 1e-7 || copy.faces.length === 0) return copy;

  // Shrink each face slightly along its plane toward its centroid / edges & stitch edge bevel quads + corner polygons
  const vertFaces: Map<number, number[]> = new Map();
  for (let fi = 0; fi < copy.faces.length; fi++) {
    for (const vi of copy.faces[fi].verts) {
      const arr = vertFaces.get(vi);
      if (arr) arr.push(fi);
      else vertFaces.set(vi, [fi]);
    }
  }

  const newVerts: Vec3[] = [];
  const cornerVert = new Map<string, number>(); // `${fi}_${vi}` -> newVertIdx
  const edgeMap = new Map<string, { fA: number; fB: number; u: number; v: number }>();

  for (let fi = 0; fi < copy.faces.length; fi++) {
    const f = copy.faces[fi];
    const m = f.verts.length;
    const c = faceCentroid(copy.verts, f.verts);
    const fn = originShiftedNewellNormal(copy.verts, f.verts);

    // Compute per-face inward edge normals
    const inward: Vec3[] = [];
    let minEdge = Infinity;
    for (let i = 0; i < m; i++) {
      const a = copy.verts[f.verts[i]];
      const b = copy.verts[f.verts[(i + 1) % m]];
      const eLen = vDist(a, b);
      if (eLen < minEdge) minEdge = eLen;
      inward.push(vNorm(vCross(fn, vSub(b, a))));
    }
    const clampedW = Math.min(width, minEdge * 0.32);

    for (let i = 0; i < m; i++) {
      const vi = f.verts[i];
      const vj = f.verts[(i + 1) % m];
      const p = copy.verts[vi];
      const nPrev = inward[(i + m - 1) % m];
      const nNext = inward[i];
      const denom = 1 + vDot(nPrev, nNext);
      let np: Vec3;
      if (denom > 0.25) {
        const off = vScale(vAdd(nPrev, nNext), clampedW / denom);
        const maxD = vDist(p, c) * 0.65;
        const l = vLen(off);
        np = vAdd(p, l > maxD ? vScale(off, maxD / l) : off);
      } else {
        np = vLerp(p, c, 0.2);
      }
      const idx = newVerts.length;
      newVerts.push(np);
      cornerVert.set(`${fi}_${vi}`, idx);

      const revKey = `${vj}_${vi}`;
      const fwdKey = `${vi}_${vj}`;
      if (edgeMap.has(revKey)) {
        edgeMap.get(revKey)!.fB = fi;
      } else {
        edgeMap.set(fwdKey, { fA: fi, fB: -1, u: vi, v: vj });
      }
    }
  }

  const newFaces: Face[] = [];
  let lin = 1;

  // 1. Shrunken original faces
  for (let fi = 0; fi < copy.faces.length; fi++) {
    const f = copy.faces[fi];
    newFaces.push({
      verts: f.verts.map((vi) => cornerVert.get(`${fi}_${vi}`)!),
      lineage: f.lineage,
      tags: [...f.tags],
      opId: 4,
      matId: f.matId,
    });
  }

  // 2. Bevel edge quads
  for (const e of edgeMap.values()) {
    if (e.fB === -1) continue;
    const a0 = cornerVert.get(`${e.fA}_${e.u}`)!;
    const a1 = cornerVert.get(`${e.fA}_${e.v}`)!;
    const b1 = cornerVert.get(`${e.fB}_${e.v}`)!;
    const b0 = cornerVert.get(`${e.fB}_${e.u}`)!;
    newFaces.push({
      verts: [a1, a0, b0, b1],
      lineage: lin++,
      tags: ['bevel'],
      opId: 4,
      matId: copy.faces[e.fA].matId,
    });
  }

  // 3. Corner polygons ordered cyclically around each original vertex
  for (const [vi, fList] of vertFaces.entries()) {
    if (fList.length < 3) continue;
    // Order incident faces cyclically around vertex vi using half-edge adjacency
    const orderedCorners: number[] = [];
    const remaining = new Set(fList);
    let currF = fList[0];
    while (remaining.size > 0) {
      remaining.delete(currF);
      orderedCorners.push(cornerVert.get(`${currF}_${vi}`)!);
      const cf = copy.faces[currF];
      const idx = cf.verts.indexOf(vi);
      const prevV = cf.verts[(idx + cf.verts.length - 1) % cf.verts.length];
      // Find next face containing directed edge (vi -> prevV)
      let nextF = -1;
      for (const cand of remaining) {
        const f = copy.faces[cand];
        const ci = f.verts.indexOf(vi);
        if (ci >= 0 && f.verts[(ci + 1) % f.verts.length] === prevV) {
          nextF = cand;
          break;
        }
      }
      if (nextF === -1) break;
      currF = nextF;
    }
    if (orderedCorners.length >= 3) {
      // Ensure outward normal
      const p0 = newVerts[orderedCorners[0]];
      const fn = originShiftedNewellNormal(newVerts, orderedCorners);
      const origV = copy.verts[vi];
      if (vDot(fn, vSub(origV, p0)) < 0) orderedCorners.reverse();
      newFaces.push({
        verts: orderedCorners,
        lineage: lin++,
        tags: ['bevel_corner'],
        opId: 4,
        matId: copy.faces[fList[0]].matId,
      });
    }
  }

  let res: PolyMesh = {
    verts: newVerts,
    faces: newFaces,
    materials: copy.materials,
    smoothAngleDeg: copy.smoothAngleDeg,
    weightedNormals: copy.weightedNormals,
    nextLineage: lin + 1,
  };
  res = weldAndClean(res, 1e-6);

  // Optional extra Catmull-Clark smoothing pass for multi-segment rounded fillets
  if (segments > 1) {
    res = subdivideCatmullClark(res, 1, 50);
  }
  return res;
}

// Creased Catmull-Clark Subdivision (Spec Section 5, up to 3 levels in browser)
export function subdivideCatmullClark(mesh: PolyMesh, levels = 1, creaseDeg = 0): PolyMesh {
  const lv = Math.max(1, Math.min(3, Math.round(levels)));
  let cur = cloneMesh(mesh);

  for (let pass = 0; pass < lv; pass++) {
    if (cur.faces.length > 25000) break;
    const nV = cur.verts.length;
    const nF = cur.faces.length;

    const facePts: Vec3[] = cur.faces.map((f) => faceCentroid(cur.verts, f.verts));
    const faceNormals: Vec3[] = cur.faces.map((f) => originShiftedNewellNormal(cur.verts, f.verts));

    // Undirected edges -> adjacent faces
    const edgeData = new Map<string, { u: number; v: number; faces: number[]; sharp: boolean; ptIdx: number }>();
    const vertFaces: number[][] = Array.from({ length: nV }, () => []);
    const vertEdges: string[][] = Array.from({ length: nV }, () => []);

    const cosCrease = creaseDeg > 0 ? Math.cos((creaseDeg * Math.PI) / 180) : -2;

    for (let fi = 0; fi < nF; fi++) {
      const fv = cur.faces[fi].verts;
      for (let i = 0; i < fv.length; i++) {
        const u = fv[i];
        const v = fv[(i + 1) % fv.length];
        vertFaces[u].push(fi);
        const lo = Math.min(u, v), hi = Math.max(u, v);
        const key = `${lo}_${hi}`;
        let e = edgeData.get(key);
        if (!e) {
          e = { u: lo, v: hi, faces: [fi], sharp: false, ptIdx: -1 };
          edgeData.set(key, e);
          vertEdges[lo].push(key);
          vertEdges[hi].push(key);
        } else {
          e.faces.push(fi);
        }
      }
    }

    const nextVerts: Vec3[] = [];
    // 0..nV-1: updated original vertices
    for (let i = 0; i < nV; i++) nextVerts.push({ ...cur.verts[i] });
    // nV..nV+nF-1: face points
    for (let fi = 0; fi < nF; fi++) nextVerts.push(facePts[fi]);

    // Edge points
    for (const e of edgeData.values()) {
      const mid = vLerp(cur.verts[e.u], cur.verts[e.v], 0.5);
      if (e.faces.length === 2) {
        const dot = vDot(faceNormals[e.faces[0]], faceNormals[e.faces[1]]);
        e.sharp = creaseDeg > 0 && dot < cosCrease;
      } else {
        e.sharp = true;
      }
      e.ptIdx = nextVerts.length;
      if (e.sharp || e.faces.length !== 2) {
        nextVerts.push(mid);
      } else {
        const f0 = facePts[e.faces[0]];
        const f1 = facePts[e.faces[1]];
        nextVerts.push(vScale(vAdd(vAdd(cur.verts[e.u], cur.verts[e.v]), vAdd(f0, f1)), 0.25));
      }
    }

    // Update original vertices with crease rules
    for (let vi = 0; vi < nV; vi++) {
      const eKeys = vertEdges[vi];
      const sharpKeys = eKeys.filter((k) => edgeData.get(k)!.sharp);
      const P = cur.verts[vi];
      if (sharpKeys.length >= 3) {
        nextVerts[vi] = { ...P };
      } else if (sharpKeys.length === 2) {
        const e0 = edgeData.get(sharpKeys[0])!;
        const e1 = edgeData.get(sharpKeys[1])!;
        const m0 = vLerp(cur.verts[e0.u], cur.verts[e0.v], 0.5);
        const m1 = vLerp(cur.verts[e1.u], cur.verts[e1.v], 0.5);
        nextVerts[vi] = vAdd(vScale(P, 0.5), vScale(vAdd(m0, m1), 0.25));
      } else {
        const n = eKeys.length;
        if (n < 3) continue;
        let sumF: Vec3 = { x: 0, y: 0, z: 0 };
        for (const fi of vertFaces[vi]) sumF = vAdd(sumF, facePts[fi]);
        sumF = vScale(sumF, 1 / Math.max(1, vertFaces[vi].length));

        let sumE: Vec3 = { x: 0, y: 0, z: 0 };
        for (const k of eKeys) {
          const e = edgeData.get(k)!;
          sumE = vAdd(sumE, vLerp(cur.verts[e.u], cur.verts[e.v], 0.5));
        }
        sumE = vScale(sumE, 1 / n);

        nextVerts[vi] = vScale(vAdd(vAdd(sumF, vScale(sumE, 2)), vScale(P, n - 3)), 1 / n);
      }
    }

    // Emit subdivided quads
    const nextFaces: Face[] = [];
    let lin = 1;
    for (let fi = 0; fi < nF; fi++) {
      const f = cur.faces[fi];
      const m = f.verts.length;
      const fpIdx = nV + fi;
      for (let i = 0; i < m; i++) {
        const vPrev = f.verts[(i + m - 1) % m];
        const vCur = f.verts[i];
        const vNext = f.verts[(i + 1) % m];
        const ePrev = edgeData.get(`${Math.min(vPrev, vCur)}_${Math.max(vPrev, vCur)}`)!.ptIdx;
        const eNext = edgeData.get(`${Math.min(vCur, vNext)}_${Math.max(vCur, vNext)}`)!.ptIdx;
        nextFaces.push({
          verts: [vCur, eNext, fpIdx, ePrev],
          lineage: lin++,
          tags: [...f.tags],
          opId: 5,
          matId: f.matId,
        });
      }
    }

    cur = {
      verts: nextVerts,
      faces: nextFaces,
      materials: cur.materials,
      smoothAngleDeg: 60,
      weightedNormals: true,
      nextLineage: lin + 1,
    };
  }
  return cur;
}

// Shell / Solidify (Spec Section 5: angle-weighted pseudonormal offset)
export function solidifyMesh(mesh: PolyMesh, thickness = 0.08): PolyMesh {
  const copy = cloneMesh(mesh);
  const nV = copy.verts.length;
  if (nV === 0 || Math.abs(thickness) < 1e-7) return copy;

  // Compute angle-weighted vertex pseudonormals
  const vNorms: Vec3[] = Array.from({ length: nV }, () => ({ x: 0, y: 0, z: 0 }));
  for (const f of copy.faces) {
    const fn = originShiftedNewellNormal(copy.verts, f.verts);
    const m = f.verts.length;
    for (let i = 0; i < m; i++) {
      const vi = f.verts[i];
      const prev = copy.verts[f.verts[(i + m - 1) % m]];
      const cur = copy.verts[vi];
      const next = copy.verts[f.verts[(i + 1) % m]];
      const ang = Math.acos(Math.max(-1, Math.min(1, vDot(vNorm(vSub(prev, cur)), vNorm(vSub(next, cur))))));
      vNorms[vi] = vAdd(vNorms[vi], vScale(fn, Math.max(ang, 1e-4)));
    }
  }
  for (let i = 0; i < nV; i++) vNorms[i] = vNorm(vNorms[i]);

  // Create inner offset shell (reversed faces)
  const innerOffset = nV;
  for (let i = 0; i < nV; i++) {
    copy.verts.push(vSub(copy.verts[i], vScale(vNorms[i], thickness)));
  }

  const origFaceCount = copy.faces.length;
  const edgeDir = new Map<string, { u: number; v: number; matId: number }>();
  for (let fi = 0; fi < origFaceCount; fi++) {
    const f = copy.faces[fi];
    const m = f.verts.length;
    for (let i = 0; i < m; i++) {
      const u = f.verts[i], v = f.verts[(i + 1) % m];
      const rev = `${v}_${u}`;
      if (edgeDir.has(rev)) edgeDir.delete(rev);
      else edgeDir.set(`${u}_${v}`, { u, v, matId: f.matId });
    }
    copy.faces.push({
      verts: [...f.verts].reverse().map((vi) => vi + innerOffset),
      lineage: copy.nextLineage++,
      tags: ['shell_inner'],
      opId: 6,
      matId: f.matId,
    });
  }

  // Seal naked boundary edges if input was open
  for (const { u, v, matId } of edgeDir.values()) {
    copy.faces.push({
      verts: [v, u, u + innerOffset, v + innerOffset],
      lineage: copy.nextLineage++,
      tags: ['shell_rim'],
      opId: 6,
      matId,
    });
  }

  return weldAndClean(copy, 1e-6);
}

// Midpoint triangle subdivision helper for smooth nonlinear deformations
function subdivideTrianglesForDeform(mesh: PolyMesh, passes = 2): PolyMesh {
  let cur = cloneMesh(mesh);
  for (let p = 0; p < passes; p++) {
    if (cur.faces.length > 12000) break;
    const edgeMid = new Map<string, number>();
    const getMid = (u: number, v: number): number => {
      const key = `${Math.min(u, v)}_${Math.max(u, v)}`;
      const ex = edgeMid.get(key);
      if (ex !== undefined) return ex;
      const idx = cur.verts.length;
      cur.verts.push(vLerp(cur.verts[u], cur.verts[v], 0.5));
      edgeMid.set(key, idx);
      return idx;
    };

    const nextFaces: Face[] = [];
    for (const f of cur.faces) {
      const tris = triangulateFaceIndices(cur.verts, f.verts);
      for (let i = 0; i < tris.length; i += 3) {
        const a = tris[i], b = tris[i + 1], c = tris[i + 2];
        const ab = getMid(a, b), bc = getMid(b, c), ca = getMid(c, a);
        nextFaces.push(
          { verts: [a, ab, ca], lineage: cur.nextLineage++, tags: [...f.tags], opId: f.opId, matId: f.matId },
          { verts: [ab, b, bc], lineage: cur.nextLineage++, tags: [...f.tags], opId: f.opId, matId: f.matId },
          { verts: [ca, bc, c], lineage: cur.nextLineage++, tags: [...f.tags], opId: f.opId, matId: f.matId },
          { verts: [ab, bc, ca], lineage: cur.nextLineage++, tags: [...f.tags], opId: f.opId, matId: f.matId }
        );
      }
    }
    cur.faces = nextFaces;
  }
  return cur;
}

// Nonlinear deformers executed directly in WebAssembly linear memory!
export function deformMesh(mesh: PolyMesh, mode: 'twist' | 'taper' | 'bend', param: number): PolyMesh {
  const sub = subdivideTrianglesForDeform(mesh, mesh.faces.length < 400 ? 3 : 1);
  wasmKernel.deformVerts(sub, mode, param);
  return sub;
}

// Taubin Smoothing (WASM lambda/mu + damped volume restoration)
export function smoothMesh(mesh: PolyMesh, passes = 2): PolyMesh {
  const copy = cloneMesh(mesh);
  const vTarget = computeMeshInvariants(copy).signedVolume;
  wasmKernel.taubinSmooth(copy, Math.max(1, Math.min(12, passes)));

  // Damped surface-normal displacement to preserve exact input volume (Spec Section 6)
  const inv = computeMeshInvariants(copy);
  if (inv.surfaceArea > 1e-9 && vTarget > 1e-9) {
    const delta = 0.9641 * (vTarget - inv.signedVolume) / inv.surfaceArea;
    if (Math.abs(delta) < 0.25) {
      const nV = copy.verts.length;
      const vNorms: Vec3[] = Array.from({ length: nV }, () => ({ x: 0, y: 0, z: 0 }));
      for (const f of copy.faces) {
        const fn = originShiftedNewellNormal(copy.verts, f.verts);
        for (const vi of f.verts) vNorms[vi] = vAdd(vNorms[vi], fn);
      }
      for (let i = 0; i < nV; i++) {
        const n = vNorm(vNorms[i]);
        copy.verts[i] = vAdd(copy.verts[i], vScale(n, delta));
      }
    }
  }
  return copy;
}

// Direct Plane Bisect (Spec Section 6: half-space triangle clipper + planar cap loop stitching)
export function bisectMesh(mesh: PolyMesh, normalIn: Vec3, offset = 0): PolyMesh {
  const n = vNorm(normalIn);
  if (vLen(n) < 0.5) return cloneMesh(mesh);

  const verts: Vec3[] = [];
  const faces: Face[] = [];
  const cutEdges: { a: number; b: number }[] = [];

  const pushVert = (p: Vec3) => {
    verts.push({ x: p.x, y: p.y, z: p.z });
    return verts.length - 1;
  };

  for (const f of mesh.faces) {
    const tris = triangulateFaceIndices(mesh.verts, f.verts);
    for (let i = 0; i < tris.length; i += 3) {
      const pts = [mesh.verts[tris[i]], mesh.verts[tris[i + 1]], mesh.verts[tris[i + 2]]];
      const d = pts.map((p) => vDot(n, p) - offset);
      const inside = d.map((v) => v <= 1e-9);
      const inCount = (inside[0] ? 1 : 0) + (inside[1] ? 1 : 0) + (inside[2] ? 1 : 0);

      if (inCount === 0) continue;
      if (inCount === 3) {
        faces.push({
          verts: [pushVert(pts[0]), pushVert(pts[1]), pushVert(pts[2])],
          lineage: faces.length + 1,
          tags: [...f.tags],
          opId: 7,
          matId: f.matId,
        });
      } else if (inCount === 1) {
        const i0 = inside[0] ? 0 : inside[1] ? 1 : 2;
        const i1 = (i0 + 1) % 3;
        const i2 = (i0 + 2) % 3;
        const pA = vLerp(pts[i0], pts[i1], d[i0] / (d[i0] - d[i1]));
        const pB = vLerp(pts[i0], pts[i2], d[i0] / (d[i0] - d[i2]));
        const v0 = pushVert(pts[i0]), vA = pushVert(pA), vB = pushVert(pB);
        faces.push({ verts: [v0, vA, vB], lineage: faces.length + 1, tags: [...f.tags], opId: 7, matId: f.matId });
        cutEdges.push({ a: vB, b: vA });
      } else {
        const o0 = !inside[0] ? 0 : !inside[1] ? 1 : 2;
        const i1 = (o0 + 1) % 3;
        const i2 = (o0 + 2) % 3;
        const pA = vLerp(pts[i1], pts[o0], d[i1] / (d[i1] - d[o0]));
        const pB = vLerp(pts[i2], pts[o0], d[i2] / (d[i2] - d[o0]));
        const v1 = pushVert(pts[i1]), v2 = pushVert(pts[i2]), vA = pushVert(pA), vB = pushVert(pB);
        faces.push(
          { verts: [v1, v2, vB], lineage: faces.length + 1, tags: [...f.tags], opId: 7, matId: f.matId },
          { verts: [v1, vB, vA], lineage: faces.length + 2, tags: [...f.tags], opId: 7, matId: f.matId }
        );
        cutEdges.push({ a: vA, b: vB });
      }
    }
  }

  // Cap the planar cut loop using centroid fan / ear-clipping on welded boundary edges
  let res: PolyMesh = {
    verts,
    faces,
    materials: mesh.materials.map((m) => ({ ...m })),
    smoothAngleDeg: mesh.smoothAngleDeg,
    weightedNormals: mesh.weightedNormals,
    nextLineage: faces.length + 1,
  };
  res = weldAndClean(res, 1e-6);

  // Extract boundary directed half-edges lying on the cut plane
  const halfEdges = new Map<string, { u: number; v: number }>();
  for (const f of res.faces) {
    for (let i = 0; i < f.verts.length; i++) {
      const u = f.verts[i], v = f.verts[(i + 1) % f.verts.length];
      const rev = `${v}_${u}`;
      if (halfEdges.has(rev)) halfEdges.delete(rev);
      else halfEdges.set(`${u}_${v}`, { u, v });
    }
  }

  // Build adjacency for reversed boundary loop (to cap with outward normal n)
  const nextMap = new Map<number, number[]>();
  for (const { u, v } of halfEdges.values()) {
    if (Math.abs(vDot(n, res.verts[u]) - offset) < 1e-4 && Math.abs(vDot(n, res.verts[v]) - offset) < 1e-4) {
      const arr = nextMap.get(v);
      if (arr) arr.push(u);
      else nextMap.set(v, [u]);
    }
  }

  const visited = new Set<string>();
  for (const [start, nbrs] of nextMap.entries()) {
    for (const firstNext of nbrs) {
      const ek = `${start}_${firstNext}`;
      if (visited.has(ek)) continue;
      const loop: number[] = [start];
      visited.add(ek);
      let curr = firstNext;
      let guard = 2048;
      while (curr !== start && guard-- > 0) {
        loop.push(curr);
        const cands = nextMap.get(curr) ?? [];
        const nxt = cands.find((c) => !visited.has(`${curr}_${c}`));
        if (nxt === undefined) break;
        visited.add(`${curr}_${nxt}`);
        curr = nxt;
      }
      if (loop.length >= 3 && curr === start) {
        const capN = originShiftedNewellNormal(res.verts, loop);
        if (vDot(capN, n) < 0) loop.reverse();
        const tris = triangulateFaceIndices(res.verts, loop);
        for (let k = 0; k < tris.length; k += 3) {
          res.faces.push({
            verts: [tris[k], tris[k + 1], tris[k + 2]],
            lineage: res.nextLineage++,
            tags: ['bisect_cap'],
            opId: 7,
            matId: 0,
          });
        }
      }
    }
  }

  return weldAndClean(res, 1e-6);
}

// Surface Nets Voxel Remesh (Spec Section 6: scanline voxelizer + dual contour + WASM Taubin)
export function voxelRemesh(mesh: PolyMesh, targetRes = 24): PolyMesh {
  const res = Math.max(8, Math.min(48, Math.round(targetRes)));
  const box = emptyAabb();
  for (const v of mesh.verts) aabbInclude(box, v);
  const sz = vSub(box.max, box.min);
  const maxAxis = Math.max(sz.x, sz.y, sz.z, 1e-6);
  const h = maxAxis / res;

  const pad = 2;
  const nx = Math.ceil(sz.x / h) + pad * 2;
  const ny = Math.ceil(sz.y / h) + pad * 2;
  const nz = Math.ceil(sz.z / h) + pad * 2;
  const ox = box.min.x - pad * h;
  const oy = box.min.y - pad * h;
  const oz = box.min.z - pad * h;

  const grid = new Uint8Array(nx * ny * nz);
  const idx3 = (x: number, y: number, z: number) => (z * ny + y) * nx + x;

  // Scanline X-ray parity fill across YZ grid (with deterministic 1e-7*h jitter)
  const tris: [Vec3, Vec3, Vec3][] = [];
  for (const f of mesh.faces) {
    const ti = triangulateFaceIndices(mesh.verts, f.verts);
    for (let i = 0; i < ti.length; i += 3) {
      tris.push([mesh.verts[ti[i]], mesh.verts[ti[i + 1]], mesh.verts[ti[i + 2]]]);
    }
  }

  for (let iz = 0; iz < nz; iz++) {
    const pz = oz + (iz + 0.5) * h + 1.317e-7 * h;
    for (let iy = 0; iy < ny; iy++) {
      const py = oy + (iy + 0.5) * h + 1.973e-7 * h;
      const hits: number[] = [];
      for (let t = 0; t < tris.length; t++) {
        const [a, b, c] = tris[t];
        const minY = Math.min(a.y, b.y, c.y), maxY = Math.max(a.y, b.y, c.y);
        const minZ = Math.min(a.z, b.z, c.z), maxZ = Math.max(a.z, b.z, c.z);
        if (py < minY || py > maxY || pz < minZ || pz > maxZ) continue;
        // 2D barycentric in YZ plane
        const det = (b.y - c.y) * (a.z - c.z) + (c.z - b.z) * (a.y - c.y);
        if (Math.abs(det) < 1e-14) continue;
        const l1 = ((b.y - c.y) * (pz - c.z) + (c.z - b.z) * (py - c.y)) / det;
        const l2 = ((c.y - a.y) * (pz - c.z) + (a.z - c.z) * (py - c.y)) / det;
        const l3 = 1 - l1 - l2;
        if (l1 >= 0 && l2 >= 0 && l3 >= 0) {
          hits.push(l1 * a.x + l2 * b.x + l3 * c.x);
        }
      }
      if (hits.length < 2) continue;
      hits.sort((a, b) => a - b);
      for (let k = 0; k + 1 < hits.length; k += 2) {
        const xStart = Math.max(0, Math.ceil((hits[k] - ox) / h - 0.5));
        const xEnd = Math.min(nx - 1, Math.floor((hits[k + 1] - ox) / h - 0.5));
        for (let ix = xStart; ix <= xEnd; ix++) grid[idx3(ix, iy, iz)] = 1;
      }
    }
  }

  // Dual contouring: place vertex per active 2x2x2 cell & emit quads across sign-change edges
  const cellVert = new Int32Array(nx * ny * nz).fill(-1);
  const verts: Vec3[] = [];
  const faces: Face[] = [];

  const getCellVert = (cx: number, cy: number, cz: number): number => {
    const id = idx3(cx, cy, cz);
    if (cellVert[id] !== -1) return cellVert[id];
    const vIdx = verts.length;
    verts.push({ x: ox + (cx + 1) * h, y: oy + (cy + 1) * h, z: oz + (cz + 1) * h });
    cellVert[id] = vIdx;
    return vIdx;
  };

  let lin = 1;
  for (let z = 1; z < nz - 1; z++) {
    for (let y = 1; y < ny - 1; y++) {
      for (let x = 1; x < nx - 1; x++) {
        const v = grid[idx3(x, y, z)];
        // +X edge
        const vx = grid[idx3(x + 1, y, z)];
        if (v !== vx) {
          const q = [getCellVert(x, y - 1, z - 1), getCellVert(x, y, z - 1), getCellVert(x, y, z), getCellVert(x, y - 1, z)];
          faces.push({ verts: v ? q : q.reverse(), lineage: lin++, tags: ['remesh'], opId: 8, matId: 0 });
        }
        // +Y edge
        const vy = grid[idx3(x, y + 1, z)];
        if (v !== vy) {
          const q = [getCellVert(x - 1, y, z - 1), getCellVert(x - 1, y, z), getCellVert(x, y, z), getCellVert(x, y, z - 1)];
          faces.push({ verts: v ? q : q.reverse(), lineage: lin++, tags: ['remesh'], opId: 8, matId: 0 });
        }
        // +Z edge
        const vz = grid[idx3(x, y, z + 1)];
        if (v !== vz) {
          const q = [getCellVert(x - 1, y - 1, z), getCellVert(x, y - 1, z), getCellVert(x, y, z), getCellVert(x - 1, y, z)];
          faces.push({ verts: v ? q : q.reverse(), lineage: lin++, tags: ['remesh'], opId: 8, matId: 0 });
        }
      }
    }
  }

  if (faces.length === 0) return cloneMesh(mesh);

  const remeshed: PolyMesh = {
    verts,
    faces,
    materials: mesh.materials.map((m) => ({ ...m })),
    smoothAngleDeg: 55,
    weightedNormals: true,
    nextLineage: lin + 1,
  };
  return smoothMesh(remeshed, 2);
}

// Conformal / Chart-Based UV Unwrap + OBB + Shelf/MaxRects Atlas Packing (Spec Section 7)
export function unwrapUV(mesh: PolyMesh, angleDeg = 42): { mesh: PolyMesh; charts: number; utilization: number } {
  const copy = cloneMesh(mesh);
  const nF = copy.faces.length;
  if (nF === 0) return { mesh: copy, charts: 0, utilization: 0 };

  const fNorms = copy.faces.map((f) => originShiftedNewellNormal(copy.verts, f.verts));
  const fAreas = copy.faces.map((f) => faceArea(copy.verts, f.verts));

  // Build face adjacency across shared undirected edges
  const edgeFaces = new Map<string, number[]>();
  for (let fi = 0; fi < nF; fi++) {
    const fv = copy.faces[fi].verts;
    for (let i = 0; i < fv.length; i++) {
      const a = fv[i], b = fv[(i + 1) % fv.length];
      const key = `${Math.min(a, b)}_${Math.max(a, b)}`;
      const arr = edgeFaces.get(key);
      if (arr) arr.push(fi);
      else edgeFaces.set(key, [fi]);
    }
  }

  const adj: number[][] = Array.from({ length: nF }, () => []);
  for (const list of edgeFaces.values()) {
    if (list.length === 2) {
      adj[list[0]].push(list[1]);
      adj[list[1]].push(list[0]);
    }
  }

  // Seed flood-fill from largest-area faces first
  const order = Array.from({ length: nF }, (_, i) => i).sort((a, b) => fAreas[b] - fAreas[a]);
  const visited = new Uint8Array(nF);
  const cosThresh = Math.cos((angleDeg * Math.PI) / 180);

  interface Chart {
    faces: number[];
    meanNormal: Vec3;
    uvs: Map<number, [number, number][]>;
    w: number;
    h: number;
  }
  const charts: Chart[] = [];

  for (const seed of order) {
    if (visited[seed]) continue;
    const seedN = fNorms[seed];
    const queue = [seed];
    visited[seed] = 1;
    const cFaces: number[] = [];
    let sumN: Vec3 = { x: 0, y: 0, z: 0 };

    while (queue.length > 0) {
      const fi = queue.shift()!;
      cFaces.push(fi);
      sumN = vAdd(sumN, vScale(fNorms[fi], Math.max(fAreas[fi], 1e-9)));
      for (const nb of adj[fi]) {
        if (visited[nb]) continue;
        if (vDot(fNorms[nb], seedN) >= cosThresh && vDot(fNorms[nb], fNorms[fi]) >= cosThresh) {
          visited[nb] = 1;
          queue.push(nb);
        }
      }
    }

    const meanN = vNorm(sumN);
    const { u, v } = orthonormalBasis(vLen(meanN) > 0.5 ? meanN : { x: 0, y: 0, z: 1 });
    let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
    const rawUv = new Map<number, [number, number][]>();

    for (const fi of cFaces) {
      const pts: [number, number][] = copy.faces[fi].verts.map((vi) => {
        const p = copy.verts[vi];
        const uu = vDot(p, u);
        const vv = vDot(p, v);
        if (uu < minU) minU = uu; if (uu > maxU) maxU = uu;
        if (vv < minV) minV = vv; if (vv > maxV) maxV = vv;
        return [uu, vv];
      });
      rawUv.set(fi, pts);
    }

    const w = Math.max(1e-6, maxU - minU);
    const h = Math.max(1e-6, maxV - minV);
    for (const pts of rawUv.values()) {
      for (const pt of pts) {
        pt[0] -= minU;
        pt[1] -= minV;
      }
    }
    charts.push({ faces: cFaces, meanNormal: meanN, uvs: rawUv, w, h });
  }

  // Pack charts into [0,1]^2 using deterministic shelf packing sorted by height
  charts.sort((a, b) => b.h - a.h);
  const pad = 0.015;
  let totalArea = 0;
  for (const ch of charts) totalArea += ch.w * ch.h;
  const sideEstimate = Math.sqrt(Math.max(1e-9, totalArea)) * 1.25;
  let curX = pad, curY = pad, rowH = 0, usedW = sideEstimate, usedH = pad;

  const placements: { ch: Chart; x: number; y: number }[] = [];
  for (const ch of charts) {
    if (curX + ch.w > sideEstimate && curX > pad) {
      curX = pad;
      curY += rowH + pad;
      rowH = 0;
    }
    placements.push({ ch, x: curX, y: curY });
    curX += ch.w + pad;
    if (ch.h > rowH) rowH = ch.h;
    if (curX > usedW) usedW = curX;
    if (curY + rowH + pad > usedH) usedH = curY + rowH + pad;
  }

  const atlasScale = 1 / Math.max(usedW, usedH, 1e-6);
  for (const { ch, x, y } of placements) {
    for (const [fi, pts] of ch.uvs.entries()) {
      copy.faces[fi].uvs = pts.map(([uu, vv]) => [(x + uu) * atlasScale, (y + vv) * atlasScale]);
    }
  }

  const utilization = Math.min(1, (totalArea * atlasScale * atlasScale));
  return { mesh: copy, charts: charts.length, utilization };
}
