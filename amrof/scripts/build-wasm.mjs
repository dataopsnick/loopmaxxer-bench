import fs from 'node:fs';
import path from 'node:path';
import wabtFactory from 'wabt';

async function main() {
  const wabt = await wabtFactory();
  const watPath = path.resolve('wasm/amrof_kernel.wat');
  const outDir = path.resolve('public/wasm');
  const outPath = path.join(outDir, 'amrof_kernel.wasm');

  const watSource = fs.readFileSync(watPath, 'utf8');
  const module = wabt.parseWat('amrof_kernel.wat', watSource, {
    mutable_globals: true,
    sat_float_to_int: true,
    sign_extension: true,
  });
  module.validate();
  const { buffer } = module.toBinary({ log: false, write_debug_names: false });
  module.destroy();

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(outPath, Buffer.from(buffer));

  // Verify with native V8 WebAssembly validator & live unit test
  if (!WebAssembly.validate(buffer)) {
    throw new Error('WebAssembly.validate() failed!');
  }

  const { instance } = await WebAssembly.instantiate(buffer);
  const exports = instance.exports;

  // Test 1: 2x2x2 cube volume = 8.0, surface area = 24.0
  exports.pf_reset_heap();
  const vPtr = exports.pf_alloc(8 * 3 * 8);
  const tPtr = exports.pf_alloc(12 * 3 * 4);
  const oPtr = exports.pf_alloc(12 * 8);

  const verts = new Float64Array(exports.memory.buffer, vPtr, 24);
  verts.set([
    -1, -1, -1,  1, -1, -1,  1,  1, -1, -1,  1, -1,
    -1, -1,  1,  1, -1,  1,  1,  1,  1, -1,  1,  1,
  ]);
  const tris = new Uint32Array(exports.memory.buffer, tPtr, 36);
  tris.set([
    0, 2, 1, 0, 3, 2, // bottom (-Z)
    4, 5, 6, 4, 6, 7, // top (+Z)
    0, 1, 5, 0, 5, 4, // front (-Y)
    2, 3, 7, 2, 7, 6, // back (+Y)
    0, 4, 7, 0, 7, 3, // left (-X)
    1, 2, 6, 1, 6, 5, // right (+X)
  ]);

  exports.pf_mesh_invariants_f64(vPtr, 8, tPtr, 12, oPtr);
  const out = new Float64Array(exports.memory.buffer, oPtr, 12);
  const vol = out[6];
  const area = out[7];
  if (Math.abs(vol - 8.0) > 1e-9 || Math.abs(area - 24.0) > 1e-9) {
    throw new Error(`WASM cube invariant mismatch: vol=${vol}, area=${area}`);
  }

  // Test 2: Ray parity inside (0,0,0) -> 1, outside (5,0,0) -> 0
  const inside = exports.pf_ray_parity_f64(0, 0, 0, 0.7310552815, 0.5178911243, 0.4442371891, vPtr, tPtr, 12);
  const outside = exports.pf_ray_parity_f64(5, 0, 0, 0.7310552815, 0.5178911243, 0.4442371891, vPtr, tPtr, 12);
  if (inside !== 1 || outside !== 0) {
    throw new Error(`WASM ray parity mismatch: inside=${inside}, outside=${outside}`);
  }

  console.log(`Compiled & verified ${outPath} (${buffer.byteLength} bytes) | cube vol=${vol} area=${area} parity=(${inside},${outside})`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
