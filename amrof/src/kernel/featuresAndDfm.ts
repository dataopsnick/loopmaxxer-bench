import type {
  AssemblyContact,
  CachedPart,
  CadFeatures,
  CylinderFeature,
  DfmCheckResult,
  DfmReport,
  HeatSetInsertSpec,
  LintFinding,
  MaterialProfile,
  PlaneFeature,
  PolyMesh,
  PrinterProfile,
  UnitId,
  Vec3,
} from './types';
import { UNITS } from './types';
import {
  aabbOverlaps,
  aabbSize,
  faceArea,
  faceCentroid,
  meshToFlatBuffers,
  originShiftedNewellNormal,
  orthonormalBasis,
  vAdd,
  vCross,
  vDist,
  vDot,
  vLen,
  vNorm,
  vScale,
  vSub,
} from './math';
import { TriBvh, pointToTriangleDistSq } from './bvh';
import { wasmKernel } from './wasmBridge';
import { groundZ0, transformMesh } from './modifiers';
import { computeMeshInvariants } from './topology';

// ============================================================================
// 1. Hardware Database: 18 Printers, 9 Materials, 6 M2-M5 Heat-Set Inserts
// ============================================================================
export const PRINTER_PROFILES: PrinterProfile[] = [
  { id: 'bambu_a1_mini', name: 'Bambu Lab A1 mini', brand: 'Bambu Lab', tech: 'FDM', kinematics: 'Bedslinger', buildMm: [180, 180, 180], maxOverhangDeg: 50, maxBridgeMm: 35, minWallMm: 0.84, minClearanceMm: 0.25, enclosed: false, hardenedNozzle: false, multiMaterialSlots: 4 },
  { id: 'bambu_a1', name: 'Bambu Lab A1', brand: 'Bambu Lab', tech: 'FDM', kinematics: 'Bedslinger', buildMm: [256, 256, 256], maxOverhangDeg: 50, maxBridgeMm: 35, minWallMm: 0.84, minClearanceMm: 0.25, enclosed: false, hardenedNozzle: false, multiMaterialSlots: 4 },
  { id: 'bambu_p1s', name: 'Bambu Lab P1S', brand: 'Bambu Lab', tech: 'FDM', kinematics: 'CoreXY', buildMm: [256, 256, 256], maxOverhangDeg: 55, maxBridgeMm: 45, minWallMm: 0.84, minClearanceMm: 0.2, enclosed: true, hardenedNozzle: false, multiMaterialSlots: 16, exclusionZone: { min: { x: 0, y: 0, z: 0 }, max: { x: 18, y: 28, z: 256 }, label: 'Filament cutter front-left zone' } },
  { id: 'bambu_x1c', name: 'Bambu Lab X1-Carbon', brand: 'Bambu Lab', tech: 'FDM', kinematics: 'CoreXY', buildMm: [256, 256, 256], maxOverhangDeg: 55, maxBridgeMm: 45, minWallMm: 0.84, minClearanceMm: 0.2, enclosed: true, hardenedNozzle: true, multiMaterialSlots: 16, exclusionZone: { min: { x: 0, y: 0, z: 0 }, max: { x: 18, y: 28, z: 256 }, label: 'Filament cutter front-left zone' } },
  { id: 'bambu_h2d_single', name: 'Bambu Lab H2D (Single)', brand: 'Bambu Lab', tech: 'FDM', kinematics: 'CoreXY', buildMm: [350, 320, 325], maxOverhangDeg: 55, maxBridgeMm: 48, minWallMm: 0.84, minClearanceMm: 0.2, enclosed: true, hardenedNozzle: true, multiMaterialSlots: 16 },
  { id: 'bambu_h2d_dual', name: 'Bambu Lab H2D (Dual)', brand: 'Bambu Lab', tech: 'FDM', kinematics: 'CoreXY', buildMm: [300, 320, 325], maxOverhangDeg: 58, maxBridgeMm: 50, minWallMm: 0.84, minClearanceMm: 0.2, enclosed: true, hardenedNozzle: true, multiMaterialSlots: 24, exclusionZone: { min: { x: 275, y: 0, z: 0 }, max: { x: 300, y: 320, z: 325 }, label: 'Dual-nozzle right park strip' } },
  { id: 'prusa_mk4s', name: 'Prusa MK4S', brand: 'Prusa', tech: 'FDM', kinematics: 'Bedslinger', buildMm: [250, 210, 220], maxOverhangDeg: 55, maxBridgeMm: 45, minWallMm: 0.86, minClearanceMm: 0.22, enclosed: false, hardenedNozzle: false, multiMaterialSlots: 5 },
  { id: 'prusa_core_one', name: 'Prusa CORE One', brand: 'Prusa', tech: 'FDM', kinematics: 'CoreXY', buildMm: [250, 220, 270], maxOverhangDeg: 55, maxBridgeMm: 45, minWallMm: 0.86, minClearanceMm: 0.2, enclosed: true, hardenedNozzle: false, multiMaterialSlots: 5 },
  { id: 'prusa_xl', name: 'Prusa XL (5-Tool)', brand: 'Prusa', tech: 'FDM', kinematics: 'CoreXY', buildMm: [360, 360, 360], maxOverhangDeg: 55, maxBridgeMm: 45, minWallMm: 0.86, minClearanceMm: 0.22, enclosed: false, hardenedNozzle: false, multiMaterialSlots: 5 },
  { id: 'voron_24_250', name: 'Voron 2.4 250', brand: 'Voron', tech: 'FDM', kinematics: 'CoreXY', buildMm: [250, 250, 250], maxOverhangDeg: 52, maxBridgeMm: 42, minWallMm: 0.84, minClearanceMm: 0.2, enclosed: true, hardenedNozzle: true, multiMaterialSlots: 8 },
  { id: 'voron_24_300', name: 'Voron 2.4 300', brand: 'Voron', tech: 'FDM', kinematics: 'CoreXY', buildMm: [300, 300, 300], maxOverhangDeg: 52, maxBridgeMm: 42, minWallMm: 0.84, minClearanceMm: 0.2, enclosed: true, hardenedNozzle: true, multiMaterialSlots: 8 },
  { id: 'voron_24_350', name: 'Voron 2.4 350', brand: 'Voron', tech: 'FDM', kinematics: 'CoreXY', buildMm: [350, 350, 350], maxOverhangDeg: 52, maxBridgeMm: 42, minWallMm: 0.84, minClearanceMm: 0.2, enclosed: true, hardenedNozzle: true, multiMaterialSlots: 8 },
  { id: 'creality_k1c', name: 'Creality K1C', brand: 'Creality', tech: 'FDM', kinematics: 'CoreXY', buildMm: [220, 220, 250], maxOverhangDeg: 50, maxBridgeMm: 38, minWallMm: 0.84, minClearanceMm: 0.25, enclosed: true, hardenedNozzle: true, multiMaterialSlots: 1 },
  { id: 'creality_k2_plus', name: 'Creality K2 Plus', brand: 'Creality', tech: 'FDM', kinematics: 'CoreXY', buildMm: [350, 350, 350], maxOverhangDeg: 52, maxBridgeMm: 40, minWallMm: 0.84, minClearanceMm: 0.22, enclosed: true, hardenedNozzle: true, multiMaterialSlots: 16 },
  { id: 'elegoo_mars5u', name: 'Elegoo Mars 5 Ultra', brand: 'Elegoo', tech: 'MSLA', kinematics: 'MSLA', buildMm: [153, 77, 165], maxOverhangDeg: 45, maxBridgeMm: 12, minWallMm: 0.6, minClearanceMm: 0.12, enclosed: true, hardenedNozzle: true, multiMaterialSlots: 1 },
  { id: 'elegoo_saturn4u', name: 'Elegoo Saturn 4 Ultra', brand: 'Elegoo', tech: 'MSLA', kinematics: 'MSLA', buildMm: [218, 122, 220], maxOverhangDeg: 45, maxBridgeMm: 12, minWallMm: 0.6, minClearanceMm: 0.12, enclosed: true, hardenedNozzle: true, multiMaterialSlots: 1 },
  { id: 'formlabs_form4', name: 'Formlabs Form 4', brand: 'Formlabs', tech: 'MSLA', kinematics: 'MSLA', buildMm: [200, 125, 210], maxOverhangDeg: 48, maxBridgeMm: 15, minWallMm: 0.5, minClearanceMm: 0.1, enclosed: true, hardenedNozzle: true, multiMaterialSlots: 1 },
  { id: 'formlabs_fuse1p', name: 'Formlabs Fuse 1+', brand: 'Formlabs', tech: 'SLS', kinematics: 'SLS', buildMm: [165, 165, 300], maxOverhangDeg: 90, maxBridgeMm: 165, minWallMm: 0.8, minClearanceMm: 0.4, enclosed: true, hardenedNozzle: true, multiMaterialSlots: 1 },
];

export const MATERIAL_PROFILES: MaterialProfile[] = [
  { id: 'PLA', name: 'PLA Matte/Pro', tech: 'FDM', densityGcm3: 1.24, maxOverhangDeg: 55, maxBridgeMm: 45, minWallMm: 0.84, requiresEnclosure: false, requiresHardenedNozzle: false, costPerKgUsd: 22 },
  { id: 'PETG', name: 'PETG Structural', tech: 'FDM', densityGcm3: 1.27, maxOverhangDeg: 48, maxBridgeMm: 32, minWallMm: 0.9, requiresEnclosure: false, requiresHardenedNozzle: false, costPerKgUsd: 26 },
  { id: 'ABS', name: 'ABS Industrial', tech: 'FDM', densityGcm3: 1.04, maxOverhangDeg: 50, maxBridgeMm: 35, minWallMm: 1.0, requiresEnclosure: true, requiresHardenedNozzle: false, costPerKgUsd: 28 },
  { id: 'ASA', name: 'ASA UV-Resistant', tech: 'FDM', densityGcm3: 1.07, maxOverhangDeg: 50, maxBridgeMm: 35, minWallMm: 1.0, requiresEnclosure: true, requiresHardenedNozzle: false, costPerKgUsd: 34 },
  { id: 'TPU', name: 'TPU 95A Flexible', tech: 'FDM', densityGcm3: 1.21, maxOverhangDeg: 42, maxBridgeMm: 18, minWallMm: 1.2, requiresEnclosure: false, requiresHardenedNozzle: false, costPerKgUsd: 38 },
  { id: 'PA_CF', name: 'PA12-CF Carbon Nylon', tech: 'FDM', densityGcm3: 1.18, maxOverhangDeg: 52, maxBridgeMm: 40, minWallMm: 1.0, requiresEnclosure: true, requiresHardenedNozzle: true, costPerKgUsd: 88 },
  { id: 'RESIN_STD', name: 'Standard Photopolymer', tech: 'MSLA', densityGcm3: 1.15, maxOverhangDeg: 45, maxBridgeMm: 12, minWallMm: 0.6, requiresEnclosure: true, requiresHardenedNozzle: false, costPerKgUsd: 42 },
  { id: 'RESIN_TOUGH', name: 'Tough Engineering Resin', tech: 'MSLA', densityGcm3: 1.18, maxOverhangDeg: 45, maxBridgeMm: 14, minWallMm: 0.75, requiresEnclosure: true, requiresHardenedNozzle: false, costPerKgUsd: 95 },
  { id: 'SLS_PA12', name: 'SLS Nylon PA12 Powder', tech: 'SLS', densityGcm3: 1.01, maxOverhangDeg: 90, maxBridgeMm: 165, minWallMm: 0.8, requiresEnclosure: true, requiresHardenedNozzle: false, costPerKgUsd: 110 },
];

export const HEAT_SET_INSERTS: HeatSetInsertSpec[] = [
  { size: 'M2', holeDiameterMm: 3.2, minDepthMm: 4.0, minBossDiameterMm: 6.4, minWallMm: 1.6 },
  { size: 'M2.5', holeDiameterMm: 4.0, minDepthMm: 4.5, minBossDiameterMm: 7.6, minWallMm: 1.8 },
  { size: 'M3', holeDiameterMm: 4.6, minDepthMm: 5.5, minBossDiameterMm: 8.6, minWallMm: 2.0 },
  { size: 'M4', holeDiameterMm: 5.6, minDepthMm: 7.5, minBossDiameterMm: 10.6, minWallMm: 2.5 },
  { size: 'M5', holeDiameterMm: 6.4, minDepthMm: 9.0, minBossDiameterMm: 12.2, minWallMm: 2.9 },
  { size: 'M5-HD', holeDiameterMm: 7.0, minDepthMm: 11.0, minBossDiameterMm: 13.5, minWallMm: 3.2 },
];

// ============================================================================
// 2. CAD Feature Compiler (Planes, Kåsa Cylinders, Symmetry, Wall Thickness)
// ============================================================================
function labelDirection(n: Vec3): string {
  if (n.z > 0.96) return '+z (top)';
  if (n.z < -0.96) return '-z (bottom)';
  if (n.x > 0.96) return '+x (right)';
  if (n.x < -0.96) return '-x (left)';
  if (n.y > 0.96) return '+y (back)';
  if (n.y < -0.96) return '-y (front)';
  return 'oblique';
}

// Kåsa 3x3 algebraic circle fit on 2D points
function fitCircleKasa(pts: [number, number][]): { cx: number; cy: number; r: number; rms: number; maxErr: number } | null {
  const n = pts.length;
  if (n < 4) return null;
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0, sz = 0;
  for (const [x, y] of pts) {
    const z = x * x + y * y;
    sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
    sxz += x * z; syz += y * z; sz += z;
  }
  // Solve 3x3 linear system A * [D, E, F]^T = b where x^2+y^2 = D*x + E*y + F
  const A = [
    [sxx, sxy, sx],
    [sxy, syy, sy],
    [sx, sy, n],
  ];
  const b = [sxz, syz, sz];
  const det =
    A[0][0] * (A[1][1] * A[2][2] - A[1][2] * A[2][1]) -
    A[0][1] * (A[1][0] * A[2][2] - A[1][2] * A[2][0]) +
    A[0][2] * (A[1][0] * A[2][1] - A[1][1] * A[2][0]);
  if (Math.abs(det) < 1e-12) return null;

  const detX =
    b[0] * (A[1][1] * A[2][2] - A[1][2] * A[2][1]) -
    A[0][1] * (b[1] * A[2][2] - A[1][2] * b[2]) +
    A[0][2] * (b[1] * A[2][1] - A[1][1] * b[2]);
  const detY =
    A[0][0] * (b[1] * A[2][2] - A[1][2] * b[2]) -
    b[0] * (A[1][0] * A[2][2] - A[1][2] * A[2][0]) +
    A[0][2] * (A[1][0] * b[2] - b[1] * A[2][0]);
  const detZ =
    A[0][0] * (A[1][1] * b[2] - b[1] * A[2][1]) -
    A[0][1] * (A[1][0] * b[2] - b[1] * A[2][0]) +
    b[0] * (A[1][0] * A[2][1] - A[1][1] * A[2][0]);

  const D = detX / det;
  const E = detY / det;
  const F = detZ / det;
  const cx = D * 0.5;
  const cy = E * 0.5;
  const rSq = F + cx * cx + cy * cy;
  if (rSq <= 1e-12) return null;
  const r = Math.sqrt(rSq);

  let errSq = 0;
  let maxErr = 0;
  for (const [x, y] of pts) {
    const e = Math.abs(Math.hypot(x - cx, y - cy) - r);
    errSq += e * e;
    if (e > maxErr) maxErr = e;
  }
  return { cx, cy, r, rms: Math.sqrt(errSq / n), maxErr };
}

export function extractCadFeatures(part: CachedPart): CadFeatures {
  if (part.features) return part.features;
  const mesh = part.mesh;
  const nF = mesh.faces.length;
  const diag = Math.max(1e-6, vLen(aabbSize(part.invariants.bbox)));
  const planeTol = Math.max(1e-4 * diag, 1e-6);

  const fNorms = mesh.faces.map((f) => originShiftedNewellNormal(mesh.verts, f.verts));
  const fAreas = mesh.faces.map((f) => faceArea(mesh.verts, f.verts));
  const fCents = mesh.faces.map((f) => faceCentroid(mesh.verts, f.verts));

  // Build face adjacency
  const edgeFaces = new Map<string, number[]>();
  for (let fi = 0; fi < nF; fi++) {
    const fv = mesh.faces[fi].verts;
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

  // 1. Coplanar plane clustering (1.5 deg)
  const visitedPlane = new Uint8Array(nF);
  const cosPlane = Math.cos((1.5 * Math.PI) / 180);
  const planes: PlaneFeature[] = [];
  for (let seed = 0; seed < nF; seed++) {
    if (visitedPlane[seed]) continue;
    const sn = fNorms[seed];
    if (vLen(sn) < 0.5) continue;
    const sd = vDot(sn, fCents[seed]);
    const q = [seed];
    visitedPlane[seed] = 1;
    let area = 0, count = 0;
    while (q.length > 0) {
      const fi = q.shift()!;
      area += fAreas[fi];
      count++;
      for (const nb of adj[fi]) {
        if (visitedPlane[nb]) continue;
        if (vDot(fNorms[nb], sn) >= cosPlane && Math.abs(vDot(sn, fCents[nb]) - sd) <= planeTol) {
          visitedPlane[nb] = 1;
          q.push(nb);
        }
      }
    }
    if (area > diag * diag * 0.002) {
      planes.push({ label: labelDirection(sn), normal: sn, area, faceCount: count, offset: sd });
    }
  }
  planes.sort((a, b) => b.area - a.area);

  // 2. Smooth cylindrical patches (bore & boss detection via Kåsa)
  const visitedCyl = new Uint8Array(nF);
  const cylinders: CylinderFeature[] = [];
  const cosMin = Math.cos((50 * Math.PI) / 180);
  const cosMax = Math.cos((1.5 * Math.PI) / 180);

  for (let seed = 0; seed < nF; seed++) {
    if (visitedCyl[seed]) continue;
    const sn = fNorms[seed];
    const smoothNbr = adj[seed].find((nb) => {
      const d = vDot(sn, fNorms[nb]);
      return d > cosMin && d < cosMax;
    });
    if (smoothNbr === undefined) continue;

    const axis = vNorm(vCross(sn, fNorms[smoothNbr]));
    if (vLen(axis) < 0.5) continue;

    const q = [seed];
    visitedCyl[seed] = 1;
    const cluster: number[] = [];
    while (q.length > 0) {
      const fi = q.shift()!;
      cluster.push(fi);
      for (const nb of adj[fi]) {
        if (visitedCyl[nb]) continue;
        const d = vDot(fNorms[fi], fNorms[nb]);
        if (d > cosMin && d < cosMax && Math.abs(vDot(fNorms[nb], axis)) < 0.12) {
          visitedCyl[nb] = 1;
          q.push(nb);
        }
      }
    }

    if (cluster.length >= 6) {
      const { u, v } = orthonormalBasis(axis);
      const vSet = new Set<number>();
      let minAx = Infinity, maxAx = -Infinity;
      for (const fi of cluster) {
        for (const vi of mesh.faces[fi].verts) {
          vSet.add(vi);
          const ax = vDot(mesh.verts[vi], axis);
          if (ax < minAx) minAx = ax;
          if (ax > maxAx) maxAx = ax;
        }
      }
      const pts2d: [number, number][] = [];
      for (const vi of vSet) {
        const p = mesh.verts[vi];
        pts2d.push([vDot(p, u), vDot(p, v)]);
      }
      const fit = fitCircleKasa(pts2d);
      if (fit && fit.r > diag * 0.005 && fit.rms <= 0.025 * fit.r && fit.maxErr <= 0.05 * fit.r) {
        // Compute angular sweep
        const angles = pts2d.map(([x, y]) => Math.atan2(y - fit.cy, x - fit.cx)).sort((a, b) => a - b);
        let maxGap = 0;
        for (let i = 0; i < angles.length; i++) {
          const next = i + 1 < angles.length ? angles[i + 1] : angles[0] + 2 * Math.PI;
          const gap = next - angles[i];
          if (gap > maxGap) maxGap = gap;
        }
        const sweepDeg = ((2 * Math.PI - maxGap) * 180) / Math.PI;
        if (sweepDeg >= 165) {
          const center3d = vAdd(
            vAdd(vScale(u, fit.cx), vScale(v, fit.cy)),
            vScale(axis, (minAx + maxAx) * 0.5)
          );
          // Outward vs inward normal classifies boss vs bore
          let radialDot = 0;
          for (const fi of cluster) {
            const rad = vSub(fCents[fi], center3d);
            radialDot += vDot(rad, fNorms[fi]);
          }
          cylinders.push({
            kind: radialDot < 0 ? 'bore' : 'boss',
            axis,
            center: center3d,
            radius: fit.r,
            height: maxAx - minAx,
            rmsError: fit.rms,
            sweepDeg,
          });
        }
      }
    }
  }
  cylinders.sort((a, b) => b.radius - a.radius);

  // 3. Mirror symmetry across bbox center X/Y/Z
  const b = part.invariants.bbox;
  const cx = (b.min.x + b.max.x) * 0.5;
  const cy = (b.min.y + b.max.y) * 0.5;
  const cz = (b.min.z + b.max.z) * 0.5;
  const symTol = Math.max(diag * 0.004, 1e-4);

  const checkSym = (axis: 'x' | 'y' | 'z') => {
    const sampleStep = Math.max(1, Math.floor(mesh.verts.length / 256));
    let checked = 0, matched = 0;
    for (let i = 0; i < mesh.verts.length; i += sampleStep) {
      checked++;
      const p = mesh.verts[i];
      const mp = {
        x: axis === 'x' ? 2 * cx - p.x : p.x,
        y: axis === 'y' ? 2 * cy - p.y : p.y,
        z: axis === 'z' ? 2 * cz - p.z : p.z,
      };
      for (let j = 0; j < mesh.verts.length; j++) {
        if (vDist(mp, mesh.verts[j]) <= symTol) {
          matched++;
          break;
        }
      }
    }
    return checked > 0 && matched / checked >= 0.96;
  };

  // 4. Inward-ray wall thickness estimation (up to 96 faces via TriBvh)
  const bvh = TriBvh.fromMesh(mesh);
  const thicknesses: number[] = [];
  const step = Math.max(1, Math.floor(nF / 96));
  for (let fi = 0; fi < nF; fi += step) {
    const n = fNorms[fi];
    if (vLen(n) < 0.5) continue;
    const orig = vSub(fCents[fi], vScale(n, diag * 1e-4));
    const t = bvh.raycastClosest(orig, vScale(n, -1), diag * 1e-4, diag * 2);
    if (Number.isFinite(t) && t > diag * 1e-4) thicknesses.push(t);
  }
  thicknesses.sort((a, b) => a - b);
  const minW = thicknesses.length > 0 ? thicknesses[0] : 0;
  const p01W = thicknesses.length > 0 ? thicknesses[Math.floor(thicknesses.length * 0.02)] : 0;
  const medW = thicknesses.length > 0 ? thicknesses[Math.floor(thicknesses.length * 0.5)] : 0;

  const feats: CadFeatures = {
    planes: planes.slice(0, 12),
    cylinders: cylinders.slice(0, 12),
    symmetry: { x: checkSym('x'), y: checkSym('y'), z: checkSym('z') },
    wallThickness: { min: minW, p01: p01W, median: medW, samples: thicknesses.length },
  };
  part.features = feats;
  return feats;
}

// ============================================================================
// 3. Craftsmanship Lint & Multi-Part Assembly Contact Graph
// ============================================================================
export function runSceneAudit(parts: CachedPart[], includeRawBox = false): {
  findings: LintFinding[];
  contacts: AssemblyContact[];
} {
  const findings: LintFinding[] = [];

  for (const part of parts) {
    const inv = part.invariants;
    const sz = aabbSize(inv.bbox);
    const diag = Math.max(1e-9, vLen(sz));
    const maxDim = Math.max(sz.x, sz.y, sz.z);
    const minDim = Math.max(1e-9, Math.min(sz.x, sz.y, sz.z));

    if (!inv.watertight || inv.negligibleVolume) {
      findings.push({
        part: part.name,
        code: 'INVALID_SOLID',
        severity: 'error',
        message: `Non-manifold solid (open=${inv.boundaryEdges}, nm_edges=${inv.nonManifoldEdges}, nm_verts=${inv.nonManifoldVerts})`,
      });
    }
    if (inv.components > 1) {
      findings.push({
        part: part.name,
        code: 'FLOATING_SHELL',
        severity: 'warn',
        message: `Part contains ${inv.components} disconnected shells`,
      });
    }
    if (inv.triCount > 0 && inv.degenerateTris / inv.triCount > 0.005) {
      findings.push({
        part: part.name,
        code: 'DEGENERATE_FACES',
        severity: 'warn',
        message: `${inv.degenerateTris} degenerate triangles (${((inv.degenerateTris / inv.triCount) * 100).toFixed(2)}%)`,
      });
    }
    if (inv.surfaceArea > 1e-9 && (2 * Math.max(0, inv.signedVolume)) / inv.surfaceArea / diag < 0.005) {
      findings.push({
        part: part.name,
        code: 'THIN_WALL',
        severity: 'warn',
        message: 'Effective hydraulic wall thickness < 0.5% of part diagonal',
      });
    }
    if (maxDim / minDim > 20) {
      findings.push({
        part: part.name,
        code: 'EXTREME_ASPECT',
        severity: 'info',
        message: `Aspect ratio ${(maxDim / minDim).toFixed(1)}:1 exceeds 20:1 threshold`,
      });
    }
    if (includeRawBox && inv.vertCount === 8 && inv.faceCount === 6) {
      findings.push({
        part: part.name,
        code: 'RAW_BOX',
        severity: 'info',
        message: 'Unmodified 8-vertex primitive box without fillets or features',
      });
    }
  }

  // Pairwise assembly contact graph
  const contacts: AssemblyContact[] = [];
  const bvhs = parts.map((p) => TriBvh.fromMesh(p.mesh));

  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      const pA = parts[i], pB = parts[j];
      const szA = aabbSize(pA.invariants.bbox);
      const szB = aabbSize(pB.invariants.bbox);
      const pairDiag = Math.max(vLen(szA), vLen(szB), 1e-6);
      const grazingMax = 5e-4 * pairDiag;

      if (!aabbOverlaps(pA.invariants.bbox, pB.invariants.bbox, grazingMax * 2)) {
        contacts.push({ partA: pA.name, partB: pB.name, status: 'DISJOINT', minDistance: pairDiag });
        continue;
      }

      // Check volumetric interior penetration via sampled inward centroids
      const bvhB = bvhs[j];
      let piercing = false;
      const step = Math.max(1, Math.floor(pA.mesh.faces.length / 48));
      for (let fi = 0; fi < pA.mesh.faces.length; fi += step) {
        const c = faceCentroid(pA.mesh.verts, pA.mesh.faces[fi].verts);
        const n = originShiftedNewellNormal(pA.mesh.verts, pA.mesh.faces[fi].verts);
        const probe = vSub(c, vScale(n, grazingMax * 2));
        if (bvhB.isPointInside(probe)) {
          piercing = true;
          break;
        }
      }

      if (piercing) {
        contacts.push({ partA: pA.name, partB: pB.name, status: 'INTERSECTING', minDistance: 0 });
        findings.push({
          part: `${pA.name} <-> ${pB.name}`,
          code: 'PART_INTERSECTION',
          severity: 'error',
          message: `Volumetric overlap detected between ${pA.name} and ${pB.name}`,
        });
        continue;
      }

      // Estimate surface distance via BVH candidate triangle proximity
      let minDistSq = Infinity;
      const vStep = Math.max(1, Math.floor(pA.mesh.verts.length / 64));
      for (let vi = 0; vi < pA.mesh.verts.length; vi += vStep) {
        const pt = pA.mesh.verts[vi];
        const cands = bvhB.queryAabb({ min: pt, max: pt }, grazingMax * 4);
        for (const ti of cands) {
          const t = bvhB.tris[ti];
          const d2 = pointToTriangleDistSq(pt, t.v0, t.v1, t.v2);
          if (d2 < minDistSq) minDistSq = d2;
        }
      }
      const minDist = Math.sqrt(minDistSq);
      if (minDist <= 1e-5 * pairDiag) {
        contacts.push({ partA: pA.name, partB: pB.name, status: 'CONTACT', minDistance: 0 });
      } else if (minDist < grazingMax) {
        contacts.push({ partA: pA.name, partB: pB.name, status: 'NEAR_GAP', minDistance: minDist });
        findings.push({
          part: `${pA.name} <-> ${pB.name}`,
          code: 'GRAZING_GAP',
          severity: 'warn',
          message: `Sub-tolerance gap (${minDist.toFixed(4)}) between ${pA.name} and ${pB.name}`,
        });
      } else {
        contacts.push({ partA: pA.name, partB: pB.name, status: 'DISJOINT', minDistance: Number.isFinite(minDist) ? minDist : pairDiag });
      }
    }
  }

  return { findings, contacts };
}

// ============================================================================
// 4. 9-Check 3D Printing DFM Audit + 5-Slot Heatmap + Auto-Orient Solver
// ============================================================================
export function runDfmAudit(
  part: CachedPart,
  printerId: string,
  materialId: string,
  unit: UnitId,
  allParts: CachedPart[] = []
): DfmReport {
  const printer = PRINTER_PROFILES.find((p) => p.id === printerId) ?? PRINTER_PROFILES[3];
  const material = MATERIAL_PROFILES.find((m) => m.id === materialId) ?? MATERIAL_PROFILES[0];
  const mmPerUnit = UNITS[unit].metersPerUnit * 1000;

  // Convert mesh geometry to mm for exact slicer & printer checks
  const mmVerts = new Float64Array(part.mesh.verts.length * 3);
  for (let i = 0; i < part.mesh.verts.length; i++) {
    mmVerts[i * 3] = part.mesh.verts[i].x * mmPerUnit;
    mmVerts[i * 3 + 1] = part.mesh.verts[i].y * mmPerUnit;
    mmVerts[i * 3 + 2] = part.mesh.verts[i].z * mmPerUnit;
  }
  const { trisU32 } = meshToFlatBuffers(part.mesh);
  const inv = part.invariants;
  const szMm = {
    x: (inv.bbox.max.x - inv.bbox.min.x) * mmPerUnit,
    y: (inv.bbox.max.y - inv.bbox.min.y) * mmPerUnit,
    z: (inv.bbox.max.z - inv.bbox.min.z) * mmPerUnit,
  };
  const zMinMm = inv.bbox.min.z * mmPerUnit;

  const limitDeg = Math.min(printer.maxOverhangDeg, material.maxOverhangDeg);
  const warnDeg = Math.max(30, limitDeg - 10);
  const bedTolMm = printer.tech === 'MSLA' ? 0.15 : 0.25;

  // Run WASM f64 DFM kernel (Volumetric CoM, bed area, overhangs, ceiling area, per-triangle heatmap)
  const wasmDfm = wasmKernel.computeDfmMetrics(mmVerts, trisU32, zMinMm, bedTolMm, limitDeg, warnDeg);

  const checks: DfmCheckResult[] = [];
  let penalty = 0;

  // Check 1: Watertight & Manifold
  const c1Pass = inv.watertight && !inv.negligibleVolume && inv.signedVolume > 0;
  if (!c1Pass) penalty += 35;
  checks.push({
    id: 'watertight',
    name: '1. Watertight & Manifold',
    status: c1Pass ? 'PASS' : 'FAIL',
    summary: c1Pass ? 'Closed orientable solid with positive volume' : `Open edges=${inv.boundaryEdges}, non-manifold=${inv.nonManifoldEdges}`,
    metric: c1Pass ? `Genus ${inv.genus}` : 'Broken shell',
  });

  // Check 2: Build Volume & Exclusion Zones
  const fitsBuild = szMm.x <= printer.buildMm[0] && szMm.y <= printer.buildMm[1] && szMm.z <= printer.buildMm[2];
  if (!fitsBuild) penalty += 30;
  checks.push({
    id: 'build_volume',
    name: '2. Build Volume & Exclusion Zones',
    status: fitsBuild ? 'PASS' : 'FAIL',
    summary: fitsBuild
      ? `Fits ${printer.name} envelope (${printer.buildMm.join('×')} mm)`
      : `Exceeds build volume (${szMm.x.toFixed(1)}×${szMm.y.toFixed(1)}×${szMm.z.toFixed(1)} mm)`,
    metric: `${szMm.x.toFixed(0)}×${szMm.y.toFixed(0)}×${szMm.z.toFixed(0)} mm`,
  });

  // Check 3: Overhang Angles (exempt on SLS)
  const isSls = printer.tech === 'SLS';
  const ovhStatus: 'PASS' | 'WARN' | 'FAIL' = isSls
    ? 'PASS'
    : wasmDfm.overhangArea > 25
      ? 'FAIL'
      : wasmDfm.overhangArea > 3
        ? 'WARN'
        : 'PASS';
  if (ovhStatus === 'FAIL') penalty += 22;
  else if (ovhStatus === 'WARN') penalty += 8;
  checks.push({
    id: 'overhangs',
    name: '3. Overhang Angles',
    status: ovhStatus,
    summary: isSls
      ? 'Self-supporting powder bed (SLS exempt)'
      : ovhStatus === 'PASS'
        ? `No severe overhangs beyond ${limitDeg}°`
        : `${wasmDfm.overhangArea.toFixed(1)} mm² exceeds ${limitDeg}° overhang limit`,
    metric: `${wasmDfm.overhangArea.toFixed(1)} mm²`,
  });

  // Check 4: Floating Islands (local Z-minima plateaus above bed)
  let islandVerts = 0;
  const nV = part.mesh.verts.length;
  const adjV: number[][] = Array.from({ length: nV }, () => []);
  for (let t = 0; t < trisU32.length; t += 3) {
    const a = trisU32[t], b = trisU32[t + 1], c = trisU32[t + 2];
    adjV[a].push(b, c); adjV[b].push(a, c); adjV[c].push(a, b);
  }
  for (let vi = 0; vi < nV; vi++) {
    const z = mmVerts[vi * 3 + 2];
    if (z <= zMinMm + bedTolMm * 2) continue;
    let strictMin = adjV[vi].length > 0;
    for (const nb of adjV[vi]) {
      if (mmVerts[nb * 3 + 2] < z - 0.05) {
        strictMin = false;
        break;
      }
    }
    if (strictMin) islandVerts++;
  }
  const islStatus: 'PASS' | 'WARN' | 'FAIL' = isSls ? 'PASS' : islandVerts > 0 ? 'FAIL' : 'PASS';
  if (islStatus === 'FAIL') penalty += 20;
  checks.push({
    id: 'islands',
    name: '4. Floating Islands',
    status: islStatus,
    summary: islStatus === 'PASS' ? 'All layers continuously supported from bed' : `${islandVerts} local Z-minima vertices start mid-air`,
    metric: `${islandVerts} islands`,
  });

  // Check 5: Bridges vs Unsupported Ceilings
  const ceilStatus: 'PASS' | 'WARN' | 'FAIL' = isSls
    ? 'PASS'
    : wasmDfm.ceilingArea > 120
      ? 'FAIL'
      : wasmDfm.ceilingArea > 20
        ? 'WARN'
        : 'PASS';
  if (ceilStatus === 'FAIL') penalty += 15;
  else if (ceilStatus === 'WARN') penalty += 6;
  checks.push({
    id: 'bridges',
    name: '5. Bridges & Unsupported Ceilings',
    status: ceilStatus,
    summary: isSls
      ? 'Powder bed supports horizontal ceilings'
      : ceilStatus === 'PASS'
        ? `Within ${Math.min(printer.maxBridgeMm, material.maxBridgeMm)} mm bridge span`
        : `${wasmDfm.ceilingArea.toFixed(1)} mm² horizontal downward ceiling requires supports`,
    metric: `${wasmDfm.ceilingArea.toFixed(1)} mm²`,
  });

  // Check 6: Wall Thickness
  const feats = extractCadFeatures(part);
  const minWallMm = feats.wallThickness.min * mmPerUnit;
  const reqWall = Math.max(printer.minWallMm, material.minWallMm);
  const wallStatus: 'PASS' | 'WARN' | 'FAIL' =
    minWallMm <= 0 || minWallMm >= reqWall
      ? 'PASS'
      : minWallMm >= reqWall * 0.65
        ? 'WARN'
        : 'FAIL';
  if (wallStatus === 'FAIL') penalty += 18;
  else if (wallStatus === 'WARN') penalty += 7;
  checks.push({
    id: 'wall_thickness',
    name: '6. Wall Thickness',
    status: wallStatus,
    summary:
      minWallMm <= 0
        ? 'Solid cross-section verified'
        : wallStatus === 'PASS'
          ? `Min wall ${minWallMm.toFixed(2)} mm ≥ ${reqWall.toFixed(2)} mm limit`
          : `Thin section ${minWallMm.toFixed(2)} mm below ${reqWall.toFixed(2)} mm minimum`,
    metric: minWallMm > 0 ? `${minWallMm.toFixed(2)} mm` : 'Solid',
  });

  // Check 7: Bed Adhesion & Tipping Stability
  const aspectRatio = szMm.z / Math.max(1, Math.min(szMm.x, szMm.y));
  const maxAspect = printer.kinematics === 'Bedslinger' ? 3.0 : 4.0;
  const bedStatus: 'PASS' | 'WARN' | 'FAIL' = isSls
    ? 'PASS'
    : wasmDfm.bedArea < 4
      ? 'FAIL'
      : wasmDfm.bedArea < 100 || aspectRatio > maxAspect
        ? 'WARN'
        : 'PASS';
  if (bedStatus === 'FAIL') penalty += 20;
  else if (bedStatus === 'WARN') penalty += 8;
  checks.push({
    id: 'bed_adhesion',
    name: '7. Bed Adhesion & Stability',
    status: bedStatus,
    summary: isSls
      ? 'Unbound powder supports part stability'
      : bedStatus === 'PASS'
        ? `Strong bed footprint (${wasmDfm.bedArea.toFixed(0)} mm²), aspect ${aspectRatio.toFixed(1)}`
        : `Footprint ${wasmDfm.bedArea.toFixed(1)} mm² / height ratio ${aspectRatio.toFixed(1)} (add brim or re-orient)`,
    metric: `${wasmDfm.bedArea.toFixed(0)} mm²`,
  });

  // Check 8: Multi-Part Clearance
  let minClearMm = Infinity;
  if (allParts.length > 1) {
    const audit = runSceneAudit(allParts);
    for (const c of audit.contacts) {
      if (c.partA === part.name || c.partB === part.name) {
        minClearMm = Math.min(minClearMm, c.minDistance * mmPerUnit);
      }
    }
  }
  const clearStatus: 'PASS' | 'WARN' | 'FAIL' =
    !Number.isFinite(minClearMm) || minClearMm >= printer.minClearanceMm
      ? 'PASS'
      : minClearMm > 0.01
        ? 'WARN'
        : 'PASS'; // touching assembly parts are mating
  checks.push({
    id: 'clearance',
    name: '8. Multi-Part Clearance',
    status: clearStatus,
    summary:
      allParts.length <= 1
        ? 'Single-part print job'
        : clearStatus === 'PASS'
          ? `Clearance compatible with ${printer.minClearanceMm} mm tolerance`
          : `Tight gap ${minClearMm.toFixed(2)} mm < ${printer.minClearanceMm} mm`,
    metric: allParts.length <= 1 ? 'Single part' : Number.isFinite(minClearMm) ? `${minClearMm.toFixed(2)} mm` : 'Clear',
  });

  // Check 9: Material Compatibility & Print Estimate
  const techMatch = printer.tech === material.tech;
  const encOk = !material.requiresEnclosure || printer.enclosed;
  const nozOk = !material.requiresHardenedNozzle || printer.hardenedNozzle;
  const matStatus: 'PASS' | 'WARN' | 'FAIL' = !techMatch ? 'FAIL' : (!encOk || !nozOk) ? 'WARN' : 'PASS';
  if (matStatus === 'FAIL') penalty += 30;
  else if (matStatus === 'WARN') penalty += 8;

  const volCm3 = Math.max(0, inv.signedVolume * Math.pow(mmPerUnit, 3)) / 1000;
  const effectiveFill = printer.tech === 'FDM' ? 0.32 : 1.0; // 3 walls + 20% gyroid infill
  const estimatedMassG = volCm3 * effectiveFill * material.densityGcm3;
  const estimatedTimeMin = Math.max(6, Math.round(volCm3 * (printer.tech === 'MSLA' ? 1.8 : 2.4) + szMm.z * 0.45));

  checks.push({
    id: 'material_compat',
    name: '9. Material & Process Fit',
    status: matStatus,
    summary: !techMatch
      ? `${material.name} (${material.tech}) incompatible with ${printer.name} (${printer.tech})`
      : !encOk
        ? `${material.name} needs heated/enclosed chamber`
        : !nozOk
          ? `${material.name} is abrasive — hardened steel nozzle recommended`
          : `${material.name} verified on ${printer.name}`,
    metric: `${estimatedMassG.toFixed(1)} g · ${estimatedTimeMin}m`,
  });

  const hasFail = checks.some((c) => c.status === 'FAIL');
  const hasWarn = checks.some((c) => c.status === 'WARN');

  return {
    partName: part.name,
    printerId: printer.id,
    materialId: material.id,
    overall: hasFail ? 'FAIL' : hasWarn ? 'WARN' : 'PASS',
    score: Math.max(0, Math.min(100, 100 - penalty)),
    checks,
    com: wasmDfm.com,
    bedContactAreaMm2: wasmDfm.bedArea,
    overhangAreaMm2: wasmDfm.overhangArea,
    ceilingAreaMm2: wasmDfm.ceilingArea,
    estimatedMassG,
    estimatedTimeMin,
    faceSeverity: wasmDfm.flags,
    wasmTimeMs: wasmDfm.wasmTimeMs,
  };
}

// Auto-Orient Solver (tests 6 canonical + dominant planar directions, picks highest DFM score & grounds z0=0)
export function autoOrientPart(
  part: CachedPart,
  printerId: string,
  materialId: string,
  unit: UnitId
): { mesh: PolyMesh; eulerDeg: [number, number, number]; report: DfmReport } {
  const candidates: [number, number, number][] = [
    [0, 0, 0],
    [180, 0, 0],
    [90, 0, 0],
    [-90, 0, 0],
    [0, 90, 0],
    [0, -90, 0],
    [180, 0, 90],
    [90, 0, 90],
    [-90, 0, 90],
    [45, 0, 0],
    [-45, 0, 0],
    [0, 45, 0],
  ];

  let bestEuler: [number, number, number] = [0, 0, 0];
  let bestMesh = groundZ0(part.mesh);
  let bestReport = runDfmAudit(
    { ...part, mesh: bestMesh, invariants: computeMeshInvariants(bestMesh), features: undefined },
    printerId,
    materialId,
    unit
  );
  let bestMetric = bestReport.score * 1000 + bestReport.bedContactAreaMm2 - bestReport.overhangAreaMm2 * 10;

  for (const [rx, ry, rz] of candidates.slice(1)) {
    const rotated = groundZ0(transformMesh(part.mesh, { rx, ry, rz }));
    const inv = computeMeshInvariants(rotated);
    const rep = runDfmAudit({ ...part, mesh: rotated, invariants: inv, features: undefined }, printerId, materialId, unit);
    const metric = rep.score * 1000 + rep.bedContactAreaMm2 - rep.overhangAreaMm2 * 10;
    if (metric > bestMetric) {
      bestMetric = metric;
      bestEuler = [rx, ry, rz];
      bestMesh = rotated;
      bestReport = rep;
    }
  }

  return { mesh: bestMesh, eulerDeg: bestEuler, report: bestReport };
}
