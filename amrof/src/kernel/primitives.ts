import type { Face, PbrMaterial, PolyMesh, Vec3 } from './types';
import { DEFAULT_MATERIAL } from './types';
import { orthonormalBasis, triangulateFaceIndices, vAdd, vCross, vDot, vLen, vNorm, vScale, vSub } from './math';
import { weldAndClean } from './topology';

function baseMesh(verts: Vec3[], faces: Face[], mat?: Partial<PbrMaterial>, smoothAngleDeg: number | null = 35): PolyMesh {
  const m: PbrMaterial = { ...DEFAULT_MATERIAL, ...mat };
  return {
    verts,
    faces,
    materials: [m],
    smoothAngleDeg,
    weightedNormals: true,
    nextLineage: faces.length + 1,
  };
}

function makeFace(verts: number[], lineage: number, tags: string[] = [], matId = 0): Face {
  return { verts, lineage, tags, opId: 1, matId };
}

// 1. Box centered at (0,0,0), 8 verts, 6 tagged quad faces
export function makeBox(w = 1, d = 1, h = 1): PolyMesh {
  const hx = Math.max(1e-6, Math.abs(w)) * 0.5;
  const hy = Math.max(1e-6, Math.abs(d)) * 0.5;
  const hz = Math.max(1e-6, Math.abs(h)) * 0.5;
  const verts: Vec3[] = [
    { x: -hx, y: -hy, z: -hz }, // 0
    { x:  hx, y: -hy, z: -hz }, // 1
    { x:  hx, y:  hy, z: -hz }, // 2
    { x: -hx, y:  hy, z: -hz }, // 3
    { x: -hx, y: -hy, z:  hz }, // 4
    { x:  hx, y: -hy, z:  hz }, // 5
    { x:  hx, y:  hy, z:  hz }, // 6
    { x: -hx, y:  hy, z:  hz }, // 7
  ];
  const faces: Face[] = [
    makeFace([4, 5, 6, 7], 1, ['top']),
    makeFace([0, 3, 2, 1], 2, ['bottom']),
    makeFace([0, 1, 5, 4], 3, ['front']),
    makeFace([2, 3, 7, 6], 4, ['back']),
    makeFace([0, 4, 7, 3], 5, ['left']),
    makeFace([1, 2, 6, 5], 6, ['right']),
  ];
  return baseMesh(verts, faces, undefined, 35);
}

// 2. Cylinder / Cone (Z-aligned in [-h/2, +h/2], handles apexes cleanly)
export function makeCone(rBot = 0.5, rTop = 0.5, h = 1, segs = 32): PolyMesh {
  const n = Math.max(3, Math.min(128, Math.round(segs)));
  const hh = Math.max(1e-6, Math.abs(h)) * 0.5;
  const rb = Math.max(0, rBot);
  const rt = Math.max(0, rTop);
  const verts: Vec3[] = [];
  const faces: Face[] = [];
  let lin = 1;

  const hasBot = rb > 1e-9;
  const hasTop = rt > 1e-9;
  if (!hasBot && !hasTop) return makeBox(0.1, 0.1, h);

  if (hasBot && hasTop) {
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n;
      verts.push({ x: rb * Math.cos(a), y: rb * Math.sin(a), z: -hh });
    }
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n;
      verts.push({ x: rt * Math.cos(a), y: rt * Math.sin(a), z: hh });
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      faces.push(makeFace([i, j, n + j, n + i], lin++, ['side']));
    }
    // Bottom cap (CW looking from +Z -> outward -Z)
    const bot: number[] = [];
    for (let i = n - 1; i >= 0; i--) bot.push(i);
    faces.push(makeFace(bot, lin++, ['bottom']));
    // Top cap (CCW looking from +Z -> outward +Z)
    const top: number[] = [];
    for (let i = 0; i < n; i++) top.push(n + i);
    faces.push(makeFace(top, lin++, ['top']));
  } else if (hasBot && !hasTop) {
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n;
      verts.push({ x: rb * Math.cos(a), y: rb * Math.sin(a), z: -hh });
    }
    const apex = verts.length;
    verts.push({ x: 0, y: 0, z: hh });
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      faces.push(makeFace([i, j, apex], lin++, ['side']));
    }
    const bot: number[] = [];
    for (let i = n - 1; i >= 0; i--) bot.push(i);
    faces.push(makeFace(bot, lin++, ['bottom']));
  } else {
    const apex = 0;
    verts.push({ x: 0, y: 0, z: -hh });
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n;
      verts.push({ x: rt * Math.cos(a), y: rt * Math.sin(a), z: hh });
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      faces.push(makeFace([apex, 1 + j, 1 + i], lin++, ['side']));
    }
    const top: number[] = [];
    for (let i = 0; i < n; i++) top.push(1 + i);
    faces.push(makeFace(top, lin++, ['top']));
  }
  return baseMesh(verts, faces);
}

export function makeCylinder(r = 0.5, h = 1, segs = 32): PolyMesh {
  return makeCone(r, r, h, segs);
}

// 3. UV Sphere
export function makeSphere(r = 0.5, uSegs = 32, vSegs = 16): PolyMesh {
  const nu = Math.max(4, Math.min(96, Math.round(uSegs)));
  const nv = Math.max(3, Math.min(48, Math.round(vSegs)));
  const rad = Math.max(1e-6, Math.abs(r));
  const verts: Vec3[] = [];
  const faces: Face[] = [];
  let lin = 1;

  const southIdx = 0;
  verts.push({ x: 0, y: 0, z: -rad });

  for (let j = 1; j < nv; j++) {
    const phi = -Math.PI * 0.5 + (Math.PI * j) / nv;
    const z = rad * Math.sin(phi);
    const rr = rad * Math.cos(phi);
    for (let i = 0; i < nu; i++) {
      const theta = (2 * Math.PI * i) / nu;
      verts.push({ x: rr * Math.cos(theta), y: rr * Math.sin(theta), z });
    }
  }
  const northIdx = verts.length;
  verts.push({ x: 0, y: 0, z: rad });

  const ringStart = (rIdx: number) => 1 + rIdx * nu;

  // South cap
  for (let i = 0; i < nu; i++) {
    const j = (i + 1) % nu;
    faces.push(makeFace([southIdx, ringStart(0) + j, ringStart(0) + i], lin++, ['side']));
  }
  // Middle quad rings
  for (let rIdx = 0; rIdx < nv - 2; rIdx++) {
    const a0 = ringStart(rIdx);
    const b0 = ringStart(rIdx + 1);
    for (let i = 0; i < nu; i++) {
      const j = (i + 1) % nu;
      faces.push(makeFace([a0 + i, a0 + j, b0 + j, b0 + i], lin++, ['side']));
    }
  }
  // North cap
  const topRing = ringStart(nv - 2);
  for (let i = 0; i < nu; i++) {
    const j = (i + 1) % nu;
    faces.push(makeFace([topRing + i, topRing + j, northIdx], lin++, ['side']));
  }
  return baseMesh(verts, faces, undefined, 60);
}

// 4. Torus in XY plane
export function makeTorus(majorR = 0.6, minorR = 0.2, majorSegs = 36, minorSegs = 18): PolyMesh {
  const nMaj = Math.max(6, Math.min(96, Math.round(majorSegs)));
  const nMin = Math.max(4, Math.min(48, Math.round(minorSegs)));
  const R = Math.max(1e-4, majorR);
  const r = Math.max(1e-5, Math.min(minorR, R * 0.98));
  const verts: Vec3[] = [];
  const faces: Face[] = [];
  let lin = 1;

  for (let i = 0; i < nMaj; i++) {
    const u = (2 * Math.PI * i) / nMaj;
    const cu = Math.cos(u), su = Math.sin(u);
    for (let j = 0; j < nMin; j++) {
      const v = (2 * Math.PI * j) / nMin;
      const cv = Math.cos(v), sv = Math.sin(v);
      const rad = R + r * cv;
      verts.push({ x: rad * cu, y: rad * su, z: r * sv });
    }
  }

  for (let i = 0; i < nMaj; i++) {
    const ni = (i + 1) % nMaj;
    for (let j = 0; j < nMin; j++) {
      const nj = (j + 1) % nMin;
      const v00 = i * nMin + j;
      const v10 = ni * nMin + j;
      const v11 = ni * nMin + nj;
      const v01 = i * nMin + nj;
      faces.push(makeFace([v00, v10, v11, v01], lin++, ['side']));
    }
  }
  return baseMesh(verts, faces, undefined, 60);
}

// 5. Pipe (Genus-1 hollow cylinder)
export function makePipe(rOut = 0.5, rIn = 0.3, h = 1.0, segs = 32): PolyMesh {
  const n = Math.max(3, Math.min(128, Math.round(segs)));
  const ro = Math.max(1e-4, rOut);
  const ri = Math.max(1e-5, Math.min(rIn, ro * 0.98));
  const hh = Math.max(1e-6, h) * 0.5;
  const verts: Vec3[] = [];
  const faces: Face[] = [];
  let lin = 1;

  // Rings: 0=outerBot, 1=outerTop, 2=innerBot, 3=innerTop
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    verts.push({ x: ro * Math.cos(a), y: ro * Math.sin(a), z: -hh });
  }
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    verts.push({ x: ro * Math.cos(a), y: ro * Math.sin(a), z: hh });
  }
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    verts.push({ x: ri * Math.cos(a), y: ri * Math.sin(a), z: -hh });
  }
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    verts.push({ x: ri * Math.cos(a), y: ri * Math.sin(a), z: hh });
  }

  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    faces.push(makeFace([i, j, n + j, n + i], lin++, ['side']));
    faces.push(makeFace([2 * n + j, 2 * n + i, 3 * n + i, 3 * n + j], lin++, ['bore']));
    faces.push(makeFace([n + i, n + j, 3 * n + j, 3 * n + i], lin++, ['top']));
    faces.push(makeFace([j, i, 2 * n + i, 2 * n + j], lin++, ['bottom']));
  }
  return baseMesh(verts, faces);
}

// 6. Revolve 2D (r, z) profile around Z axis
export function makeRevolve(profile: [number, number][], segs = 32): PolyMesh {
  const n = Math.max(4, Math.min(128, Math.round(segs)));
  if (profile.length < 2) return makeCylinder(0.5, 1, n);

  const pts: [number, number][] = profile.map(([r, z]) => [Math.max(0, r), z]);
  const isClosedLoop =
    pts.length >= 3 &&
    Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-6;

  if (!isClosedLoop) {
    if (pts[0][0] > 1e-7) pts.unshift([0, pts[0][1]]);
    if (pts[pts.length - 1][0] > 1e-7) pts.push([0, pts[pts.length - 1][1]]);
  } else {
    pts.pop();
  }

  const verts: Vec3[] = [];
  const ringIndices: number[][] = [];
  for (let k = 0; k < pts.length; k++) {
    const [r, z] = pts[k];
    if (r <= 1e-7) {
      const idx = verts.length;
      verts.push({ x: 0, y: 0, z });
      ringIndices.push([idx]);
    } else {
      const ring: number[] = [];
      for (let i = 0; i < n; i++) {
        const a = (2 * Math.PI * i) / n;
        ring.push(verts.length);
        verts.push({ x: r * Math.cos(a), y: r * Math.sin(a), z });
      }
      ringIndices.push(ring);
    }
  }

  const faces: Face[] = [];
  let lin = 1;
  const segCount = isClosedLoop ? pts.length : pts.length - 1;
  for (let k = 0; k < segCount; k++) {
    const rA = ringIndices[k];
    const rB = ringIndices[(k + 1) % pts.length];
    if (rA.length === 1 && rB.length === 1) continue;
    if (rA.length === 1) {
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        faces.push(makeFace([rA[0], rB[j], rB[i]], lin++, ['side']));
      }
    } else if (rB.length === 1) {
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        faces.push(makeFace([rA[i], rA[j], rB[0]], lin++, ['side']));
      }
    } else {
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        faces.push(makeFace([rA[i], rA[j], rB[j], rB[i]], lin++, ['side']));
      }
    }
  }

  // Ensure positive signed volume (flip if profile was traced top-to-bottom)
  const mesh = baseMesh(verts, faces, undefined, 45);
  let vol = 0;
  for (const f of mesh.faces) {
    const tris = triangulateFaceIndices(mesh.verts, f.verts);
    for (let i = 0; i < tris.length; i += 3) {
      const a = mesh.verts[tris[i]], b = mesh.verts[tris[i + 1]], c = mesh.verts[tris[i + 2]];
      vol += vDot(a, vCross(b, c)) / 6;
    }
  }
  if (vol < 0) {
    for (const f of mesh.faces) f.verts.reverse();
  }
  return weldAndClean(mesh, 1e-6);
}

// 7. Helical ISO-style Trapezoidal Thread with smooth entry/exit taper
export function makeThread(rMajor = 0.5, pitch = 0.25, turns = 5, depth = 0.08, segs = 32): PolyMesh {
  const n = Math.max(8, Math.min(96, Math.round(segs)));
  const H = Math.max(1e-4, pitch * Math.max(1, turns));
  const zSteps = Math.max(12, Math.min(240, Math.round(turns * 14)));
  const d = Math.max(1e-5, Math.min(depth, rMajor * 0.45));
  const rRoot = rMajor - d;

  const wave = (phase: number): number => {
    const p = ((phase % 1) + 1) % 1;
    if (p < 0.12) return 0;
    if (p < 0.44) return (p - 0.12) / 0.32;
    if (p < 0.56) return 1;
    if (p < 0.88) return 1 - (p - 0.56) / 0.32;
    return 0;
  };

  const verts: Vec3[] = [];
  for (let zi = 0; zi <= zSteps; zi++) {
    const z = (H * zi) / zSteps;
    const taper = Math.max(0, Math.min(1, Math.min(z / (0.35 * pitch), (H - z) / (0.35 * pitch))));
    for (let j = 0; j < n; j++) {
      const ang = (2 * Math.PI * j) / n;
      const phase = z / pitch - j / n;
      const rad = rRoot + d * wave(phase) * taper;
      verts.push({ x: rad * Math.cos(ang), y: rad * Math.sin(ang), z: z - H * 0.5 });
    }
  }

  const faces: Face[] = [];
  let lin = 1;
  for (let zi = 0; zi < zSteps; zi++) {
    const row0 = zi * n;
    const row1 = (zi + 1) * n;
    for (let j = 0; j < n; j++) {
      const nj = (j + 1) % n;
      faces.push(makeFace([row0 + j, row0 + nj, row1 + nj, row1 + j], lin++, ['thread']));
    }
  }

  const bot: number[] = [];
  for (let j = n - 1; j >= 0; j--) bot.push(j);
  faces.push(makeFace(bot, lin++, ['bottom']));

  const top: number[] = [];
  const lastRow = zSteps * n;
  for (let j = 0; j < n; j++) top.push(lastRow + j);
  faces.push(makeFace(top, lin++, ['top']));

  return baseMesh(verts, faces, undefined, 40);
}

// 8. 2D Polygon Extrusion with Hole Bridging (Spec Section 4: extrude2d_with_holes)
function signedArea2D(pts: [number, number][]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    a += x0 * y1 - x1 * y0;
  }
  return a * 0.5;
}

function segmentsProperlyIntersect(
  a: [number, number], b: [number, number],
  c: [number, number], d: [number, number]
): boolean {
  const cross = (p: [number, number], q: [number, number], r: [number, number]) =>
    (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const c1 = cross(a, b, c), c2 = cross(a, b, d);
  const c3 = cross(c, d, a), c4 = cross(c, d, b);
  return ((c1 > 1e-10 && c2 < -1e-10) || (c1 < -1e-10 && c2 > 1e-10)) &&
         ((c3 > 1e-10 && c4 < -1e-10) || (c3 < -1e-10 && c4 > 1e-10));
}

export function makeExtrude2D(
  outerRaw: [number, number][],
  holesRaw: [number, number][][],
  height = 1.0
): PolyMesh {
  const hh = Math.max(1e-6, Math.abs(height)) * 0.5;
  const outer = signedArea2D(outerRaw) >= 0 ? [...outerRaw] : [...outerRaw].reverse();
  const holes = holesRaw.map((h) => (signedArea2D(h) <= 0 ? [...h] : [...h].reverse()));

  // Build vertices for outer + each hole (bottom & top) so side walls are clean unbridged quads
  const verts: Vec3[] = [];
  const faces: Face[] = [];
  let lin = 1;

  const loops: { pts: [number, number][]; botIdx: number[]; topIdx: number[]; isHole: boolean }[] = [];
  const addLoop = (pts: [number, number][], isHole: boolean) => {
    const botIdx: number[] = [];
    const topIdx: number[] = [];
    for (const [x, y] of pts) {
      botIdx.push(verts.length);
      verts.push({ x, y, z: -hh });
    }
    for (const [x, y] of pts) {
      topIdx.push(verts.length);
      verts.push({ x, y, z: hh });
    }
    loops.push({ pts, botIdx, topIdx, isHole });
  };

  addLoop(outer, false);
  for (const h of holes) addLoop(h, true);

  // Side walls on original unbridged loops
  for (const lp of loops) {
    const m = lp.pts.length;
    for (let i = 0; i < m; i++) {
      const j = (i + 1) % m;
      faces.push(makeFace([lp.botIdx[i], lp.botIdx[j], lp.topIdx[j], lp.topIdx[i]], lin++, [lp.isHole ? 'bore' : 'side']));
    }
  }

  // Bridge holes into outer loop for top & bottom cap triangulation
  // Sort holes descending by max X coordinate
  const holeEntries = loops.slice(1).map((lp) => {
    let maxIdx = 0;
    for (let i = 1; i < lp.pts.length; i++) {
      if (lp.pts[i][0] > lp.pts[maxIdx][0]) maxIdx = i;
    }
    return { lp, maxIdx, maxX: lp.pts[maxIdx][0] };
  });
  holeEntries.sort((a, b) => b.maxX - a.maxX);

  type CapNode = { pt: [number, number]; bot: number; top: number };
  let stitched: CapNode[] = loops[0].pts.map((pt, i) => ({
    pt,
    bot: loops[0].botIdx[i],
    top: loops[0].topIdx[i],
  }));

  for (const he of holeEntries) {
    const hp = he.lp.pts[he.maxIdx];
    let bestOi = 0;
    let bestScore = Infinity;

    for (let oi = 0; oi < stitched.length; oi++) {
      const op = stitched[oi].pt;
      const dx = op[0] - hp[0];
      const dy = op[1] - hp[1];
      let score = Math.hypot(dx, dy);
      if (dx < -1e-9) score *= 10; // penalize left of hp

      // Visibility check against stitched edges
      let blocked = false;
      for (let e = 0; e < stitched.length; e++) {
        const a = stitched[e].pt;
        const b = stitched[(e + 1) % stitched.length].pt;
        if (segmentsProperlyIntersect(hp, op, a, b)) {
          blocked = true;
          break;
        }
      }
      if (!blocked && score < bestScore) {
        bestScore = score;
        bestOi = oi;
      }
    }

    // Splice hole loop via zero-width bridge (oi -> h_start .. h_start -> oi)
    const hLen = he.lp.pts.length;
    const holeNodes: CapNode[] = [];
    for (let k = 0; k <= hLen; k++) {
      const idx = (he.maxIdx + k) % hLen;
      holeNodes.push({
        pt: he.lp.pts[idx],
        bot: he.lp.botIdx[idx],
        top: he.lp.topIdx[idx],
      });
    }
    const bridgeBack = stitched[bestOi];
    stitched = [
      ...stitched.slice(0, bestOi + 1),
      ...holeNodes,
      bridgeBack,
      ...stitched.slice(bestOi + 1),
    ];
  }

  // Triangulate top cap (CCW) & bottom cap (CW)
  const topRing = stitched.map((s) => s.top);
  const topTris = triangulateFaceIndices(verts, topRing);
  for (let i = 0; i < topTris.length; i += 3) {
    faces.push(makeFace([topTris[i], topTris[i + 1], topTris[i + 2]], lin++, ['top']));
  }

  // Mirror top triangulation onto bottom indices with reversed winding so caps match identically
  const topToBot = new Map<number, number>();
  for (const s of stitched) topToBot.set(s.top, s.bot);
  for (let i = 0; i < topTris.length; i += 3) {
    const b0 = topToBot.get(topTris[i])!;
    const b1 = topToBot.get(topTris[i + 1])!;
    const b2 = topToBot.get(topTris[i + 2])!;
    faces.push(makeFace([b0, b2, b1], lin++, ['bottom']));
  }

  return baseMesh(verts, faces);
}

// 9. Exact Involute Spur Gear (Spec Section 3: spur_gear)
export function makeSpurGear(
  teeth = 20,
  mod = 0.08,
  height = 0.24,
  pressureAngleDeg = 20,
  boreR = 0.22
): PolyMesh {
  const z = Math.max(4, Math.min(200, Math.round(teeth)));
  const m = Math.max(1e-4, mod);
  const alpha = (Math.max(5, Math.min(45, pressureAngleDeg)) * Math.PI) / 180;

  const rp = (m * z) * 0.5;
  const ra = rp + m;
  const rf = Math.max(rp - 1.25 * m, 0.1 * rp);
  const rb = rp * Math.cos(alpha);

  const inv = (r: number) => {
    if (r <= rb) return 0;
    const phi = Math.acos(Math.min(1, rb / r));
    return Math.tan(phi) - phi;
  };

  const backlash = (0.04 * m) / (2 * rp);
  const invAlpha = Math.tan(alpha) - alpha;
  const rawAng = (r: number) => Math.PI / (2 * z) - backlash + invAlpha - inv(r);

  // Binary search truncate rTip if tooth becomes pointy
  const minTipAng = Math.PI / (24 * z);
  let rTip = ra;
  if (rawAng(ra) < minTipAng) {
    let lo = Math.max(rb, rf);
    let hi = ra;
    for (let it = 0; it < 20; it++) {
      const mid = (lo + hi) * 0.5;
      if (rawAng(mid) < minTipAng) hi = mid;
      else lo = mid;
    }
    rTip = lo;
  }

  const rStart = Math.max(rb, rf);
  const outer: [number, number][] = [];
  const flankSteps = 4;

  for (let t = 0; t < z; t++) {
    const toothCenter = (2 * Math.PI * t) / z;
    // Root fillet start
    const rootHalf = Math.min(Math.PI / z - 1e-4, rawAng(rStart) + 0.06 / z);
    outer.push([rf * Math.cos(toothCenter - rootHalf), rf * Math.sin(toothCenter - rootHalf)]);

    // Rising involute flank
    for (let k = 0; k <= flankSteps; k++) {
      const r = rStart + ((rTip - rStart) * k) / flankSteps;
      const a = toothCenter - rawAng(r);
      outer.push([r * Math.cos(a), r * Math.sin(a)]);
    }
    // Falling involute flank
    for (let k = flankSteps; k >= 0; k--) {
      const r = rStart + ((rTip - rStart) * k) / flankSteps;
      const a = toothCenter + rawAng(r);
      outer.push([r * Math.cos(a), r * Math.sin(a)]);
    }
    outer.push([rf * Math.cos(toothCenter + rootHalf), rf * Math.sin(toothCenter + rootHalf)]);
  }

  const holes: [number, number][][] = [];
  if (boreR > 1e-5 && boreR < rf * 0.92) {
    const boreSegs = 32;
    const hole: [number, number][] = [];
    for (let i = 0; i < boreSegs; i++) {
      const a = -(2 * Math.PI * i) / boreSegs; // CW hole
      hole.push([boreR * Math.cos(a), boreR * Math.sin(a)]);
    }
    holes.push(hole);
  }

  return makeExtrude2D(outer, holes, height);
}

// 10. Loft between closed 2D sections with arc-length resampling & cyclic twist minimization
function resamplePolygon2D(pts: [number, number][], segs: number): [number, number][] {
  const n = pts.length;
  const cumLen = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    cumLen[i + 1] = cumLen[i] + Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  const total = cumLen[n];
  if (total <= 1e-12) return Array.from({ length: segs }, () => [0, 0]);
  const out: [number, number][] = [];
  let seg = 0;
  for (let i = 0; i < segs; i++) {
    const target = (total * i) / segs;
    while (seg + 1 < n && cumLen[seg + 1] < target) seg++;
    const span = Math.max(1e-12, cumLen[seg + 1] - cumLen[seg]);
    const t = (target - cumLen[seg]) / span;
    const a = pts[seg];
    const b = pts[(seg + 1) % n];
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

export function makeLoft(
  sections: { z: number; poly: [number, number][] }[],
  segs = 32
): PolyMesh {
  const n = Math.max(8, Math.min(128, Math.round(segs)));
  const sorted = [...sections].sort((a, b) => a.z - b.z);
  if (sorted.length < 2) return makeCylinder(0.5, 1, n);

  const rings: [number, number][][] = sorted.map((s) => {
    const oriented = signedArea2D(s.poly) >= 0 ? s.poly : [...s.poly].reverse();
    return resamplePolygon2D(oriented, n);
  });

  // Cyclically align each ring to minimize centered squared distance to previous ring
  for (let k = 1; k < rings.length; k++) {
    const prev = rings[k - 1];
    const curr = rings[k];
    let bestShift = 0;
    let bestCost = Infinity;
    for (let shift = 0; shift < n; shift++) {
      let cost = 0;
      for (let i = 0; i < n; i++) {
        const p = prev[i];
        const q = curr[(i + shift) % n];
        const dx = p[0] - q[0], dy = p[1] - q[1];
        cost += dx * dx + dy * dy;
      }
      if (cost < bestCost) {
        bestCost = cost;
        bestShift = shift;
      }
    }
    if (bestShift !== 0) {
      rings[k] = curr.map((_, i) => curr[(i + bestShift) % n]);
    }
  }

  const verts: Vec3[] = [];
  for (let k = 0; k < rings.length; k++) {
    const z = sorted[k].z;
    for (let i = 0; i < n; i++) {
      verts.push({ x: rings[k][i][0], y: rings[k][i][1], z });
    }
  }

  const faces: Face[] = [];
  let lin = 1;
  for (let k = 0; k < rings.length - 1; k++) {
    const r0 = k * n;
    const r1 = (k + 1) * n;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      faces.push(makeFace([r0 + i, r0 + j, r1 + j, r1 + i], lin++, ['side']));
    }
  }

  const bot: number[] = [];
  for (let i = n - 1; i >= 0; i--) bot.push(i);
  faces.push(makeFace(bot, lin++, ['bottom']));

  const top: number[] = [];
  const last = (rings.length - 1) * n;
  for (let i = 0; i < n; i++) top.push(last + i);
  faces.push(makeFace(top, lin++, ['top']));

  return baseMesh(verts, faces, undefined, 45);
}

// 11. Mitered Parallel-Transport Sweep Tube along 3D path (Spec Section 4)
export function makeTube(path: Vec3[], radius = 0.12, segs = 16, closed = false): PolyMesh {
  const n = Math.max(4, Math.min(64, Math.round(segs)));
  if (path.length < 2) return makeCylinder(radius, 1, n);
  const m = path.length;

  const dirs: Vec3[] = [];
  for (let i = 0; i < (closed ? m : m - 1); i++) {
    dirs.push(vNorm(vSub(path[(i + 1) % m], path[i])));
  }

  // Parallel transport frame via minimal Rodrigues rotation
  const initDir = closed ? vNorm(vSub(path[1], path[m - 1])) : dirs[0];
  let normal = orthonormalBasis(initDir).u;

  const verts: Vec3[] = [];
  for (let i = 0; i < m; i++) {
    const dIn = i === 0 ? (closed ? dirs[m - 1] : dirs[0]) : dirs[i - 1];
    const dOut = i === m - 1 ? (closed ? dirs[0] : dirs[m - 2]) : dirs[i];

    // Rotate normal from dIn to dOut
    if (i > 0) {
      const axis = vCross(dIn, dOut);
      const axisLen = vLen(axis);
      if (axisLen > 1e-8) {
        const k = vScale(axis, 1 / axisLen);
        const cosT = Math.max(-1, Math.min(1, vDot(dIn, dOut)));
        const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
        // Rodrigues formula
        normal = vNorm(
          vAdd(
            vAdd(vScale(normal, cosT), vScale(vCross(k, normal), sinT)),
            vScale(k, vDot(k, normal) * (1 - cosT))
          )
        );
      }
    }

    const binormal = vNorm(vCross(dOut, normal));
    const bisector = vAdd(dIn, dOut);
    const plane = vLen(bisector) > 1e-6 ? vNorm(bisector) : dOut;
    const denom = Math.max(0.25, vDot(dOut, plane));

    for (let j = 0; j < n; j++) {
      const a = (2 * Math.PI * j) / n;
      const offset = vAdd(vScale(normal, radius * Math.cos(a)), vScale(binormal, radius * Math.sin(a)));
      const proj = vSub(offset, vScale(dOut, vDot(offset, plane) / denom));
      verts.push(vAdd(path[i], proj));
    }
  }

  const faces: Face[] = [];
  let lin = 1;
  const segCount = closed ? m : m - 1;
  for (let i = 0; i < segCount; i++) {
    const r0 = i * n;
    const r1 = ((i + 1) % m) * n;
    for (let j = 0; j < n; j++) {
      const nj = (j + 1) % n;
      faces.push(makeFace([r0 + j, r0 + nj, r1 + nj, r1 + j], lin++, ['side']));
    }
  }

  if (!closed) {
    const startCap: number[] = [];
    for (let j = n - 1; j >= 0; j--) startCap.push(j);
    faces.push(makeFace(startCap, lin++, ['bottom']));
    const endCap: number[] = [];
    const last = (m - 1) * n;
    for (let j = 0; j < n; j++) endCap.push(last + j);
    faces.push(makeFace(endCap, lin++, ['top']));
  }

  return baseMesh(verts, faces, undefined, 50);
}

// 12. 3D Text using built-in 5x7 bitmap glyph table with 4% inter-row gap (zero non-manifold edges!)
const GLYPHS_5X7: Record<string, string[]> = {
  A: ['01110','10001','10001','11111','10001','10001','10001'],
  B: ['11110','10001','10001','11110','10001','10001','11110'],
  C: ['01110','10001','10000','10000','10000','10001','01110'],
  D: ['11100','10010','10001','10001','10001','10010','11100'],
  E: ['11111','10000','10000','11110','10000','10000','11111'],
  F: ['11111','10000','10000','11110','10000','10000','10000'],
  G: ['01110','10001','10000','10111','10001','10001','01110'],
  H: ['10001','10001','10001','11111','10001','10001','10001'],
  I: ['01110','00100','00100','00100','00100','00100','01110'],
  J: ['00111','00010','00010','00010','10010','10010','01100'],
  K: ['10001','10010','10100','11000','10100','10010','10001'],
  L: ['10000','10000','10000','10000','10000','10000','11111'],
  M: ['10001','11011','10101','10101','10001','10001','10001'],
  N: ['10001','11001','10101','10011','10001','10001','10001'],
  O: ['01110','10001','10001','10001','10001','10001','01110'],
  P: ['11110','10001','10001','11110','10000','10000','10000'],
  Q: ['01110','10001','10001','10001','10101','10010','01101'],
  R: ['11110','10001','10001','11110','10100','10010','10001'],
  S: ['01111','10000','10000','01110','00001','00001','11110'],
  T: ['11111','00100','00100','00100','00100','00100','00100'],
  U: ['10001','10001','10001','10001','10001','10001','01110'],
  V: ['10001','10001','10001','10001','10001','01010','00100'],
  W: ['10001','10001','10001','10101','10101','11011','10001'],
  X: ['10001','10001','01010','00100','01010','10001','10001'],
  Y: ['10001','10001','01010','00100','00100','00100','00100'],
  Z: ['11111','00001','00010','00100','01000','10000','11111'],
  '0': ['01110','10011','10101','10101','11001','10001','01110'],
  '1': ['00100','01100','00100','00100','00100','00100','01110'],
  '2': ['01110','10001','00001','00110','01000','10000','11111'],
  '3': ['11110','00001','00001','01110','00001','00001','11110'],
  '4': ['00010','00110','01010','10010','11111','00010','00010'],
  '5': ['11111','10000','11110','00001','00001','10001','01110'],
  '6': ['01110','10000','11110','10001','10001','10001','01110'],
  '7': ['11111','00001','00010','00100','01000','01000','01000'],
  '8': ['01110','10001','10001','01110','10001','10001','01110'],
  '9': ['01110','10001','10001','01111','00001','00001','01110'],
  '-': ['00000','00000','00000','11111','00000','00000','00000'],
  '.': ['00000','00000','00000','00000','00000','01100','01100'],
  '_': ['00000','00000','00000','00000','00000','00000','11111'],
  ':': ['00000','00100','00100','00000','00100','00100','00000'],
  ' ': ['00000','00000','00000','00000','00000','00000','00000'],
};

export function makeText3D(text = 'AMROF', size = 0.6, depth = 0.12): PolyMesh {
  const upper = text.toUpperCase();
  const cell = size / 7;
  const rowGap = cell * 0.04;
  const totalWidth = Math.max(1, upper.length * 6 - 1) * cell;
  const xOff = -totalWidth * 0.5;
  const yOff = -(7 * cell) * 0.5;
  const hz = Math.max(1e-4, depth) * 0.5;

  const verts: Vec3[] = [];
  const faces: Face[] = [];
  let lin = 1;

  for (let ci = 0; ci < upper.length; ci++) {
    const glyph = GLYPHS_5X7[upper[ci]] ?? GLYPHS_5X7[' '];
    for (let r = 0; r < 7; r++) {
      const rowStr = glyph[r];
      let c = 0;
      while (c < 5) {
        if (rowStr[c] !== '1') {
          c++;
          continue;
        }
        const startC = c;
        while (c < 5 && rowStr[c] === '1') c++;
        const x0 = xOff + (ci * 6 + startC) * cell;
        const x1 = xOff + (ci * 6 + c) * cell;
        const y0 = yOff + (6 - r) * cell + rowGap * 0.5;
        const y1 = yOff + (7 - r) * cell - rowGap * 0.5;
        const b = verts.length;
        verts.push(
          { x: x0, y: y0, z: -hz }, { x: x1, y: y0, z: -hz },
          { x: x1, y: y1, z: -hz }, { x: x0, y: y1, z: -hz },
          { x: x0, y: y0, z:  hz }, { x: x1, y: y0, z:  hz },
          { x: x1, y: y1, z:  hz }, { x: x0, y: y1, z:  hz }
        );
        faces.push(
          makeFace([b + 4, b + 5, b + 6, b + 7], lin++, ['top']),
          makeFace([b + 0, b + 3, b + 2, b + 1], lin++, ['bottom']),
          makeFace([b + 0, b + 1, b + 5, b + 4], lin++, ['side']),
          makeFace([b + 2, b + 3, b + 7, b + 6], lin++, ['side']),
          makeFace([b + 0, b + 4, b + 7, b + 3], lin++, ['side']),
          makeFace([b + 1, b + 2, b + 6, b + 5], lin++, ['side'])
        );
      }
    }
  }
  return verts.length > 0 ? baseMesh(verts, faces, undefined, 25) : makeBox(0.2, 0.2, depth);
}
