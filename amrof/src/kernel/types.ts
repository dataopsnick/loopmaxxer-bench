// AMROF / PolyForge3D Clean-Room Core Data Model Ontology

export type UnitId = 'um' | 'mm' | 'cm' | 'm' | 'in' | 'ft';

export interface UnitSpec {
  id: UnitId;
  label: string;
  symbol: string;
  metersPerUnit: number;
  threemfUnit: string;
  stepSiPrefix?: string;
  stepConversionMm?: number;
}

export const UNITS: Record<UnitId, UnitSpec> = {
  um: { id: 'um', label: 'Micrometer', symbol: 'um', metersPerUnit: 1e-6, threemfUnit: 'micron', stepSiPrefix: '.MICRO.' },
  mm: { id: 'mm', label: 'Millimeter', symbol: 'mm', metersPerUnit: 1e-3, threemfUnit: 'millimeter', stepSiPrefix: '.MILLI.' },
  cm: { id: 'cm', label: 'Centimeter', symbol: 'cm', metersPerUnit: 1e-2, threemfUnit: 'centimeter', stepSiPrefix: '.CENTI.' },
  m: { id: 'm', label: 'Meter', symbol: 'm', metersPerUnit: 1.0, threemfUnit: 'meter', stepSiPrefix: '$' },
  in: { id: 'in', label: 'Inch', symbol: 'in', metersPerUnit: 0.0254, threemfUnit: 'inch', stepConversionMm: 25.4 },
  ft: { id: 'ft', label: 'Foot', symbol: 'ft', metersPerUnit: 0.3048, threemfUnit: 'foot', stepConversionMm: 304.8 },
};

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Aabb {
  min: Vec3;
  max: Vec3;
}

export interface PbrMaterial {
  name: string;
  colorSrgb: [number, number, number, number]; // RGB sRGB [0..1], A linear [0..1]
  metallic: number;
  roughness: number;
  emissiveSrgb: [number, number, number];
  emissiveStrength: number;
  transmission: number;
  ior: number;
  doubleSided: boolean;
}

export const DEFAULT_MATERIAL: PbrMaterial = {
  name: 'default',
  colorSrgb: [0.76, 0.79, 0.84, 1.0],
  metallic: 0.12,
  roughness: 0.45,
  emissiveSrgb: [0, 0, 0],
  emissiveStrength: 1.0,
  transmission: 0.0,
  ior: 1.5,
  doubleSided: false,
};

export interface Face {
  verts: number[];
  lineage: number;
  tags: string[];
  opId: number;
  matId: number;
  uvs?: [number, number][];
}

export interface PolyMesh {
  verts: Vec3[];
  faces: Face[];
  materials: PbrMaterial[];
  smoothAngleDeg: number | null; // null => flat shading
  weightedNormals: boolean;
  nextLineage: number;
}

export interface MeshInvariants {
  vertCount: number;
  faceCount: number;
  triCount: number;
  edgeCount: number;
  boundaryEdges: number;
  nonManifoldEdges: number;
  nonManifoldVerts: number;
  consistentWinding: boolean;
  topoInvalidFaces: number;
  nanVerts: number;
  degenerateTris: number;
  components: number;
  euler: number;
  genus: number;
  watertight: boolean;
  signedVolume: number;
  surfaceArea: number;
  compactness: number;
  negligibleVolume: boolean;
  bbox: Aabb;
  wasmTimeMs: number;
}

export interface PlaneFeature {
  label: string;
  normal: Vec3;
  area: number;
  faceCount: number;
  offset: number;
}

export interface CylinderFeature {
  kind: 'bore' | 'boss';
  axis: Vec3;
  center: Vec3;
  radius: number;
  height: number;
  rmsError: number;
  sweepDeg: number;
}

export interface CadFeatures {
  planes: PlaneFeature[];
  cylinders: CylinderFeature[];
  symmetry: { x: boolean; y: boolean; z: boolean };
  wallThickness: { min: number; p01: number; median: number; samples: number };
}

export interface CachedPart {
  name: string;
  mesh: PolyMesh;
  invariants: MeshInvariants;
  group: string;
  visible: boolean;
  features?: CadFeatures;
}

export interface LintFinding {
  part: string;
  code: 'INVALID_SOLID' | 'FLOATING_SHELL' | 'DEGENERATE_FACES' | 'THIN_WALL' | 'EXTREME_ASPECT' | 'RAW_BOX' | 'GRAZING_GAP' | 'PART_INTERSECTION';
  severity: 'error' | 'warn' | 'info';
  message: string;
}

export interface AssemblyContact {
  partA: string;
  partB: string;
  status: 'DISJOINT' | 'NEAR_GAP' | 'CONTACT' | 'INTERSECTING';
  minDistance: number;
}

export interface SceneSnapshot {
  tag: string;
  timestamp: number;
  parts: Map<string, CachedPart>;
  scalars: Map<string, number>;
  unit: UnitId;
  revision: number;
}

export interface PrinterProfile {
  id: string;
  name: string;
  brand: string;
  tech: 'FDM' | 'MSLA' | 'SLS';
  kinematics: 'CoreXY' | 'Bedslinger' | 'MSLA' | 'SLS';
  buildMm: [number, number, number];
  maxOverhangDeg: number;
  maxBridgeMm: number;
  minWallMm: number;
  minClearanceMm: number;
  enclosed: boolean;
  hardenedNozzle: boolean;
  multiMaterialSlots: number;
  exclusionZone?: { min: Vec3; max: Vec3; label: string };
}

export interface MaterialProfile {
  id: string;
  name: string;
  tech: 'FDM' | 'MSLA' | 'SLS';
  densityGcm3: number;
  maxOverhangDeg: number;
  maxBridgeMm: number;
  minWallMm: number;
  requiresEnclosure: boolean;
  requiresHardenedNozzle: boolean;
  costPerKgUsd: number;
}

export interface HeatSetInsertSpec {
  size: string;
  holeDiameterMm: number;
  minDepthMm: number;
  minBossDiameterMm: number;
  minWallMm: number;
}

export interface DfmCheckResult {
  id: string;
  name: string;
  status: 'PASS' | 'WARN' | 'FAIL';
  summary: string;
  metric: string;
}

export interface DfmReport {
  partName: string;
  printerId: string;
  materialId: string;
  overall: 'PASS' | 'WARN' | 'FAIL';
  score: number; // 0..100 penalty-derived
  checks: DfmCheckResult[];
  com: Vec3;
  bedContactAreaMm2: number;
  overhangAreaMm2: number;
  ceilingAreaMm2: number;
  estimatedMassG: number;
  estimatedTimeMin: number;
  faceSeverity: Uint8Array; // 0=ok, 1=warn, 2=steep, 3=ceiling, 4=thin/island
  wasmTimeMs: number;
}

export interface WasmRuntimeStats {
  loaded: boolean;
  binaryBytes: number;
  kernelVersion: number;
  memoryBytes: number;
  totalCalls: number;
  lastCallMs: number;
  cumulativeMs: number;
}
