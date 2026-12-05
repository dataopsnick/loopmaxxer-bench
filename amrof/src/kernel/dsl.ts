import type { CachedPart, PolyMesh, UnitId, Vec3 } from './types';
import { UNITS } from './types';
import { hexToSrgb } from './math';
import {
  makeBox,
  makeCone,
  makeCylinder,
  makeExtrude2D,
  makeLoft,
  makePipe,
  makeRevolve,
  makeSphere,
  makeSpurGear,
  makeText3D,
  makeThread,
  makeTorus,
  makeTube,
} from './primitives';
import {
  bevelEdges,
  bisectMesh,
  deformMesh,
  extrudeFaces,
  groundZ0,
  insetFaces,
  mirrorMesh,
  setMaterial,
  smoothMesh,
  solidifyMesh,
  subdivideCatmullClark,
  transformMesh,
  unwrapUV,
  voxelRemesh,
} from './modifiers';
import { booleanOp } from './csg';
import { createCachedPart } from './topology';

export interface PresetScript {
  id: string;
  name: string;
  subtitle: string;
  unit: UnitId;
  code: string;
}

export const PRESET_SCRIPTS: PresetScript[] = [
  {
    id: 'planetary_gearbox',
    name: 'Planetary Servo Gearbox',
    subtitle: 'Involute spur gears, CSG bolted housing flange, brass bushing, ISO threaded shaft',
    unit: 'mm',
    code: `# AMROF Parametric CAD Pipeline — Planetary Servo Gearbox
units("mm")

def bolt_hole(ang, r_bcd, h) = cylinder(2.6, h, 18) | move(r_bcd * cos(rad(ang)), r_bcd * sin(rad(ang)), 0)

# Base housing ring with 6 CSG bolt holes
_flange_raw = pipe(44, 24, 10, 48)
_h0 = bolt_hole(0, 35, 16)
_h1 = bolt_hole(60, 35, 16)
_h2 = bolt_hole(120, 35, 16)
_h3 = bolt_hole(180, 35, 16)
_h4 = bolt_hole(240, 35, 16)
_h5 = bolt_hole(300, 35, 16)

housing_flange = _flange_raw
  | diff(_h0) | diff(_h1) | diff(_h2) | diff(_h3) | diff(_h4) | diff(_h5)
  | z0()
  | mat(color="#3c4452", metallic=0.82, roughness=0.34)

# Central brass sun gear (20 teeth, module 1.8)
sun_gear = gear(20, 1.8, 12, 20, 6.5)
  | move(0, 0, 16)
  | mat(color="#d49b3d", metallic=0.90, roughness=0.22)

# Three planetary satellite gears orbiting sun gear
planet_1 = gear(12, 1.8, 11, 20, 4.0)
  | move(28.8, 0, 16)
  | mat(color="#b9c4d4", metallic=0.88, roughness=0.26)

planet_2 = gear(12, 1.8, 11, 20, 4.0)
  | move(-14.4, 24.94, 16)
  | mat(color="#b9c4d4", metallic=0.88, roughness=0.26)

planet_3 = gear(12, 1.8, 11, 20, 4.0)
  | move(-14.4, -24.94, 16)
  | mat(color="#b9c4d4", metallic=0.88, roughness=0.26)

# Machined titanium drive shaft with ISO helical thread
drive_shaft = thread(6.2, 2.2, 7, 0.85, 32)
  | move(0, 0, 20)
  | mat(color="#8e97a8", metallic=0.92, roughness=0.20)

# Copper bearing collar
bearing_collar = pipe(11, 6.6, 6, 36)
  | move(0, 0, 25.5)
  | mat(color="#c46b3b", metallic=0.86, roughness=0.28)

# Optical polycarbonate inspection cap
top_cover = pipe(44, 38, 14, 48)
  | move(0, 0, 17)
  | mat(color="#d6e8f5", metallic=0.05, roughness=0.10, transmission=0.72)
`,
  },
  {
    id: 'dfm_t_bracket',
    name: 'T-Bracket (DFM Auto-Orient Test)',
    subtitle: 'Intentionally inverted bracket with steep overhangs — inspect in Print DFM & click Auto-Orient',
    unit: 'mm',
    code: `# Inverted T-Bracket for 3D Printing DFM Audit & Auto-Orient
units("mm")

_top_plate = box(68, 36, 8) | move(0, 0, 44)
_stem = box(14, 36, 42) | move(0, 0, 21)
_bore_l = cylinder(5.0, 18, 24) | move(-22, 0, 44)
_bore_r = cylinder(5.0, 18, 24) | move(22, 0, 44)
_cross_hole = cylinder(6.0, 24, 24) | rot(0, 90, 0) | move(0, 0, 16)

t_bracket = _top_plate
  | union(_stem)
  | diff(_bore_l)
  | diff(_bore_r)
  | diff(_cross_hole)
  | z0()
  | mat(color="#e28738", metallic=0.08, roughness=0.42)
`,
  },
  {
    id: 'turbine_impeller',
    name: 'Twisted Turbine Impeller',
    subtitle: 'WASM nonlinear twist deformation, lofted shroud hub, and machined center bore',
    unit: 'mm',
    code: `# High-Performance WASM Deformed Turbine Impeller
units("mm")

# Center hub with through-bore
hub = pipe(16, 7.5, 36, 40)
  | z0()
  | mat(color="#4a5568", metallic=0.88, roughness=0.25)

# Twisted hydro-blades computed via WASM pf_deform_twist_f64
def blade(ang) = box(34, 3.2, 28)
  | twist(42)
  | taper(-0.22)
  | move(22, 0, 18)
  | rot(0, 0, ang)

blade_0 = blade(0)   | mat(color="#c8d2df", metallic=0.92, roughness=0.18)
blade_1 = blade(60)  | mat(color="#c8d2df", metallic=0.92, roughness=0.18)
blade_2 = blade(120) | mat(color="#c8d2df", metallic=0.92, roughness=0.18)
blade_3 = blade(180) | mat(color="#c8d2df", metallic=0.92, roughness=0.18)
blade_4 = blade(240) | mat(color="#c8d2df", metallic=0.92, roughness=0.18)
blade_5 = blade(300) | mat(color="#c8d2df", metallic=0.92, roughness=0.18)

# Nose spinner cone
spinner = cone(15.5, 0.5, 16, 40)
  | move(0, 0, 44)
  | mat(color="#d97724", metallic=0.75, roughness=0.28)
`,
  },
  {
    id: 'flanged_manifold',
    name: 'Flanged Pipe Manifold',
    subtitle: 'Mitered parallel-transport sweep elbow, bolted flanges, and genus-1 flow channel',
    unit: 'mm',
    code: `# Industrial Flanged Pipe Manifold
units("mm")

base_flange = pipe(36, 16, 8, 40)
  | diff(cylinder(3.2, 14, 16) | move(27, 0, 0))
  | diff(cylinder(3.2, 14, 16) | move(-27, 0, 0))
  | diff(cylinder(3.2, 14, 16) | move(0, 27, 0))
  | diff(cylinder(3.2, 14, 16) | move(0, -27, 0))
  | z0()
  | mat(color="#556070", metallic=0.84, roughness=0.32)

riser_pipe = pipe(20, 15.5, 42, 40)
  | move(0, 0, 29)
  | mat(color="#9aa5b4", metallic=0.88, roughness=0.24)

side_branch = pipe(14, 10.5, 34, 32)
  | rot(0, 90, 0)
  | move(22, 0, 32)
  | mat(color="#9aa5b4", metallic=0.88, roughness=0.24)

elbow_tube = tube_arc(28, 7.5, 24)
  | move(-12, 0, 50)
  | mat(color="#d08336", metallic=0.85, roughness=0.25)

valve_wheel = torus(16, 2.4, 36, 16)
  | rot(0, 90, 0)
  | move(41, 0, 32)
  | mat(color="#c44536", metallic=0.25, roughness=0.38)
`,
  },
  {
    id: 'acoustic_horn',
    name: 'Acoustic Horn & Nameplate',
    subtitle: 'Revolved exponential horn lathe, helical fastener, and manifold 3D bitmap typography',
    unit: 'mm',
    code: `# Acoustic Waveguide Horn + 3D Typography Base
units("mm")

plinth = box(72, 42, 8)
  | bevel(1.8, 1)
  | z0()
  | mat(color="#282e38", metallic=0.35, roughness=0.55)

horn = revolve_horn(28, 36, 44)
  | move(0, 0, 8)
  | mat(color="#d8a24a", metallic=0.92, roughness=0.18)

badge = text3d("AMROF", 12, 3.2)
  | move(0, -14, 9.2)
  | mat(color="#edf2f7", metallic=0.85, roughness=0.22)
`,
  },
  {
    id: 'beveled_enclosure',
    name: 'Machined Sensor Enclosure',
    subtitle: 'Inset top deck, beveled perimeter, optical lens dome, and mounting lugs',
    unit: 'mm',
    code: `# Machined Aluminum Sensor Enclosure
units("mm")

body = box(56, 44, 24)
  | inset("top", 4.5)
  | extrude("inset", 3.5)
  | bevel(2.2, 1)
  | z0()
  | mat(color="#3d4654", metallic=0.80, roughness=0.35)

lens_bezel = pipe(13, 10.5, 5, 36)
  | move(0, 0, 29)
  | mat(color="#d6822d", metallic=0.88, roughness=0.22)

optical_dome = sphere(10.2, 32, 18)
  | bisect(0, 0, -1, 0)
  | move(0, 0, 29.5)
  | mat(color="#c2e4f8", metallic=0.05, roughness=0.06, transmission=0.80)

lug_left = box(14, 16, 6) | diff(cylinder(3.2, 12, 20)) | move(-32, 0, 3) | mat(color="#556070", metallic=0.82, roughness=0.36)
lug_right = box(14, 16, 6) | diff(cylinder(3.2, 12, 20)) | move(32, 0, 3) | mat(color="#556070", metallic=0.82, roughness=0.36)
`,
  },
];

// ============================================================================
// DSL Evaluator (Pipeline Expressions, Macros, Math, Positional Line Dialect)
// ============================================================================
type DslVal = number | boolean | string | PolyMesh | DslVal[];

interface MacroDef {
  params: { name: string; defaultExpr?: string }[];
  body: string;
}

export interface EvalResult {
  ok: boolean;
  error?: string;
  parts: Map<string, CachedPart>;
  scalars: Map<string, number>;
  unit: UnitId;
  elapsedMs: number;
  telemetryLine: string;
}

function splitTopLevel(str: string, sep: string): string[] {
  const out: string[] = [];
  let depthParen = 0, depthBrack = 0, inStr = false;
  let start = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '"' && str[i - 1] !== '\\') {
      inStr = !inStr;
      continue;
    }
    if (inStr) continue;
    if (ch === '(') depthParen++;
    else if (ch === ')') depthParen--;
    else if (ch === '[') depthBrack++;
    else if (ch === ']') depthBrack--;
    else if (ch === sep && depthParen === 0 && depthBrack === 0) {
      out.push(str.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = str.slice(start).trim();
  if (tail.length > 0) out.push(tail);
  return out;
}

function isMesh(v: DslVal): v is PolyMesh {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && 'verts' in v && 'faces' in v;
}

export function evaluateScript(
  code: string,
  currentUnit: UnitId = 'mm',
  strictManifold = false
): EvalResult {
  const t0 = performance.now();
  const macros = new Map<string, MacroDef>();
  const env = new Map<string, DslVal>();
  const sceneMeshes = new Map<string, PolyMesh>();
  const scalars = new Map<string, number>();
  let unit: UnitId = currentUnit;
  let macroDepth = 0;
  let totalMacroCalls = 0;

  // Preprocess statements: strip comments, join newline-continued '|' pipelines
  const rawLines = code.split(/\r?\n/);
  const statements: string[] = [];
  for (const raw of rawLines) {
    // Strip # comments outside strings
    let line = '';
    let inStr = false;
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (ch === '"' && raw[i - 1] !== '\\') inStr = !inStr;
      if (ch === '#' && !inStr) break;
      line += ch;
    }
    line = line.trim();
    if (!line) continue;
    if (line.startsWith('|') && statements.length > 0) {
      statements[statements.length - 1] += ' ' + line;
    } else {
      for (const s of splitTopLevel(line, ';')) {
        if (s) statements.push(s);
      }
    }
  }

  if (statements.length > 4096) {
    return {
      ok: false,
      error: 'Statement safety budget exceeded (max 4096 statements)',
      parts: new Map(),
      scalars,
      unit,
      elapsedMs: performance.now() - t0,
      telemetryLine: 'ERR statement limit exceeded',
    };
  }

  const evalMathExpr = (expr: string, localEnv: Map<string, DslVal>): DslVal => {
    const trimmed = expr.trim();
    if (!trimmed) throw new Error('Empty expression');

    // Pipeline splitting at top-level '|'
    const pipeStages = splitTopLevel(trimmed, '|');
    if (pipeStages.length > 1) {
      let acc = evalMathExpr(pipeStages[0], localEnv);
      for (let i = 1; i < pipeStages.length; i++) {
        acc = evalCall(pipeStages[i], localEnv, acc);
      }
      return acc;
    }

    // String literal
    if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
      return trimmed.slice(1, -1);
    }
    if (trimmed === 'true') return true;
    if (trimmed === 'false') return false;
    if (trimmed === 'pi') return Math.PI;

    // Parenthesized expression
    if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
      let d = 0, wrapped = true;
      for (let i = 0; i < trimmed.length - 1; i++) {
        if (trimmed[i] === '(') d++;
        else if (trimmed[i] === ')') d--;
        if (d === 0) { wrapped = false; break; }
      }
      if (wrapped) return evalMathExpr(trimmed.slice(1, -1), localEnv);
    }

    // Binary + / - (rightmost at top-level)
    let depthP = 0, depthB = 0, inStr = false;
    for (let i = trimmed.length - 1; i >= 1; i--) {
      const ch = trimmed[i];
      if (ch === '"') { inStr = !inStr; continue; }
      if (inStr) continue;
      if (ch === ')') depthP++;
      else if (ch === '(') depthP--;
      else if (ch === ']') depthB++;
      else if (ch === '[') depthB--;
      else if (depthP === 0 && depthB === 0 && (ch === '+' || ch === '-')) {
        // Ensure it's binary (not scientific notation 1e-5 or unary after operator)
        const prev = trimmed.slice(0, i).trim();
        if (prev.length > 0 && !/[+\-*/(,=eE]$/.test(prev)) {
          const left = Number(evalMathExpr(prev, localEnv));
          const right = Number(evalMathExpr(trimmed.slice(i + 1), localEnv));
          return ch === '+' ? left + right : left - right;
        }
      }
    }

    // Binary * /
    depthP = 0; depthB = 0; inStr = false;
    for (let i = trimmed.length - 1; i >= 1; i--) {
      const ch = trimmed[i];
      if (ch === '"') { inStr = !inStr; continue; }
      if (inStr) continue;
      if (ch === ')') depthP++;
      else if (ch === '(') depthP--;
      else if (ch === ']') depthB++;
      else if (ch === '[') depthB--;
      else if (depthP === 0 && depthB === 0 && (ch === '*' || ch === '/')) {
        const left = Number(evalMathExpr(trimmed.slice(0, i), localEnv));
        const right = Number(evalMathExpr(trimmed.slice(i + 1), localEnv));
        return ch === '*' ? left * right : left / right;
      }
    }

    // Unary minus / plus
    if (trimmed.startsWith('-')) return -Number(evalMathExpr(trimmed.slice(1), localEnv));
    if (trimmed.startsWith('+')) return Number(evalMathExpr(trimmed.slice(1), localEnv));

    // Numeric literal
    if (/^\d+(\.\d+)?([eE][+-]?\d+)?$/.test(trimmed)) {
      return parseFloat(trimmed);
    }

    // Function / Macro call
    if (/^[a-zA-Z_][a-zA-Z0-9_]*\s*\(/.test(trimmed) && trimmed.endsWith(')')) {
      return evalCall(trimmed, localEnv);
    }

    // Variable lookup
    if (localEnv.has(trimmed)) return localEnv.get(trimmed)!;
    if (env.has(trimmed)) return env.get(trimmed)!;

    throw new Error(`Unknown identifier or syntax: "${trimmed}"`);
  };

  const evalCall = (callExpr: string, localEnv: Map<string, DslVal>, piped?: DslVal): DslVal => {
    const parenIdx = callExpr.indexOf('(');
    if (parenIdx < 0 || !callExpr.endsWith(')')) {
      throw new Error(`Expected function call, got "${callExpr}"`);
    }
    const name = callExpr.slice(0, parenIdx).trim();
    const rawArgs = splitTopLevel(callExpr.slice(parenIdx + 1, -1), ',');

    const posArgs: DslVal[] = [];
    const kwArgs: Record<string, DslVal> = {};

    for (const ra of rawArgs) {
      const eqIdx = ra.indexOf('=');
      // Make sure '=' is top-level and left side is simple identifier
      if (eqIdx > 0 && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(ra.slice(0, eqIdx).trim())) {
        const k = ra.slice(0, eqIdx).trim();
        kwArgs[k] = evalMathExpr(ra.slice(eqIdx + 1), localEnv);
      } else {
        posArgs.push(evalMathExpr(ra, localEnv));
      }
    }

    const num = (idx: number, def = 0, kw?: string): number => {
      if (kw && kwArgs[kw] !== undefined) return Number(kwArgs[kw]);
      return posArgs[idx] !== undefined ? Number(posArgs[idx]) : def;
    };
    const str = (idx: number, def = '', kw?: string): string => {
      if (kw && kwArgs[kw] !== undefined) return String(kwArgs[kw]);
      return posArgs[idx] !== undefined ? String(posArgs[idx]) : def;
    };
    const requireMesh = (v: DslVal | undefined, opName: string): PolyMesh => {
      if (v && isMesh(v)) return v;
      throw new Error(`${opName}() requires a solid mesh input`);
    };

    // Macro expansion
    if (macros.has(name)) {
      if (macroDepth >= 16) throw new Error('Max macro call depth (16) exceeded');
      if (totalMacroCalls >= 2048) throw new Error('Max total macro calls (2048) exceeded');
      const m = macros.get(name)!;
      const mEnv = new Map(localEnv);
      m.params.forEach((p, idx) => {
        if (kwArgs[p.name] !== undefined) mEnv.set(p.name, kwArgs[p.name]);
        else if (posArgs[idx] !== undefined) mEnv.set(p.name, posArgs[idx]);
        else if (p.defaultExpr !== undefined) mEnv.set(p.name, evalMathExpr(p.defaultExpr, localEnv));
        else throw new Error(`Missing parameter "${p.name}" in macro ${name}()`);
      });
      macroDepth++;
      totalMacroCalls++;
      try {
        return evalMathExpr(m.body, mEnv);
      } finally {
        macroDepth--;
      }
    }

    switch (name) {
      // Scene settings
      case 'units': {
        const u = str(0, 'mm') as UnitId;
        if (u in UNITS) unit = u;
        return u;
      }
      // Math builtins
      case 'sqrt': return Math.sqrt(num(0));
      case 'sin': return Math.sin(num(0));
      case 'cos': return Math.cos(num(0));
      case 'tan': return Math.tan(num(0));
      case 'asin': return Math.asin(num(0));
      case 'acos': return Math.acos(num(0));
      case 'atan': return Math.atan(num(0));
      case 'atan2': return Math.atan2(num(0), num(1));
      case 'abs': return Math.abs(num(0));
      case 'deg': return (num(0) * 180) / Math.PI;
      case 'rad': return (num(0) * Math.PI) / 180;

      // Procedural Solid Primitives
      case 'box': return makeBox(num(0, 10, 'w'), num(1, 10, 'd'), num(2, 10, 'h'));
      case 'cylinder':
      case 'cyl': return makeCylinder(num(0, 5, 'r'), num(1, 10, 'h'), num(2, 32, 'segs'));
      case 'cone': return makeCone(num(0, 6, 'r_bot'), num(1, 0, 'r_top'), num(2, 12, 'h'), num(3, 32, 'segs'));
      case 'sphere': return makeSphere(num(0, 6, 'r'), num(1, 32, 'u'), num(2, 16, 'v'));
      case 'torus': return makeTorus(num(0, 12, 'R'), num(1, 3, 'r'), num(2, 36, 'maj'), num(3, 16, 'min'));
      case 'pipe': return makePipe(num(0, 10, 'r_out'), num(1, 6, 'r_in'), num(2, 14, 'h'), num(3, 32, 'segs'));
      case 'gear':
      case 'spur_gear': return makeSpurGear(num(0, 20, 'teeth'), num(1, 1.5, 'mod'), num(2, 8, 'h'), num(3, 20, 'pa'), num(4, 4, 'bore'));
      case 'thread': return makeThread(num(0, 6, 'r'), num(1, 2, 'pitch'), num(2, 6, 'turns'), num(3, 0.8, 'depth'), num(4, 32, 'segs'));
      case 'text3d': return makeText3D(str(0, 'AMROF'), num(1, 10, 'size'), num(2, 2.5, 'depth'));
      case 'revolve_horn': {
        const rMax = num(0, 24);
        const h = num(1, 32);
        const segs = num(2, 40);
        const pts: [number, number][] = [];
        const steps = 14;
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const r = 5 + (rMax - 5) * Math.pow(t, 2.2);
          pts.push([r, t * h]);
        }
        // Inner wall return for hollow acoustic horn
        for (let i = steps; i >= 0; i--) {
          const t = i / steps;
          const r = Math.max(2.5, 5 + (rMax - 5) * Math.pow(t, 2.2) - 2.2);
          pts.push([r, t * h]);
        }
        pts.push(pts[0]);
        return makeRevolve(pts, segs);
      }
      case 'tube_arc': {
        const bendR = num(0, 24);
        const tubeR = num(1, 6);
        const segs = num(2, 20);
        const path: Vec3[] = [];
        for (let i = 0; i <= 16; i++) {
          const a = (Math.PI * 0.5 * i) / 16;
          path.push({ x: bendR * Math.cos(a), y: 0, z: bendR * Math.sin(a) });
        }
        return makeTube(path, tubeR, segs, false);
      }
      case 'loft_demo': {
        const r0 = num(0, 14), r1 = num(1, 8), h = num(2, 28);
        const mkPoly = (sides: number, r: number, rotOff = 0): [number, number][] =>
          Array.from({ length: sides }, (_, i) => {
            const a = (2 * Math.PI * i) / sides + rotOff;
            return [r * Math.cos(a), r * Math.sin(a)];
          });
        return makeLoft(
          [
            { z: 0, poly: mkPoly(4, r0, Math.PI / 4) },
            { z: h * 0.5, poly: mkPoly(8, (r0 + r1) * 0.52) },
            { z: h, poly: mkPoly(24, r1) },
          ],
          32
        );
      }
      case 'plate_holes': {
        const w = num(0, 40), d = num(1, 24), h = num(2, 6), r = num(3, 4);
        const outer: [number, number][] = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
        const mkHole = (cx: number, cy: number): [number, number][] =>
          Array.from({ length: 20 }, (_, i) => {
            const a = -(2 * Math.PI * i) / 20;
            return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
          });
        return makeExtrude2D(outer, [mkHole(-w * 0.28, 0), mkHole(w * 0.28, 0)], h);
      }

      // Transforms (WASM-accelerated!)
      case 'move':
      case 'translate': {
        const target = piped ? requireMesh(piped, name) : requireMesh(posArgs[0], name);
        const off = piped ? 0 : 1;
        return transformMesh(target, { tx: num(off, 0, 'x'), ty: num(off + 1, 0, 'y'), tz: num(off + 2, 0, 'z') });
      }
      case 'rot':
      case 'rotate': {
        const target = piped ? requireMesh(piped, name) : requireMesh(posArgs[0], name);
        const off = piped ? 0 : 1;
        return transformMesh(target, { rx: num(off, 0, 'x'), ry: num(off + 1, 0, 'y'), rz: num(off + 2, 0, 'z') });
      }
      case 'scale': {
        const target = piped ? requireMesh(piped, name) : requireMesh(posArgs[0], name);
        const off = piped ? 0 : 1;
        const sx = num(off, 1, 'x');
        const sy = posArgs[off + 1] !== undefined || kwArgs.y !== undefined ? num(off + 1, sx, 'y') : sx;
        const sz = posArgs[off + 2] !== undefined || kwArgs.z !== undefined ? num(off + 2, sx, 'z') : sx;
        return transformMesh(target, { sx, sy, sz });
      }
      case 'mirror': {
        const target = piped ? requireMesh(piped, name) : requireMesh(posArgs[0], name);
        const off = piped ? 0 : 1;
        const ax = str(off, 'x') as 'x' | 'y' | 'z';
        return mirrorMesh(target, ax);
      }
      case 'z0': {
        const target = piped ? requireMesh(piped, name) : requireMesh(posArgs[0], name);
        return groundZ0(target);
      }

      // CSG Booleans
      case 'union':
      case 'add': {
        const a = piped ? requireMesh(piped, name) : requireMesh(posArgs[0], name);
        const b = piped ? requireMesh(posArgs[0], name) : requireMesh(posArgs[1], name);
        return booleanOp(a, b, 'union');
      }
      case 'diff':
      case 'sub': {
        const a = piped ? requireMesh(piped, name) : requireMesh(posArgs[0], name);
        const b = piped ? requireMesh(posArgs[0], name) : requireMesh(posArgs[1], name);
        return booleanOp(a, b, 'difference');
      }
      case 'intersect':
      case 'int': {
        const a = piped ? requireMesh(piped, name) : requireMesh(posArgs[0], name);
        const b = piped ? requireMesh(posArgs[0], name) : requireMesh(posArgs[1], name);
        return booleanOp(a, b, 'intersect');
      }

      // Topological & WASM Deform Modifiers
      case 'extrude': {
        const target = requireMesh(piped ?? posArgs[0], name);
        const off = piped ? 0 : 1;
        return extrudeFaces(target, str(off, 'top'), num(off + 1, 5));
      }
      case 'inset': {
        const target = requireMesh(piped ?? posArgs[0], name);
        const off = piped ? 0 : 1;
        return insetFaces(target, str(off, 'top'), num(off + 1, 2));
      }
      case 'bevel': {
        const target = requireMesh(piped ?? posArgs[0], name);
        const off = piped ? 0 : 1;
        return bevelEdges(target, num(off, 1.5), num(off + 1, 1));
      }
      case 'subdiv': {
        const target = requireMesh(piped ?? posArgs[0], name);
        const off = piped ? 0 : 1;
        return subdivideCatmullClark(target, num(off, 1), num(off + 1, 0));
      }
      case 'solidify':
      case 'shell': {
        const target = requireMesh(piped ?? posArgs[0], name);
        const off = piped ? 0 : 1;
        return solidifyMesh(target, num(off, 2.0));
      }
      case 'twist': {
        const target = requireMesh(piped ?? posArgs[0], name);
        const off = piped ? 0 : 1;
        return deformMesh(target, 'twist', num(off, 45));
      }
      case 'taper': {
        const target = requireMesh(piped ?? posArgs[0], name);
        const off = piped ? 0 : 1;
        return deformMesh(target, 'taper', num(off, -0.3));
      }
      case 'bend': {
        const target = requireMesh(piped ?? posArgs[0], name);
        const off = piped ? 0 : 1;
        return deformMesh(target, 'bend', num(off, 45));
      }
      case 'smooth': {
        const target = requireMesh(piped ?? posArgs[0], name);
        const off = piped ? 0 : 1;
        return smoothMesh(target, num(off, 2));
      }
      case 'bisect': {
        const target = requireMesh(piped ?? posArgs[0], name);
        const off = piped ? 0 : 1;
        return bisectMesh(target, { x: num(off, 0), y: num(off + 1, 0), z: num(off + 2, 1) }, num(off + 3, 0));
      }
      case 'remesh': {
        const target = requireMesh(piped ?? posArgs[0], name);
        const off = piped ? 0 : 1;
        return voxelRemesh(target, num(off, 20));
      }
      case 'unwrap': {
        const target = requireMesh(piped ?? posArgs[0], name);
        const off = piped ? 0 : 1;
        return unwrapUV(target, num(off, 42)).mesh;
      }
      case 'mat': {
        const target = requireMesh(piped ?? posArgs[0], name);
        const colStr = kwArgs.color !== undefined ? String(kwArgs.color) : typeof posArgs[0] === 'string' ? posArgs[0] : undefined;
        const rgb = colStr ? hexToSrgb(colStr) : undefined;
        const alpha = kwArgs.alpha !== undefined ? Number(kwArgs.alpha) : 1.0;
        return setMaterial(target, {
          ...(rgb ? { colorSrgb: [rgb[0], rgb[1], rgb[2], alpha] as [number, number, number, number] } : {}),
          ...(kwArgs.metallic !== undefined ? { metallic: Number(kwArgs.metallic) } : {}),
          ...(kwArgs.roughness !== undefined ? { roughness: Number(kwArgs.roughness) } : {}),
          ...(kwArgs.transmission !== undefined ? { transmission: Number(kwArgs.transmission) } : {}),
        });
      }
      default:
        throw new Error(`Unknown function "${name}()"`);
    }
  };

  try {
    for (const stmt of statements) {
      // Macro definition: def ident(p1, p2=default) = expr
      const defMatch = stmt.match(/^def\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(([^)]*)\)\s*=\s*(.+)$/);
      if (defMatch) {
        const [, mName, rawParams, body] = defMatch;
        const params = splitTopLevel(rawParams, ',').map((p) => {
          const eq = p.indexOf('=');
          if (eq > 0) return { name: p.slice(0, eq).trim(), defaultExpr: p.slice(eq + 1).trim() };
          return { name: p.trim() };
        });
        macros.set(mName, { params, body: body.trim() });
        continue;
      }

      // Assignment: ident = expr
      const assignMatch = stmt.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(.+)$/);
      if (assignMatch) {
        const [, varName, rhs] = assignMatch;
        const val = evalMathExpr(rhs, env);
        env.set(varName, val);
        if (!varName.startsWith('_')) {
          if (isMesh(val)) sceneMeshes.set(varName, val);
          else if (typeof val === 'number' && Number.isFinite(val)) scalars.set(varName, val);
        }
        continue;
      }

      // Secondary Positional Line DSL (new, mov, rot, scl, z0, del, units)
      const tokens = stmt.split(/\s+/);
      if (tokens[0] === 'new' && tokens.length >= 3) {
        const name = tokens[1];
        const kind = tokens[2];
        const nums = tokens.slice(3).map(Number);
        let m: PolyMesh;
        if (kind === 'box') m = makeBox(nums[0] ?? 10, nums[1] ?? 10, nums[2] ?? 10);
        else if (kind === 'cyl') m = makeCylinder(nums[0] ?? 5, nums[1] ?? 10, nums[2] ?? 32);
        else if (kind === 'sphere') m = makeSphere(nums[0] ?? 6);
        else if (kind === 'torus') m = makeTorus(nums[0] ?? 10, nums[1] ?? 3);
        else if (kind === 'gear') m = makeSpurGear(nums[0] ?? 18, nums[1] ?? 1.5, nums[2] ?? 8);
        else m = makeBox(10, 10, 10);
        env.set(name, m);
        sceneMeshes.set(name, m);
        continue;
      }
      if (tokens[0] === 'del' && tokens[1]) {
        env.delete(tokens[1]);
        sceneMeshes.delete(tokens[1]);
        continue;
      }

      // Standalone expression / call (e.g. units("mm"))
      evalMathExpr(stmt, env);
    }

    // Build sorted CachedParts (lexicographic determinism per spec)
    const sortedNames = Array.from(sceneMeshes.keys()).sort();
    const parts = new Map<string, CachedPart>();
    let totalVerts = 0, totalFaces = 0, badSolids = 0;

    for (const name of sortedNames) {
      const part = createCachedPart(name, sceneMeshes.get(name)!);
      if (strictManifold && (!part.invariants.watertight || part.invariants.negligibleVolume)) {
        throw new Error(
          `Strict manifold rollback: "${name}" has open=${part.invariants.boundaryEdges}, non_manifold=${part.invariants.nonManifoldEdges}`
        );
      }
      if (!part.invariants.watertight) badSolids++;
      totalVerts += part.invariants.vertCount;
      totalFaces += part.invariants.faceCount;
      parts.set(name, part);
    }

    const elapsedMs = performance.now() - t0;
    const telemetryLine = `${badSolids === 0 ? 'PASS' : 'WARN'} [${elapsedMs.toFixed(2)}ms] solids=${parts.size} verts=${totalVerts} faces=${totalFaces} unit=${unit}`;

    return { ok: true, parts, scalars, unit, elapsedMs, telemetryLine };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      parts: new Map(),
      scalars,
      unit,
      elapsedMs: performance.now() - t0,
      telemetryLine: `FAIL [${(performance.now() - t0).toFixed(2)}ms]`,
    };
  }
}
