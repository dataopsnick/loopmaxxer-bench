import type { CachedPart, Face, PbrMaterial, PolyMesh, UnitId, Vec3 } from './types';
import { DEFAULT_MATERIAL, UNITS } from './types';
import {
  aabbInclude,
  aabbSize,
  computeCornerShadingNormals,
  emptyAabb,
  linearToSrgb,
  originShiftedNewellNormal,
  srgbToLinear,
  triangulateFaceIndices,
  vCross,
  vDot,
  vLen,
  vNorm,
  vSub,
} from './math';
import { weldAndClean } from './topology';

// ============================================================================
// 1. Exporters: GLB (glTF 2.0), Binary STL, OBJ, ISO 10303-21 STEP, 3MF ZIP
// ============================================================================

// GLB Exporter (Z-up -> glTF Y-up, meters_per_unit scale, linearized sRGB PBR, KHR extensions)
export function exportGlb(parts: CachedPart[], unit: UnitId): Uint8Array {
  const mPerUnit = UNITS[unit].metersPerUnit;

  const accessors: Record<string, unknown>[] = [];
  const bufferViews: Record<string, unknown>[] = [];
  const materials: Record<string, unknown>[] = [];
  const meshes: Record<string, unknown>[] = [];
  const nodes: Record<string, unknown>[] = [];
  const binChunks: Uint8Array[] = [];
  let binOffset = 0;

  const pushBin = (data: Uint8Array, target: number): number => {
    const pad = (4 - (binOffset % 4)) % 4;
    if (pad > 0) {
      binChunks.push(new Uint8Array(pad));
      binOffset += pad;
    }
    const bvIdx = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset: binOffset,
      byteLength: data.byteLength,
      target,
    });
    binChunks.push(data);
    binOffset += data.byteLength;
    return bvIdx;
  };

  let usesTransmission = false;
  let usesIor = false;

  for (const part of parts) {
    if (!part.visible) continue;
    const mesh = part.mesh;
    const cornerNormals = computeCornerShadingNormals(mesh);

    // Group faces by material index
    const matMapOffset = materials.length;
    const srcMats = mesh.materials.length > 0 ? mesh.materials : [DEFAULT_MATERIAL];
    for (const m of srcMats) {
      const gltfMat: Record<string, unknown> = {
        name: m.name,
        pbrMetallicRoughness: {
          baseColorFactor: [
            srgbToLinear(m.colorSrgb[0]),
            srgbToLinear(m.colorSrgb[1]),
            srgbToLinear(m.colorSrgb[2]),
            m.colorSrgb[3],
          ],
          metallicFactor: m.metallic,
          roughnessFactor: m.roughness,
        },
        doubleSided: m.doubleSided,
      };
      const exts: Record<string, unknown> = {};
      if (m.transmission > 0.01) {
        usesTransmission = true;
        exts.KHR_materials_transmission = { transmissionFactor: m.transmission };
        usesIor = true;
        exts.KHR_materials_ior = { ior: m.ior };
      }
      if (Object.keys(exts).length > 0) gltfMat.extensions = exts;
      materials.push(gltfMat);
    }

    const byMat = new Map<number, number[]>();
    mesh.faces.forEach((f, fi) => {
      const mid = Math.min(f.matId, srcMats.length - 1);
      const list = byMat.get(mid);
      if (list) list.push(fi);
      else byMat.set(mid, [fi]);
    });

    const primitives: Record<string, unknown>[] = [];
    for (const [mid, faceIndices] of byMat.entries()) {
      const posArr: number[] = [];
      const normArr: number[] = [];
      const idxArr: number[] = [];
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

      for (const fi of faceIndices) {
        const f = mesh.faces[fi];
        const cNorms = cornerNormals[fi];
        const cornerVertStart = posArr.length / 3;
        const localIdxMap = new Map<number, number>();

        for (let ci = 0; ci < f.verts.length; ci++) {
          const vi = f.verts[ci];
          const p = mesh.verts[vi];
          const n = cNorms[ci];
          // Map Z-up (x, y, z) -> glTF Y-up (x, z, -y) * metersPerUnit
          const gx = p.x * mPerUnit;
          const gy = p.z * mPerUnit;
          const gz = -p.y * mPerUnit;
          posArr.push(gx, gy, gz);
          normArr.push(n.x, n.z, -n.y);
          if (gx < minX) minX = gx; if (gy < minY) minY = gy; if (gz < minZ) minZ = gz;
          if (gx > maxX) maxX = gx; if (gy > maxY) maxY = gy; if (gz > maxZ) maxZ = gz;
          localIdxMap.set(vi, cornerVertStart + ci);
        }

        const tris = triangulateFaceIndices(mesh.verts, f.verts);
        for (let k = 0; k < tris.length; k += 3) {
          idxArr.push(localIdxMap.get(tris[k])!, localIdxMap.get(tris[k + 1])!, localIdxMap.get(tris[k + 2])!);
        }
      }

      if (idxArr.length === 0) continue;

      const vCount = posArr.length / 3;
      const posF32 = new Float32Array(posArr);
      const normF32 = new Float32Array(normArr);
      const useU16 = vCount < 65535;
      const idxTyped = useU16 ? new Uint16Array(idxArr) : new Uint32Array(idxArr);

      const posBv = pushBin(new Uint8Array(posF32.buffer), 34962);
      const normBv = pushBin(new Uint8Array(normF32.buffer), 34962);
      const idxBv = pushBin(new Uint8Array(idxTyped.buffer), 34963);

      const posAcc = accessors.length;
      accessors.push({
        bufferView: posBv,
        componentType: 5126,
        count: vCount,
        type: 'VEC3',
        min: [minX, minY, minZ],
        max: [maxX, maxY, maxZ],
      });
      const normAcc = accessors.length;
      accessors.push({
        bufferView: normBv,
        componentType: 5126,
        count: vCount,
        type: 'VEC3',
      });
      const idxAcc = accessors.length;
      accessors.push({
        bufferView: idxBv,
        componentType: useU16 ? 5123 : 5125,
        count: idxArr.length,
        type: 'SCALAR',
      });

      primitives.push({
        attributes: { POSITION: posAcc, NORMAL: normAcc },
        indices: idxAcc,
        material: matMapOffset + mid,
      });
    }

    if (primitives.length > 0) {
      const meshIdx = meshes.length;
      meshes.push({ name: part.name, primitives });
      nodes.push({ name: part.name, mesh: meshIdx });
    }
  }

  // Pad binary buffer to 4-byte boundary
  const padBin = (4 - (binOffset % 4)) % 4;
  if (padBin > 0) {
    binChunks.push(new Uint8Array(padBin));
    binOffset += padBin;
  }

  const extensionsUsed: string[] = [];
  if (usesTransmission) extensionsUsed.push('KHR_materials_transmission');
  if (usesIor) extensionsUsed.push('KHR_materials_ior');

  const gltf: Record<string, unknown> = {
    asset: { version: '2.0', generator: 'AMROF PolyForge3D WASM Engine' },
    scene: 0,
    scenes: [{ name: 'AMROF_Scene', nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: binOffset }],
  };
  if (extensionsUsed.length > 0) gltf.extensionsUsed = extensionsUsed;

  const jsonBytes = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonPad = (4 - (jsonBytes.byteLength % 4)) % 4;
  const jsonChunkLen = jsonBytes.byteLength + jsonPad;
  const totalLen = 12 + 8 + jsonChunkLen + 8 + binOffset;

  const out = new Uint8Array(totalLen);
  const dv = new DataView(out.buffer);
  // GLB Header
  dv.setUint32(0, 0x46546c67, true); // 'glTF'
  dv.setUint32(4, 2, true);
  dv.setUint32(8, totalLen, true);
  // JSON chunk
  dv.setUint32(12, jsonChunkLen, true);
  dv.setUint32(16, 0x4e4f534a, true); // 'JSON'
  out.set(jsonBytes, 20);
  for (let i = 0; i < jsonPad; i++) out[20 + jsonBytes.byteLength + i] = 0x20;
  // BIN chunk
  const binHeaderPos = 20 + jsonChunkLen;
  dv.setUint32(binHeaderPos, binOffset, true);
  dv.setUint32(binHeaderPos + 4, 0x004e4942, true); // 'BIN\0'
  let writePos = binHeaderPos + 8;
  for (const ch of binChunks) {
    out.set(ch, writePos);
    writePos += ch.byteLength;
  }
  return out;
}

// Binary STL Exporter (raw model coordinates per spec)
export function exportStl(parts: CachedPart[]): Uint8Array {
  const tris: [Vec3, Vec3, Vec3, Vec3][] = [];
  for (const part of parts) {
    if (!part.visible) continue;
    for (const f of part.mesh.faces) {
      const idx = triangulateFaceIndices(part.mesh.verts, f.verts);
      for (let i = 0; i < idx.length; i += 3) {
        const a = part.mesh.verts[idx[i]];
        const b = part.mesh.verts[idx[i + 1]];
        const c = part.mesh.verts[idx[i + 2]];
        const n = vNorm(vCross(vSub(b, a), vSub(c, a)));
        tris.push([n, a, b, c]);
      }
    }
  }

  const out = new Uint8Array(84 + tris.length * 50);
  const hdr = new TextEncoder().encode('AMROF PolyForge3D Binary STL');
  out.set(hdr.subarray(0, 80), 0);
  const dv = new DataView(out.buffer);
  dv.setUint32(80, tris.length, true);
  let off = 84;
  for (const [n, a, b, c] of tris) {
    dv.setFloat32(off, n.x, true); dv.setFloat32(off + 4, n.y, true); dv.setFloat32(off + 8, n.z, true);
    dv.setFloat32(off + 12, a.x, true); dv.setFloat32(off + 16, a.y, true); dv.setFloat32(off + 20, a.z, true);
    dv.setFloat32(off + 24, b.x, true); dv.setFloat32(off + 28, b.y, true); dv.setFloat32(off + 32, b.z, true);
    dv.setFloat32(off + 36, c.x, true); dv.setFloat32(off + 40, c.y, true); dv.setFloat32(off + 44, c.z, true);
    dv.setUint16(off + 48, 0, true);
    off += 50;
  }
  return out;
}

// Multi-Object Wavefront OBJ Exporter
export function exportObj(parts: CachedPart[]): string {
  const lines: string[] = ['# Exported by AMROF PolyForge3D WASM Studio'];
  let vOff = 1;
  for (const part of parts) {
    if (!part.visible) continue;
    lines.push(`o ${part.name}`);
    for (const v of part.mesh.verts) {
      lines.push(`v ${v.x.toFixed(6)} ${v.y.toFixed(6)} ${v.z.toFixed(6)}`);
    }
    for (const f of part.mesh.faces) {
      lines.push(`f ${f.verts.map((vi) => vi + vOff).join(' ')}`);
    }
    vOff += part.mesh.verts.length;
  }
  return lines.join('\n') + '\n';
}

// ISO 10303-21 STEP AP214 Faceted B-Rep Exporter (Spec Section 10)
export function exportStep(parts: CachedPart[], unit: UnitId): string {
  const uSpec = UNITS[unit];
  const uncertainty = (1e-6 / uSpec.metersPerUnit).toExponential(3);
  const entities: string[] = [];
  let eid = 1;
  const add = (body: string) => {
    const id = eid++;
    entities.push(`#${id}=${body};`);
    return id;
  };

  const lenUnit = uSpec.stepSiPrefix
    ? add(`(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(${uSpec.stepSiPrefix},.METRE.))`)
    : add(`(CONVERSION_BASED_UNIT('${uSpec.label.toUpperCase()}',LENGTH_MEASURE(${uSpec.stepConversionMm}),.MILLI.)LENGTH_UNIT()NAMED_UNIT(*))`);
  const angUnit = add(`(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))`);
  const solidAng = add(`(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())`);
  const uncId = add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(${uncertainty}),#${lenUnit},'DISTANCE_ACCURACY_VALUE','AMROF')`);
  const geomCtx = add(`(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#${uncId}))GLOBAL_UNIT_ASSIGNED_CONTEXT((#${lenUnit},#${angUnit},#${solidAng}))REPRESENTATION_CONTEXT('AMROF','3D'))`);

  const brepIds: number[] = [];
  for (const part of parts) {
    if (!part.visible) continue;
    const ptIds = part.mesh.verts.map((v) =>
      add(`CARTESIAN_POINT('',(${v.x.toFixed(6)},${v.y.toFixed(6)},${v.z.toFixed(6)}))`)
    );
    const faceIds: number[] = [];
    for (const f of part.mesh.faces) {
      const tris = triangulateFaceIndices(part.mesh.verts, f.verts);
      for (let i = 0; i < tris.length; i += 3) {
        const loop = add(`POLY_LOOP('',(#${ptIds[tris[i]]},#${ptIds[tris[i + 1]]},#${ptIds[tris[i + 2]]}))`);
        const bound = add(`FACE_OUTER_BOUND('',#${loop},.T.)`);
        faceIds.push(add(`FACE_SURFACE('',(#${bound}),$,.T.)`));
      }
    }
    const shell = add(`CLOSED_SHELL('${part.name}',(${faceIds.map((id) => `#${id}`).join(',')}))`);
    brepIds.push(add(`FACETED_BREP('${part.name}',#${shell})`));
  }

  add(`ADVANCED_BREP_SHAPE_REPRESENTATION('AMROF_Assembly',(${brepIds.map((id) => `#${id}`).join(',')}),#${geomCtx})`);

  return [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION(('AMROF PolyForge3D Faceted B-Rep'),'2;1');",
    `FILE_NAME('amrof_model.step','${new Date().toISOString()}',('AMROF'),('AMROF Studio'),'PolyForge3D WASM','','');`,
    "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));",
    'ENDSEC;',
    'DATA;',
    ...entities,
    'ENDSEC;',
    'END-ISO-10303-21;',
  ].join('\n');
}

// CRC-32 + Store-Mode PKZIP builder for valid Slicer .3mf (OPC Archive)
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function buildZip(entries: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const e of entries) {
    const nameBytes = enc.encode(e.name);
    const crc = crc32(e.data);
    const sz = e.data.byteLength;

    const lhdr = new Uint8Array(30 + nameBytes.length);
    const ldv = new DataView(lhdr.buffer);
    ldv.setUint32(0, 0x04034b50, true);
    ldv.setUint16(4, 20, true);
    ldv.setUint16(6, 0, true);
    ldv.setUint16(8, 0, true); // stored
    ldv.setUint16(10, 0, true);
    ldv.setUint16(12, 0, true);
    ldv.setUint32(14, crc, true);
    ldv.setUint32(18, sz, true);
    ldv.setUint32(22, sz, true);
    ldv.setUint16(26, nameBytes.length, true);
    ldv.setUint16(28, 0, true);
    lhdr.set(nameBytes, 30);

    const chdr = new Uint8Array(46 + nameBytes.length);
    const cdv = new DataView(chdr.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(8, 0, true);
    cdv.setUint16(10, 0, true);
    cdv.setUint16(12, 0, true);
    cdv.setUint16(14, 0, true);
    cdv.setUint32(16, crc, true);
    cdv.setUint32(20, sz, true);
    cdv.setUint32(24, sz, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint16(30, 0, true);
    cdv.setUint16(32, 0, true);
    cdv.setUint16(34, 0, true);
    cdv.setUint16(36, 0, true);
    cdv.setUint32(38, 0, true);
    cdv.setUint32(42, offset, true);
    chdr.set(nameBytes, 46);

    localParts.push(lhdr, e.data);
    centralParts.push(chdr);
    offset += lhdr.byteLength + e.data.byteLength;
  }

  let cdSize = 0;
  for (const c of centralParts) cdSize += c.byteLength;

  const eocd = new Uint8Array(22);
  const edv = new DataView(eocd.buffer);
  edv.setUint32(0, 0x06054b50, true);
  edv.setUint16(4, 0, true);
  edv.setUint16(6, 0, true);
  edv.setUint16(8, entries.length, true);
  edv.setUint16(10, entries.length, true);
  edv.setUint32(12, cdSize, true);
  edv.setUint32(16, offset, true);
  edv.setUint16(20, 0, true);

  const total = offset + cdSize + 22;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of localParts) { out.set(p, pos); pos += p.byteLength; }
  for (const c of centralParts) { out.set(c, pos); pos += c.byteLength; }
  out.set(eocd, pos);
  return out;
}

export function export3mf(parts: CachedPart[], unit: UnitId): Uint8Array {
  const enc = new TextEncoder();
  const unitName = UNITS[unit].threemfUnit;
  const objectsXml: string[] = [];
  const itemsXml: string[] = [];
  let objId = 1;

  for (const part of parts) {
    if (!part.visible) continue;
    const vertsXml = part.mesh.verts
      .map((v) => `        <vertex x="${v.x.toFixed(5)}" y="${v.y.toFixed(5)}" z="${v.z.toFixed(5)}" />`)
      .join('\n');
    const trisXml: string[] = [];
    for (const f of part.mesh.faces) {
      const idx = triangulateFaceIndices(part.mesh.verts, f.verts);
      for (let i = 0; i < idx.length; i += 3) {
        trisXml.push(`        <triangle v1="${idx[i]}" v2="${idx[i + 1]}" v3="${idx[i + 2]}" />`);
      }
    }
    objectsXml.push(
      `    <object id="${objId}" name="${part.name}" type="model">\n      <mesh>\n        <vertices>\n${vertsXml}\n        </vertices>\n        <triangles>\n${trisXml.join('\n')}\n        </triangles>\n      </mesh>\n    </object>`
    );
    itemsXml.push(`    <item objectid="${objId}" />`);
    objId++;
  }

  const modelXml = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="${unitName}" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <metadata name="Application">AMROF PolyForge3D WASM Studio</metadata>
  <resources>
${objectsXml.join('\n')}
  </resources>
  <build>
${itemsXml.join('\n')}
  </build>
</model>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml" />
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml" />
</Types>`;

  const rels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" />
</Relationships>`;

  return buildZip([
    { name: '[Content_Types].xml', data: enc.encode(contentTypes) },
    { name: '_rels/.rels', data: enc.encode(rels) },
    { name: '3D/3dmodel.model', data: enc.encode(modelXml) },
  ]);
}

// ============================================================================
// 2. 1200x900 4-View Technical Vector SVG Blueprint Drafter (Spec Section 9)
// ============================================================================
export function generateSvgBlueprint(parts: CachedPart[], unit: UnitId, title = 'AMROF Assembly'): string {
  const visible = parts.filter((p) => p.visible);
  const sym = UNITS[unit].symbol;
  const globalBox = emptyAabb();
  let totalVerts = 0, totalFaces = 0, totalVol = 0;

  // Collect sharp feature edges (dihedral > 22 deg or boundary) across all visible parts
  const featureEdges: [Vec3, Vec3][] = [];
  const cosSharp = Math.cos((22 * Math.PI) / 180);

  for (const part of visible) {
    totalVerts += part.invariants.vertCount;
    totalFaces += part.invariants.faceCount;
    totalVol += part.invariants.signedVolume;
    aabbInclude(globalBox, part.invariants.bbox.min);
    aabbInclude(globalBox, part.invariants.bbox.max);

    const mesh = part.mesh;
    const fNorms = mesh.faces.map((f) => originShiftedNewellNormal(mesh.verts, f.verts));
    const edgeMap = new Map<string, { u: number; v: number; faces: number[] }>();
    for (let fi = 0; fi < mesh.faces.length; fi++) {
      const fv = mesh.faces[fi].verts;
      for (let i = 0; i < fv.length; i++) {
        const a = fv[i], b = fv[(i + 1) % fv.length];
        const key = `${Math.min(a, b)}_${Math.max(a, b)}`;
        const e = edgeMap.get(key);
        if (e) e.faces.push(fi);
        else edgeMap.set(key, { u: a, v: b, faces: [fi] });
      }
    }
    for (const e of edgeMap.values()) {
      if (e.faces.length !== 2 || vDot(fNorms[e.faces[0]], fNorms[e.faces[1]]) < cosSharp) {
        featureEdges.push([mesh.verts[e.u], mesh.verts[e.v]]);
      }
    }
  }

  const sz = aabbSize(globalBox);
  const cx = (globalBox.min.x + globalBox.max.x) * 0.5;
  const cy = (globalBox.min.y + globalBox.max.y) * 0.5;
  const cz = (globalBox.min.z + globalBox.max.z) * 0.5;

  const views: {
    label: string;
    dimX: string;
    dimY: string;
    vx: number;
    vy: number;
    vw: number;
    vh: number;
    project: (p: Vec3) => [number, number];
  }[] = [
    {
      label: 'FRONT (X-Z)',
      dimX: `${sz.x.toFixed(1)} ${sym}`,
      dimY: `${sz.z.toFixed(1)} ${sym}`,
      vx: 30, vy: 30, vw: 555, vh: 395,
      project: (p) => [p.x - cx, -(p.z - cz)],
    },
    {
      label: 'RIGHT (Y-Z)',
      dimX: `${sz.y.toFixed(1)} ${sym}`,
      dimY: `${sz.z.toFixed(1)} ${sym}`,
      vx: 615, vy: 30, vw: 555, vh: 395,
      project: (p) => [p.y - cy, -(p.z - cz)],
    },
    {
      label: 'TOP (X-Y)',
      dimX: `${sz.x.toFixed(1)} ${sym}`,
      dimY: `${sz.y.toFixed(1)} ${sym}`,
      vx: 30, vy: 455, vw: 555, vh: 395,
      project: (p) => [p.x - cx, -(p.y - cy)],
    },
    {
      label: 'ISOMETRIC 3/4',
      dimX: '',
      dimY: '',
      vx: 615, vy: 455, vw: 555, vh: 315,
      project: (p) => {
        const dx = p.x - cx, dy = p.y - cy, dz = p.z - cz;
        return [(dx - dy) * 0.7071, (dx + dy) * 0.4082 - dz * 0.8165];
      },
    },
  ];

  // Downsample edges gently if huge for snappy SVG rendering
  const stride = Math.max(1, Math.floor(featureEdges.length / 2600));
  const svgParts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 900" width="1200" height="900">`,
    `  <rect width="1200" height="900" fill="#0f1217" />`,
    `  <rect x="14" y="14" width="1172" height="872" fill="none" stroke="#2a3140" stroke-width="1.5" />`,
  ];

  for (const v of views) {
    svgParts.push(`  <rect x="${v.vx}" y="${v.vy}" width="${v.vw}" height="${v.vh}" fill="#141820" stroke="#252c3a" stroke-width="1" />`);
    svgParts.push(`  <text x="${v.vx + 14}" y="${v.vy + 24}" fill="#8b95a5" font-family="IBM Plex Mono, monospace" font-size="11" font-weight="600">${v.label}</text>`);

    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    const projEdges: [number, number, number, number][] = [];
    for (let i = 0; i < featureEdges.length; i += stride) {
      const [a, b] = featureEdges[i];
      const [u0, v0] = v.project(a);
      const [u1, v1] = v.project(b);
      if (u0 < minU) minU = u0; if (u0 > maxU) maxU = u0;
      if (u1 < minU) minU = u1; if (u1 > maxU) maxU = u1;
      if (v0 < minV) minV = v0; if (v0 > maxV) maxV = v0;
      if (v1 < minV) minV = v1; if (v1 > maxV) maxV = v1;
      projEdges.push([u0, v0, u1, v1]);
    }

    if (projEdges.length > 0 && Number.isFinite(minU)) {
      const spanU = Math.max(1e-6, maxU - minU);
      const spanV = Math.max(1e-6, maxV - minV);
      const pad = 54;
      const scale = Math.min((v.vw - pad * 2) / spanU, (v.vh - pad * 2) / spanV);
      const midU = (minU + maxU) * 0.5;
      const midV = (minV + maxV) * 0.5;
      const cxScreen = v.vx + v.vw * 0.5;
      const cyScreen = v.vy + v.vh * 0.52;

      const dPaths: string[] = [];
      for (const [u0, v0, u1, v1] of projEdges) {
        const x0 = cxScreen + (u0 - midU) * scale;
        const y0 = cyScreen + (v0 - midV) * scale;
        const x1 = cxScreen + (u1 - midU) * scale;
        const y1 = cyScreen + (v1 - midV) * scale;
        dPaths.push(`M${x0.toFixed(1)},${y0.toFixed(1)}L${x1.toFixed(1)},${y1.toFixed(1)}`);
      }
      svgParts.push(`  <path d="${dPaths.join('')}" fill="none" stroke="#dbe3ef" stroke-width="1.05" stroke-linecap="round" />`);

      // Automatic orthographic dimension callout arrows
      if (v.dimX && v.dimY) {
        const bx0 = cxScreen - (spanU * 0.5) * scale;
        const bx1 = cxScreen + (spanU * 0.5) * scale;
        const by0 = cyScreen - (spanV * 0.5) * scale;
        const by1 = cyScreen + (spanV * 0.5) * scale;

        // Horizontal dimension line
        const dyLine = by1 + 22;
        svgParts.push(`  <line x1="${bx0.toFixed(1)}" y1="${dyLine.toFixed(1)}" x2="${bx1.toFixed(1)}" y2="${dyLine.toFixed(1)}" stroke="#f08c2e" stroke-width="1" />`);
        svgParts.push(`  <line x1="${bx0.toFixed(1)}" y1="${(by1 + 6).toFixed(1)}" x2="${bx0.toFixed(1)}" y2="${(dyLine + 5).toFixed(1)}" stroke="#f08c2e" stroke-width="0.7" />`);
        svgParts.push(`  <line x1="${bx1.toFixed(1)}" y1="${(by1 + 6).toFixed(1)}" x2="${bx1.toFixed(1)}" y2="${(dyLine + 5).toFixed(1)}" stroke="#f08c2e" stroke-width="0.7" />`);
        svgParts.push(`  <text x="${cxScreen.toFixed(1)}" y="${(dyLine - 5).toFixed(1)}" fill="#f08c2e" text-anchor="middle" font-family="IBM Plex Mono, monospace" font-size="11">${v.dimX}</text>`);

        // Vertical dimension line
        const dxLine = bx1 + 22;
        svgParts.push(`  <line x1="${dxLine.toFixed(1)}" y1="${by0.toFixed(1)}" x2="${dxLine.toFixed(1)}" y2="${by1.toFixed(1)}" stroke="#f08c2e" stroke-width="1" />`);
        svgParts.push(`  <line x1="${(bx1 + 6).toFixed(1)}" y1="${by0.toFixed(1)}" x2="${(dxLine + 5).toFixed(1)}" y2="${by0.toFixed(1)}" stroke="#f08c2e" stroke-width="0.7" />`);
        svgParts.push(`  <line x1="${(bx1 + 6).toFixed(1)}" y1="${by1.toFixed(1)}" x2="${(dxLine + 5).toFixed(1)}" y2="${by1.toFixed(1)}" stroke="#f08c2e" stroke-width="0.7" />`);
        svgParts.push(`  <text x="${(dxLine + 8).toFixed(1)}" y="${cyScreen.toFixed(1)}" fill="#f08c2e" font-family="IBM Plex Mono, monospace" font-size="11">${v.dimY}</text>`);
      }
    }
  }

  // Engineering Title Block (bottom right)
  svgParts.push(`  <rect x="615" y="782" width="555" height="68" fill="#181c24" stroke="#2c3444" stroke-width="1" />`);
  svgParts.push(`  <text x="632" y="807" fill="#edf2f7" font-family="Plus Jakarta Sans, sans-serif" font-size="15" font-weight="700">AMROF ENGINEERING DRAWING — ${title.toUpperCase()}</text>`);
  svgParts.push(`  <text x="632" y="830" fill="#9aa5b4" font-family="IBM Plex Mono, monospace" font-size="11">PARTS: ${visible.length}  |  VERTS: ${totalVerts}  |  FACES: ${totalFaces}  |  VOL: ${totalVol.toFixed(1)} ${sym}³  |  ENVELOPE: ${sz.x.toFixed(1)}×${sz.y.toFixed(1)}×${sz.z.toFixed(1)} ${sym}</text>`);
  svgParts.push(`</svg>`);
  return svgParts.join('\n');
}

// ============================================================================
// 3. Asset Importers: OBJ, STL (Binary & ASCII), GLB (glTF 2.0)
// ============================================================================
export function importObj(text: string): PolyMesh {
  const verts: Vec3[] = [];
  const faces: Face[] = [];
  let lin = 1;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.split('#')[0].trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    if (parts[0] === 'v' && parts.length >= 4) {
      verts.push({ x: parseFloat(parts[1]), y: parseFloat(parts[2]), z: parseFloat(parts[3]) });
    } else if (parts[0] === 'f' && parts.length >= 4) {
      const fv: number[] = [];
      for (let i = 1; i < parts.length; i++) {
        const rawIdx = parseInt(parts[i].split('/')[0], 10);
        if (Number.isNaN(rawIdx)) continue;
        const idx = rawIdx < 0 ? verts.length + rawIdx : rawIdx - 1;
        if (idx >= 0 && idx < verts.length) fv.push(idx);
      }
      if (fv.length >= 3) {
        faces.push({ verts: fv, lineage: lin++, tags: ['imported'], opId: 1, matId: 0 });
      }
    }
  }
  return weldAndClean(
    {
      verts,
      faces,
      materials: [{ ...DEFAULT_MATERIAL }],
      smoothAngleDeg: 35,
      weightedNormals: true,
      nextLineage: lin + 1,
    },
    1e-5
  );
}

export function importStl(buffer: ArrayBuffer): PolyMesh {
  const bytes = new Uint8Array(buffer);
  const dv = new DataView(buffer);
  const verts: Vec3[] = [];
  const faces: Face[] = [];
  let lin = 1;

  // Auto-detect binary STL (84 + 50*N == len)
  const isBinary =
    bytes.byteLength >= 84 &&
    84 + dv.getUint32(80, true) * 50 === bytes.byteLength;

  if (isBinary) {
    const count = Math.min(200000, dv.getUint32(80, true));
    let off = 84;
    for (let i = 0; i < count; i++) {
      const base = verts.length;
      verts.push(
        { x: dv.getFloat32(off + 12, true), y: dv.getFloat32(off + 16, true), z: dv.getFloat32(off + 20, true) },
        { x: dv.getFloat32(off + 24, true), y: dv.getFloat32(off + 28, true), z: dv.getFloat32(off + 32, true) },
        { x: dv.getFloat32(off + 36, true), y: dv.getFloat32(off + 40, true), z: dv.getFloat32(off + 44, true) }
      );
      faces.push({ verts: [base, base + 1, base + 2], lineage: lin++, tags: ['stl'], opId: 1, matId: 0 });
      off += 50;
    }
  } else {
    const text = new TextDecoder().decode(bytes);
    const vRegex = /vertex\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)/g;
    let m: RegExpExecArray | null;
    while ((m = vRegex.exec(text)) !== null) {
      verts.push({ x: parseFloat(m[1]), y: parseFloat(m[2]), z: parseFloat(m[3]) });
      if (verts.length % 3 === 0) {
        const b = verts.length - 3;
        faces.push({ verts: [b, b + 1, b + 2], lineage: lin++, tags: ['stl'], opId: 1, matId: 0 });
      }
    }
  }

  return weldAndClean(
    {
      verts,
      faces,
      materials: [{ ...DEFAULT_MATERIAL }],
      smoothAngleDeg: 35,
      weightedNormals: true,
      nextLineage: lin + 1,
    },
    1e-5
  );
}

export function importGlb(buffer: ArrayBuffer, unit: UnitId): PolyMesh {
  const dv = new DataView(buffer);
  if (buffer.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) {
    throw new Error('Invalid GLB header');
  }
  const jsonLen = dv.getUint32(12, true);
  const jsonText = new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLen));
  const gltf = JSON.parse(jsonText);
  const binStart = 20 + jsonLen + 8;
  const binBuf = buffer.slice(binStart);
  const scaleInv = 1 / UNITS[unit].metersPerUnit;

  const verts: Vec3[] = [];
  const faces: Face[] = [];
  const materials: PbrMaterial[] = [];

  if (Array.isArray(gltf.materials)) {
    for (const gm of gltf.materials) {
      const base = gm.pbrMetallicRoughness?.baseColorFactor ?? [0.75, 0.78, 0.84, 1];
      materials.push({
        ...DEFAULT_MATERIAL,
        name: gm.name ?? 'gltf_mat',
        colorSrgb: [linearToSrgb(base[0]), linearToSrgb(base[1]), linearToSrgb(base[2]), base[3] ?? 1],
        metallic: gm.pbrMetallicRoughness?.metallicFactor ?? 0.2,
        roughness: gm.pbrMetallicRoughness?.roughnessFactor ?? 0.5,
      });
    }
  }
  if (materials.length === 0) materials.push({ ...DEFAULT_MATERIAL });

  let lin = 1;
  for (const gm of gltf.meshes ?? []) {
    for (const prim of gm.primitives ?? []) {
      const posAcc = gltf.accessors?.[prim.attributes?.POSITION];
      if (!posAcc) continue;
      const posBv = gltf.bufferViews[posAcc.bufferView];
      const posOff = (posBv.byteOffset ?? 0) + (posAcc.byteOffset ?? 0);
      const posF32 = new Float32Array(binBuf, posOff, posAcc.count * 3);
      const baseVert = verts.length;

      for (let i = 0; i < posAcc.count; i++) {
        // Map glTF Y-up (x, y, z) -> Z-up (x, -z, y) / metersPerUnit
        verts.push({
          x: posF32[i * 3] * scaleInv,
          y: -posF32[i * 3 + 2] * scaleInv,
          z: posF32[i * 3 + 1] * scaleInv,
        });
      }

      const matId = typeof prim.material === 'number' ? Math.min(prim.material, materials.length - 1) : 0;
      if (prim.indices !== undefined) {
        const idxAcc = gltf.accessors[prim.indices];
        const idxBv = gltf.bufferViews[idxAcc.bufferView];
        const idxOff = (idxBv.byteOffset ?? 0) + (idxAcc.byteOffset ?? 0);
        const indices =
          idxAcc.componentType === 5123
            ? new Uint16Array(binBuf, idxOff, idxAcc.count)
            : idxAcc.componentType === 5125
              ? new Uint32Array(binBuf, idxOff, idxAcc.count)
              : new Uint8Array(binBuf, idxOff, idxAcc.count);
        for (let i = 0; i + 2 < indices.length; i += 3) {
          faces.push({
            verts: [baseVert + indices[i], baseVert + indices[i + 1], baseVert + indices[i + 2]],
            lineage: lin++,
            tags: ['glb'],
            opId: 1,
            matId,
          });
        }
      } else {
        for (let i = 0; i + 2 < posAcc.count; i += 3) {
          faces.push({
            verts: [baseVert + i, baseVert + i + 1, baseVert + i + 2],
            lineage: lin++,
            tags: ['glb'],
            opId: 1,
            matId,
          });
        }
      }
    }
  }

  return weldAndClean(
    {
      verts,
      faces,
      materials,
      smoothAngleDeg: 35,
      weightedNormals: true,
      nextLineage: lin + 1,
    },
    1e-5
  );
}

export function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
