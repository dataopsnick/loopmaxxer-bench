import type { PolyMesh, Vec3, WasmRuntimeStats } from './types';
import { meshToFlatBuffers } from './math';

interface AmrofWasmExports {
  memory: WebAssembly.Memory;
  pf_kernel_version: () => number;
  pf_reset_heap: () => void;
  pf_heap_used: () => number;
  pf_alloc: (size: number) => number;
  pf_dealloc: (ptr: number, size: number) => void;
  pf_mesh_invariants_f64: (vPtr: number, nV: number, tPtr: number, nT: number, oPtr: number) => void;
  pf_transform_verts_f64: (
    vPtr: number,
    nV: number,
    mPtr: number,
    tx: number,
    ty: number,
    tz: number,
    sx: number,
    sy: number,
    sz: number
  ) => void;
  pf_deform_twist_f64: (vPtr: number, nV: number, zMin: number, zSpan: number, totalRad: number) => void;
  pf_deform_taper_f64: (vPtr: number, nV: number, zMin: number, zSpan: number, factor: number) => void;
  pf_deform_bend_f64: (vPtr: number, nV: number, zMin: number, zSpan: number, totalRad: number) => void;
  pf_ray_parity_f64: (
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    vPtr: number,
    tPtr: number,
    nT: number
  ) => number;
  pf_taubin_step_f64: (
    vPtr: number,
    nV: number,
    tPtr: number,
    nT: number,
    accPtr: number,
    cntPtr: number,
    factor: number
  ) => void;
  pf_dfm_metrics_f64: (
    vPtr: number,
    tPtr: number,
    nT: number,
    zMin: number,
    bedTol: number,
    sinLimit: number,
    sinWarn: number,
    oPtr: number,
    flagsPtr: number
  ) => void;
}

// WeakMap cache per spec Section 10: evicts and re-instantiates automatically on RuntimeError
const instanceCache = new WeakMap<WebAssembly.Module, WebAssembly.Instance>();

class WasmKernelBridge {
  private module: WebAssembly.Module | null = null;
  private exports: AmrofWasmExports | null = null;
  private initPromise: Promise<void> | null = null;
  private stats: WasmRuntimeStats = {
    loaded: false,
    binaryBytes: 0,
    kernelVersion: 0,
    memoryBytes: 0,
    totalCalls: 0,
    lastCallMs: 0,
    cumulativeMs: 0,
  };

  async init(): Promise<WasmRuntimeStats> {
    if (this.exports) return this.getStats();
    if (this.initPromise) {
      await this.initPromise;
      return this.getStats();
    }
    this.initPromise = this.loadModule();
    await this.initPromise;
    return this.getStats();
  }

  private async loadModule(): Promise<void> {
    try {
      const resp = await fetch('/wasm/amrof_kernel.wasm');
      if (!resp.ok) throw new Error(`Failed to fetch /wasm/amrof_kernel.wasm: ${resp.status}`);
      const bytes = await resp.arrayBuffer();
      this.stats.binaryBytes = bytes.byteLength;
      this.module = await WebAssembly.compile(bytes);
      await this.instantiateFresh();
    } catch (err) {
      console.warn('AMROF WASM load warning, falling back safely:', err);
      this.stats.loaded = false;
    }
  }

  private async instantiateFresh(): Promise<void> {
    if (!this.module) return;
    const cached = instanceCache.get(this.module);
    const inst = cached ?? (await WebAssembly.instantiate(this.module));
    instanceCache.set(this.module, inst);
    this.exports = inst.exports as unknown as AmrofWasmExports;
    this.stats.loaded = true;
    this.stats.kernelVersion = this.exports.pf_kernel_version();
    this.stats.memoryBytes = this.exports.memory.buffer.byteLength;
  }

  private runWithRecovery<T>(fn: (w: AmrofWasmExports) => T): T | null {
    if (!this.exports) return null;
    const t0 = performance.now();
    try {
      const res = fn(this.exports);
      const dt = performance.now() - t0;
      this.stats.totalCalls += 1;
      this.stats.lastCallMs = dt;
      this.stats.cumulativeMs += dt;
      this.stats.memoryBytes = this.exports.memory.buffer.byteLength;
      return res;
    } catch (err) {
      if (err instanceof WebAssembly.RuntimeError && this.module) {
        // Auto-evict trapped module instance and re-instantiate
        instanceCache.delete(this.module);
        try {
          const fresh = new WebAssembly.Instance(this.module);
          instanceCache.set(this.module, fresh);
          this.exports = fresh.exports as unknown as AmrofWasmExports;
          return fn(this.exports);
        } catch {
          return null;
        }
      }
      return null;
    }
  }

  getStats(): WasmRuntimeStats {
    return { ...this.stats };
  }

  isLoaded(): boolean {
    return this.stats.loaded && this.exports !== null;
  }

  // 1. Origin-shifted signed volume, surface area, AABB, compactness, NaN/degen
  computeMeshMetrics(
    vertsF64: Float64Array,
    trisU32: Uint32Array
  ): {
    min: Vec3;
    max: Vec3;
    signedVolume: number;
    surfaceArea: number;
    compactness: number;
    nanVerts: number;
    degenerateTris: number;
    wasmTimeMs: number;
  } {
    const t0 = performance.now();
    const nV = vertsF64.length / 3;
    const nT = trisU32.length / 3;

    const wasmResult = this.runWithRecovery((w) => {
      w.pf_reset_heap();
      const vPtr = w.pf_alloc(vertsF64.byteLength);
      const tPtr = w.pf_alloc(trisU32.byteLength);
      const oPtr = w.pf_alloc(12 * 8);
      if (vPtr === 0 || tPtr === 0 || oPtr === 0) return null;

      new Float64Array(w.memory.buffer, vPtr, vertsF64.length).set(vertsF64);
      new Uint32Array(w.memory.buffer, tPtr, trisU32.length).set(trisU32);
      w.pf_mesh_invariants_f64(vPtr, nV, tPtr, nT, oPtr);

      const out = new Float64Array(w.memory.buffer, oPtr, 12);
      return {
        min: { x: out[0], y: out[1], z: out[2] },
        max: { x: out[3], y: out[4], z: out[5] },
        signedVolume: out[6],
        surfaceArea: out[7],
        compactness: out[8],
        nanVerts: Math.round(out[9]),
        degenerateTris: Math.round(out[10]),
        wasmTimeMs: performance.now() - t0,
      };
    });

    if (wasmResult) return wasmResult;

    // Deterministic f64 fallback if called before WASM stream finishes
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    let nanVerts = 0;
    for (let i = 0; i < nV; i++) {
      const x = vertsF64[i * 3], y = vertsF64[i * 3 + 1], z = vertsF64[i * 3 + 2];
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        nanVerts++;
      } else {
        if (x < minX) minX = x; if (y < minY) minY = y; if (z < minZ) minZ = z;
        if (x > maxX) maxX = x; if (y > maxY) maxY = y; if (z > maxZ) maxZ = z;
      }
    }
    if (nV === 0) {
      minX = minY = minZ = maxX = maxY = maxZ = 0;
    }
    const ox = (minX + maxX) * 0.5, oy = (minY + maxY) * 0.5, oz = (minZ + maxZ) * 0.5;
    let vol6 = 0, areaSum = 0, degen = 0;
    for (let i = 0; i < nT; i++) {
      const i0 = trisU32[i * 3] * 3, i1 = trisU32[i * 3 + 1] * 3, i2 = trisU32[i * 3 + 2] * 3;
      const x0 = vertsF64[i0], y0 = vertsF64[i0 + 1], z0 = vertsF64[i0 + 2];
      const x1 = vertsF64[i1], y1 = vertsF64[i1 + 1], z1 = vertsF64[i1 + 2];
      const x2 = vertsF64[i2], y2 = vertsF64[i2 + 1], z2 = vertsF64[i2 + 2];
      const ax = x0 - ox, ay = y0 - oy, az = z0 - oz;
      const bx = x1 - ox, by = y1 - oy, bz = z1 - oz;
      const cx = x2 - ox, cy = y2 - oy, cz = z2 - oz;
      vol6 += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
      const e1x = x1 - x0, e1y = y1 - y0, e1z = z1 - z0;
      const e2x = x2 - x0, e2y = y2 - y0, e2z = z2 - z0;
      const crx = e1y * e2z - e1z * e2y;
      const cry = e1z * e2x - e1x * e2z;
      const crz = e1x * e2y - e1y * e2x;
      const a2 = Math.sqrt(crx * crx + cry * cry + crz * crz);
      if (a2 <= 1e-18) degen++;
      areaSum += 0.5 * a2;
    }
    const signedVolume = vol6 / 6;
    const compactness = areaSum > 1e-18 ? signedVolume / (areaSum * Math.sqrt(areaSum)) : 0;
    return {
      min: { x: minX, y: minY, z: minZ },
      max: { x: maxX, y: maxY, z: maxZ },
      signedVolume,
      surfaceArea: areaSum,
      compactness,
      nanVerts,
      degenerateTris: degen,
      wasmTimeMs: performance.now() - t0,
    };
  }

  // 2. Batch Affine Transform in WASM linear memory
  transformVerts(
    mesh: PolyMesh,
    mat3: Float64Array,
    tx: number,
    ty: number,
    tz: number,
    sx: number,
    sy: number,
    sz: number
  ): void {
    const nV = mesh.verts.length;
    if (nV === 0) return;
    const flat = new Float64Array(nV * 3);
    for (let i = 0; i < nV; i++) {
      flat[i * 3] = mesh.verts[i].x;
      flat[i * 3 + 1] = mesh.verts[i].y;
      flat[i * 3 + 2] = mesh.verts[i].z;
    }

    const ok = this.runWithRecovery((w) => {
      w.pf_reset_heap();
      const vPtr = w.pf_alloc(flat.byteLength);
      const mPtr = w.pf_alloc(9 * 8);
      if (vPtr === 0 || mPtr === 0) return false;
      new Float64Array(w.memory.buffer, vPtr, flat.length).set(flat);
      new Float64Array(w.memory.buffer, mPtr, 9).set(mat3);
      w.pf_transform_verts_f64(vPtr, nV, mPtr, tx, ty, tz, sx, sy, sz);
      const out = new Float64Array(w.memory.buffer, vPtr, flat.length);
      for (let i = 0; i < nV; i++) {
        mesh.verts[i].x = out[i * 3];
        mesh.verts[i].y = out[i * 3 + 1];
        mesh.verts[i].z = out[i * 3 + 2];
      }
      return true;
    });

    if (!ok) {
      for (let i = 0; i < nV; i++) {
        const x = mesh.verts[i].x * sx;
        const y = mesh.verts[i].y * sy;
        const z = mesh.verts[i].z * sz;
        mesh.verts[i].x = mat3[0] * x + mat3[1] * y + mat3[2] * z + tx;
        mesh.verts[i].y = mat3[3] * x + mat3[4] * y + mat3[5] * z + ty;
        mesh.verts[i].z = mat3[6] * x + mat3[7] * y + mat3[8] * z + tz;
      }
    }
  }

  // 3. Nonlinear Deformers (Twist, Taper, Arc-Length Bend) in WASM linear memory
  deformVerts(mesh: PolyMesh, mode: 'twist' | 'taper' | 'bend', param: number): void {
    const nV = mesh.verts.length;
    if (nV === 0) return;
    let zMin = Infinity, zMax = -Infinity;
    const flat = new Float64Array(nV * 3);
    for (let i = 0; i < nV; i++) {
      const p = mesh.verts[i];
      flat[i * 3] = p.x;
      flat[i * 3 + 1] = p.y;
      flat[i * 3 + 2] = p.z;
      if (p.z < zMin) zMin = p.z;
      if (p.z > zMax) zMax = p.z;
    }
    const zSpan = zMax - zMin;
    if (zSpan <= 1e-12) return;

    const ok = this.runWithRecovery((w) => {
      w.pf_reset_heap();
      const vPtr = w.pf_alloc(flat.byteLength);
      if (vPtr === 0) return false;
      new Float64Array(w.memory.buffer, vPtr, flat.length).set(flat);
      if (mode === 'twist') w.pf_deform_twist_f64(vPtr, nV, zMin, zSpan, (param * Math.PI) / 180);
      else if (mode === 'taper') w.pf_deform_taper_f64(vPtr, nV, zMin, zSpan, param);
      else w.pf_deform_bend_f64(vPtr, nV, zMin, zSpan, (param * Math.PI) / 180);
      const out = new Float64Array(w.memory.buffer, vPtr, flat.length);
      for (let i = 0; i < nV; i++) {
        mesh.verts[i].x = out[i * 3];
        mesh.verts[i].y = out[i * 3 + 1];
        mesh.verts[i].z = out[i * 3 + 2];
      }
      return true;
    });

    if (!ok) {
      const rad = (param * Math.PI) / 180;
      const zMid = zMin + zSpan * 0.5;
      for (let i = 0; i < nV; i++) {
        const p = mesh.verts[i];
        const t = (p.z - zMin) / zSpan;
        if (mode === 'twist') {
          const a = (t - 0.5) * rad;
          const c = Math.cos(a), s = Math.sin(a);
          const nx = p.x * c - p.y * s;
          const ny = p.x * s + p.y * c;
          p.x = nx; p.y = ny;
        } else if (mode === 'taper') {
          const sc = Math.max(0.05, 1 + (t - 0.5) * param);
          p.x *= sc; p.y *= sc;
        } else if (Math.abs(rad) > 1e-6) {
          const R = zSpan / rad;
          const theta = (p.z - zMid) / R;
          const rEff = R - p.x;
          p.x = R - rEff * Math.cos(theta);
          p.z = zMid + rEff * Math.sin(theta);
        }
      }
    }
  }

  // 4. Taubin Smoothing (lambda=0.2863, mu=-0.3008) in WASM linear memory
  taubinSmooth(mesh: PolyMesh, passes = 2): void {
    const { vertsF64, trisU32 } = meshToFlatBuffers(mesh);
    const nV = mesh.verts.length;
    const nT = trisU32.length / 3;
    if (nV === 0 || nT === 0) return;

    const ok = this.runWithRecovery((w) => {
      w.pf_reset_heap();
      const vPtr = w.pf_alloc(vertsF64.byteLength);
      const tPtr = w.pf_alloc(trisU32.byteLength);
      const accPtr = w.pf_alloc(nV * 3 * 8);
      const cntPtr = w.pf_alloc(nV * 8);
      if (!vPtr || !tPtr || !accPtr || !cntPtr) return false;
      new Float64Array(w.memory.buffer, vPtr, vertsF64.length).set(vertsF64);
      new Uint32Array(w.memory.buffer, tPtr, trisU32.length).set(trisU32);
      for (let p = 0; p < passes; p++) {
        w.pf_taubin_step_f64(vPtr, nV, tPtr, nT, accPtr, cntPtr, 0.2863);
        w.pf_taubin_step_f64(vPtr, nV, tPtr, nT, accPtr, cntPtr, -0.3008);
      }
      const out = new Float64Array(w.memory.buffer, vPtr, vertsF64.length);
      for (let i = 0; i < nV; i++) {
        mesh.verts[i].x = out[i * 3];
        mesh.verts[i].y = out[i * 3 + 1];
        mesh.verts[i].z = out[i * 3 + 2];
      }
      return true;
    });

    if (!ok) {
      const step = (factor: number) => {
        const acc = new Float64Array(nV * 3);
        const cnt = new Float64Array(nV);
        for (let i = 0; i < nT; i++) {
          const i0 = trisU32[i * 3], i1 = trisU32[i * 3 + 1], i2 = trisU32[i * 3 + 2];
          const p0 = mesh.verts[i0], p1 = mesh.verts[i1], p2 = mesh.verts[i2];
          acc[i0 * 3] += p1.x + p2.x; acc[i0 * 3 + 1] += p1.y + p2.y; acc[i0 * 3 + 2] += p1.z + p2.z; cnt[i0] += 2;
          acc[i1 * 3] += p0.x + p2.x; acc[i1 * 3 + 1] += p0.y + p2.y; acc[i1 * 3 + 2] += p0.z + p2.z; cnt[i1] += 2;
          acc[i2 * 3] += p0.x + p1.x; acc[i2 * 3 + 1] += p0.y + p1.y; acc[i2 * 3 + 2] += p0.z + p1.z; cnt[i2] += 2;
        }
        for (let i = 0; i < nV; i++) {
          if (cnt[i] <= 0) continue;
          const p = mesh.verts[i];
          p.x += factor * (acc[i * 3] / cnt[i] - p.x);
          p.y += factor * (acc[i * 3 + 1] / cnt[i] - p.y);
          p.z += factor * (acc[i * 3 + 2] / cnt[i] - p.z);
        }
      };
      for (let p = 0; p < passes; p++) {
        step(0.2863);
        step(-0.3008);
      }
    }
  }

  // 5. DFM Metrics (Volumetric CoM, Bed Area, Overhangs, Heatmap Flags) in WASM
  computeDfmMetrics(
    vertsF64: Float64Array,
    trisU32: Uint32Array,
    zMin: number,
    bedTol: number,
    limitDeg: number,
    warnDeg: number
  ): {
    com: Vec3;
    bedArea: number;
    overhangArea: number;
    ceilingArea: number;
    overhangCount: number;
    vol: number;
    flags: Uint8Array;
    wasmTimeMs: number;
  } {
    const t0 = performance.now();
    const nT = trisU32.length / 3;
    const sinLimit = Math.sin(((90 - limitDeg) * Math.PI) / 180);
    const sinWarn = Math.sin(((90 - warnDeg) * Math.PI) / 180);

    const wasmRes = this.runWithRecovery((w) => {
      w.pf_reset_heap();
      const vPtr = w.pf_alloc(vertsF64.byteLength);
      const tPtr = w.pf_alloc(trisU32.byteLength);
      const oPtr = w.pf_alloc(8 * 8);
      const fPtr = w.pf_alloc(Math.max(8, nT));
      if (!vPtr || !tPtr || !oPtr || !fPtr) return null;

      new Float64Array(w.memory.buffer, vPtr, vertsF64.length).set(vertsF64);
      new Uint32Array(w.memory.buffer, tPtr, trisU32.length).set(trisU32);
      w.pf_dfm_metrics_f64(vPtr, tPtr, nT, zMin, bedTol, sinLimit, sinWarn, oPtr, fPtr);

      const out = new Float64Array(w.memory.buffer, oPtr, 8);
      const flags = new Uint8Array(nT);
      flags.set(new Uint8Array(w.memory.buffer, fPtr, nT));
      return {
        com: { x: out[0], y: out[1], z: out[2] },
        bedArea: out[3],
        overhangArea: out[4],
        ceilingArea: out[5],
        overhangCount: Math.round(out[6]),
        vol: out[7],
        flags,
        wasmTimeMs: performance.now() - t0,
      };
    });

    if (wasmRes) return wasmRes;

    // Fallback
    const flags = new Uint8Array(nT);
    return {
      com: { x: 0, y: 0, z: zMin },
      bedArea: 0,
      overhangArea: 0,
      ceilingArea: 0,
      overhangCount: 0,
      vol: 0,
      flags,
      wasmTimeMs: performance.now() - t0,
    };
  }
}

export const wasmKernel = new WasmKernelBridge();
