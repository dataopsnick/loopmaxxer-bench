import type { CachedPart, Face, MeshInvariants, PolyMesh, Vec3 } from './types';
import { emptyAabb, meshToFlatBuffers, vDistSq } from './math';
import { wasmKernel } from './wasmBridge';

// OPT-02: O(V log V) X-Sorted Spatial Vertex Welding (zero hash buckets, bit-exact determinism)
export function weldAndClean(mesh: PolyMesh, tol = 1e-6): PolyMesh {
  const nV = mesh.verts.length;
  if (nV === 0) return mesh;

  const order = new Array<number>(nV);
  for (let i = 0; i < nV; i++) order[i] = i;

  order.sort((ia, ib) => {
    const a = mesh.verts[ia];
    const b = mesh.verts[ib];
    if (a.x !== b.x) return a.x - b.x;
    if (a.y !== b.y) return a.y - b.y;
    if (a.z !== b.z) return a.z - b.z;
    return ia - ib;
  });

  const tolSq = tol * tol;
  const newVerts: Vec3[] = [];
  const remap = new Int32Array(nV);

  for (let idx = 0; idx < nV; idx++) {
    const orig = order[idx];
    const p = mesh.verts[orig];
    let found = -1;
    // Scan backwards in sorted newVerts, breaking immediately when p.x - q.x > tol
    for (let k = newVerts.length - 1; k >= 0; k--) {
      const q = newVerts[k];
      if (p.x - q.x > tol) break;
      if (vDistSq(p, q) <= tolSq) {
        found = k;
        break;
      }
    }
    if (found >= 0) {
      remap[orig] = found;
    } else {
      remap[orig] = newVerts.length;
      newVerts.push({ x: p.x, y: p.y, z: p.z });
    }
  }

  const newFaces: Face[] = [];
  for (const f of mesh.faces) {
    const mapped: number[] = [];
    const mappedUvs: [number, number][] | undefined = f.uvs ? [] : undefined;
    for (let i = 0; i < f.verts.length; i++) {
      const nv = remap[f.verts[i]];
      if (mapped.length === 0 || mapped[mapped.length - 1] !== nv) {
        mapped.push(nv);
        if (mappedUvs && f.uvs) mappedUvs.push(f.uvs[i]);
      }
    }
    if (mapped.length > 1 && mapped[0] === mapped[mapped.length - 1]) {
      mapped.pop();
      if (mappedUvs) mappedUvs.pop();
    }
    if (mapped.length >= 3) {
      // Check distinct vertices
      const distinct = new Set(mapped);
      if (distinct.size >= 3) {
        newFaces.push({
          ...f,
          verts: mapped,
          uvs: mappedUvs,
        });
      }
    }
  }

  // Prune unreferenced vertices deterministically
  const used = new Int32Array(newVerts.length).fill(-1);
  const compactVerts: Vec3[] = [];
  for (const f of newFaces) {
    for (let i = 0; i < f.verts.length; i++) {
      const v = f.verts[i];
      if (used[v] === -1) {
        used[v] = compactVerts.length;
        compactVerts.push(newVerts[v]);
      }
      f.verts[i] = used[v];
    }
  }

  return {
    verts: compactVerts,
    faces: newFaces,
    materials: mesh.materials,
    smoothAngleDeg: mesh.smoothAngleDeg,
    weightedNormals: mesh.weightedNormals,
    nextLineage: mesh.nextLineage,
  };
}

// OPT-10: Flat CSR Vertex-Star Pinch Detector (O(V + F))
function countNonManifoldVertices(numVerts: number, faces: Face[]): number {
  if (numVerts === 0 || faces.length === 0) return 0;
  const counts = new Uint32Array(numVerts);
  let totalCorners = 0;
  for (const f of faces) {
    const m = f.verts.length;
    totalCorners += m;
    for (let i = 0; i < m; i++) {
      const v = f.verts[i];
      if (v >= 0 && v < numVerts) counts[v]++;
    }
  }

  const offsets = new Uint32Array(numVerts + 1);
  for (let v = 0; v < numVerts; v++) offsets[v + 1] = offsets[v] + counts[v];

  const cursor = new Uint32Array(offsets);
  const prevNbr = new Uint32Array(totalCorners);
  const nextNbr = new Uint32Array(totalCorners);

  for (const f of faces) {
    const m = f.verts.length;
    for (let i = 0; i < m; i++) {
      const v = f.verts[i];
      if (v >= 0 && v < numVerts) {
        const slot = cursor[v]++;
        prevNbr[slot] = f.verts[(i + m - 1) % m];
        nextNbr[slot] = f.verts[(i + 1) % m];
      }
    }
  }

  // Reusable scratch table: neighbor vertex -> first corner index
  const nbrOwner = new Int32Array(numVerts).fill(-1);
  const touched: number[] = [];
  let pinchCount = 0;

  for (let v = 0; v < numVerts; v++) {
    const start = offsets[v];
    const deg = offsets[v + 1] - start;
    if (deg <= 1) continue;

    // Tiny Union-Find over incident corners 0..deg-1
    const parent = new Int32Array(deg);
    for (let i = 0; i < deg; i++) parent[i] = i;
    const find = (x: number): number => {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
      }
      return x;
    };
    const unite = (a: number, b: number) => {
      const ra = find(a), rb = find(b);
      if (ra !== rb) parent[ra] = rb;
    };

    for (let i = 0; i < deg; i++) {
      const a = prevNbr[start + i];
      const b = nextNbr[start + i];
      if (nbrOwner[a] === -1) {
        nbrOwner[a] = i;
        touched.push(a);
      } else {
        unite(i, nbrOwner[a]);
      }
      if (nbrOwner[b] === -1) {
        nbrOwner[b] = i;
        touched.push(b);
      } else {
        unite(i, nbrOwner[b]);
      }
    }

    const root0 = find(0);
    let multiFan = false;
    for (let i = 1; i < deg; i++) {
      if (find(i) !== root0) {
        multiFan = true;
        break;
      }
    }
    if (multiFan) pinchCount++;

    for (let i = 0; i < touched.length; i++) nbrOwner[touched[i]] = -1;
    touched.length = 0;
  }

  return pinchCount;
}

// OPT-01: Zero-HashMap Packed-u64 Half-Edge Sort-Sweep + WASM f64 metrics
export function computeMeshInvariants(mesh: PolyMesh): MeshInvariants {
  const nV = mesh.verts.length;
  const nF = mesh.faces.length;

  if (nV === 0 || nF === 0) {
    return {
      vertCount: nV,
      faceCount: nF,
      triCount: 0,
      edgeCount: 0,
      boundaryEdges: 0,
      nonManifoldEdges: 0,
      nonManifoldVerts: 0,
      consistentWinding: true,
      topoInvalidFaces: 0,
      nanVerts: 0,
      degenerateTris: 0,
      components: 0,
      euler: 0,
      genus: 0,
      watertight: false,
      signedVolume: 0,
      surfaceArea: 0,
      compactness: 0,
      negligibleVolume: true,
      bbox: emptyAabb(),
      wasmTimeMs: 0,
    };
  }

  let topoInvalidFaces = 0;
  let totalHalfEdges = 0;
  for (const f of mesh.faces) {
    if (f.verts.length < 3) {
      topoInvalidFaces++;
      continue;
    }
    let bad = false;
    for (const vi of f.verts) {
      if (vi < 0 || vi >= nV) {
        bad = true;
        break;
      }
    }
    if (bad) topoInvalidFaces++;
    else totalHalfEdges += f.verts.length;
  }

  // Pack directed half-edges: ((BigInt(min) << 33n) | (BigInt(max) << 1n) | dir)
  // Using BigUint64Array for zero-object contiguous sort!
  const keys = new BigUint64Array(totalHalfEdges);
  const faceIdxOfKey = new Map<bigint, number[]>(); // only for components union-find via flat pairs
  let ptr = 0;
  for (let fi = 0; fi < nF; fi++) {
    const fv = mesh.faces[fi].verts;
    const m = fv.length;
    if (m < 3) continue;
    for (let i = 0; i < m; i++) {
      const u = fv[i];
      const v = fv[(i + 1) % m];
      if (u < 0 || u >= nV || v < 0 || v >= nV) continue;
      const lo = u < v ? u : v;
      const hi = u < v ? v : u;
      const dir = u < v ? 0n : 1n;
      const key = (BigInt(lo) << 33n) | (BigInt(hi) << 1n) | dir;
      keys[ptr++] = key;
      const undir = key >> 1n;
      const arr = faceIdxOfKey.get(undir);
      if (arr) arr.push(fi);
      else faceIdxOfKey.set(undir, [fi]);
    }
  }

  const slice = ptr === totalHalfEdges ? keys : keys.subarray(0, ptr);
  slice.sort();

  let edgeCount = 0;
  let boundaryEdges = 0;
  let nonManifoldEdges = 0;
  let consistentWinding = true;

  let i = 0;
  while (i < slice.length) {
    const base = slice[i] >> 1n;
    let j = i + 1;
    while (j < slice.length && (slice[j] >> 1n) === base) j++;
    const run = j - i;
    edgeCount++;
    if (run === 1) {
      boundaryEdges++;
    } else if (run === 2) {
      if ((slice[i] ^ slice[i + 1]) !== 1n) {
        consistentWinding = false;
      }
    } else {
      nonManifoldEdges++;
    }
    i = j;
  }

  // Connected components via Union-Find across shared undirected edges
  const parent = new Int32Array(nF);
  for (let fi = 0; fi < nF; fi++) parent[fi] = fi;
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  for (const adj of faceIdxOfKey.values()) {
    const r0 = find(adj[0]);
    for (let k = 1; k < adj.length; k++) {
      const rk = find(adj[k]);
      if (rk !== r0) parent[rk] = r0;
    }
  }
  const roots = new Set<number>();
  for (let fi = 0; fi < nF; fi++) roots.add(find(fi));
  const components = roots.size;

  const nonManifoldVerts = countNonManifoldVertices(nV, mesh.faces);

  // Execute high-precision f64 volume, surface area, AABB, compactness in WASM!
  const { vertsF64, trisU32 } = meshToFlatBuffers(mesh);
  const wasmMetrics = wasmKernel.computeMeshMetrics(vertsF64, trisU32);

  const euler = nV - edgeCount + nF;
  const watertight =
    nF > 0 &&
    topoInvalidFaces === 0 &&
    boundaryEdges === 0 &&
    nonManifoldEdges === 0 &&
    nonManifoldVerts === 0 &&
    wasmMetrics.nanVerts === 0 &&
    consistentWinding;

  const genus = watertight ? Math.max(0, Math.round((2 * components - euler) / 2)) : 0;
  const negligibleVolume = !(
    Number.isFinite(wasmMetrics.compactness) &&
    wasmMetrics.surfaceArea > 0 &&
    wasmMetrics.compactness > 1e-9
  );

  return {
    vertCount: nV,
    faceCount: nF,
    triCount: trisU32.length / 3,
    edgeCount,
    boundaryEdges,
    nonManifoldEdges,
    nonManifoldVerts,
    consistentWinding,
    topoInvalidFaces,
    nanVerts: wasmMetrics.nanVerts,
    degenerateTris: wasmMetrics.degenerateTris,
    components,
    euler,
    genus,
    watertight,
    signedVolume: wasmMetrics.signedVolume,
    surfaceArea: wasmMetrics.surfaceArea,
    compactness: wasmMetrics.compactness,
    negligibleVolume,
    bbox: { min: wasmMetrics.min, max: wasmMetrics.max },
    wasmTimeMs: wasmMetrics.wasmTimeMs,
  };
}

export function createCachedPart(name: string, mesh: PolyMesh, group = 'root', visible = true): CachedPart {
  return {
    name,
    mesh,
    invariants: computeMeshInvariants(mesh),
    group,
    visible,
  };
}
