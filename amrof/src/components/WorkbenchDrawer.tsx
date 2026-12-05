import { useMemo, useRef, useState } from 'react';
import {
  Download,
  Eye,
  EyeOff,
  Play,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AssemblyContact,
  CachedPart,
  DfmReport,
  LintFinding,
  UnitId,
  WasmRuntimeStats,
} from '../kernel/types';
import { UNITS } from '../kernel/types';
import {
  extractCadFeatures,
  HEAT_SET_INSERTS,
  MATERIAL_PROFILES,
  PRINTER_PROFILES,
} from '../kernel/featuresAndDfm';
import { PRESET_SCRIPTS } from '../kernel/dsl';
import { generateSvgBlueprint, triggerFileDownload } from '../kernel/ioAndDrafting';
import { hexToSrgb } from '../kernel/math';

export type WorkbenchTab = 'model' | 'script' | 'inspect' | 'dfm' | 'blueprint';

interface WorkbenchDrawerProps {
  tab: WorkbenchTab;
  onClose: () => void;
  parts: CachedPart[];
  selectedPartName: string | null;
  onSelectPart: (name: string | null) => void;
  onToggleVisibility: (name: string) => void;
  onDeletePart: (name: string) => void;
  onAddPrimitive: (kind: string) => void;
  onApplyModifier: (op: string, param?: number) => void;
  onApplyBoolean: (op: 'union' | 'difference' | 'intersect', targetName: string) => void;
  onUpdateMaterial: (patch: { colorHex?: string; metallic?: number; roughness?: number; transmission?: number }) => void;
  onImportFile: (file: File) => void;
  // Script tab
  scriptCode: string;
  onScriptChange: (code: string) => void;
  onRunScript: () => void;
  onSelectPreset: (presetId: string) => void;
  activePresetId: string;
  strictManifold: boolean;
  onToggleStrictManifold: () => void;
  unit: UnitId;
  onUnitChange: (unit: UnitId) => void;
  evalStatus: { ok: boolean; telemetry: string; error?: string };
  checkpointTags: string[];
  onSaveCheckpoint: (tag: string) => void;
  onRestoreCheckpoint: (tag: string) => void;
  // Inspect tab
  auditResult: { findings: LintFinding[]; contacts: AssemblyContact[] };
  wasmStats: WasmRuntimeStats;
  gpuInfo: { renderer: string; isSoftwareGl: boolean; webgl2: boolean };
  // DFM tab
  printerId: string;
  onPrinterChange: (id: string) => void;
  materialId: string;
  onMaterialChange: (id: string) => void;
  dfmReport: DfmReport | null;
  onAutoOrient: () => void;
  heatmapActive: boolean;
  onToggleHeatmap: () => void;
}

const SWATCHES = [
  '#3c4452', '#b9c4d4', '#d49b3d', '#c46b3b', '#e28738', '#c44536', '#4a7c59', '#3b6ea5', '#d6e8f5',
];

function srgbToHex(rgb: [number, number, number, number]): string {
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, '0');
  return `#${ch(rgb[0])}${ch(rgb[1])}${ch(rgb[2])}`;
}

export function WorkbenchDrawer(props: WorkbenchDrawerProps) {
  const {
    tab,
    onClose,
    parts,
    selectedPartName,
    onSelectPart,
    onToggleVisibility,
    onDeletePart,
    onAddPrimitive,
    onApplyModifier,
    onApplyBoolean,
    onUpdateMaterial,
    onImportFile,
    scriptCode,
    onScriptChange,
    onRunScript,
    onSelectPreset,
    activePresetId,
    strictManifold,
    onToggleStrictManifold,
    unit,
    onUnitChange,
    evalStatus,
    checkpointTags,
    onSaveCheckpoint,
    onRestoreCheckpoint,
    auditResult,
    wasmStats,
    gpuInfo,
    printerId,
    onPrinterChange,
    materialId,
    onMaterialChange,
    dfmReport,
    onAutoOrient,
    heatmapActive,
    onToggleHeatmap,
  } = props;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [boolTarget, setBoolTarget] = useState<string>('');
  const [ckptInput, setCkptInput] = useState('v1');

  const selectedPart = useMemo(
    () => parts.find((p) => p.name === selectedPartName) ?? parts[0] ?? null,
    [parts, selectedPartName]
  );

  const otherParts = useMemo(
    () => parts.filter((p) => p.name !== selectedPart?.name),
    [parts, selectedPart]
  );

  const selectedFeatures = useMemo(() => {
    if (tab !== 'inspect' || !selectedPart) return null;
    return extractCadFeatures(selectedPart);
  }, [tab, selectedPart]);

  const blueprintSvg = useMemo(() => {
    if (tab !== 'blueprint') return '';
    const preset = PRESET_SCRIPTS.find((p) => p.id === activePresetId);
    return generateSvgBlueprint(parts, unit, preset?.name ?? 'AMROF Assembly');
  }, [tab, parts, unit, activePresetId]);

  const panelTitle: Record<WorkbenchTab, string> = {
    model: 'Model & Outliner',
    script: 'Parametric Script',
    inspect: 'Geometry & WASM Inspector',
    dfm: '3D Print DFM Audit',
    blueprint: 'Engineering Blueprint',
  };

  const widthClass = tab === 'blueprint' ? 'w-[540px]' : tab === 'script' ? 'w-[420px]' : 'w-[370px]';
  const selectedMat = selectedPart?.mesh.materials[0];
  const currentHex = selectedMat ? srgbToHex(selectedMat.colorSrgb) : '#b9c4d4';
  const effectiveBoolTarget = boolTarget && otherParts.some((p) => p.name === boolTarget)
    ? boolTarget
    : otherParts[0]?.name ?? '';

  const totalVerts = parts.reduce((acc, p) => acc + p.invariants.vertCount, 0);
  const totalFaces = parts.reduce((acc, p) => acc + p.invariants.faceCount, 0);

  return (
    <aside
      className={`${widthClass} max-w-[92vw] h-full shrink-0 bg-[#161920] border-r border-white/10 flex flex-col overflow-hidden z-20`}
    >
      {/* Drawer Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-white/8 shrink-0">
        <h2 className="text-sm font-semibold text-[#e8ecf2] tracking-tight">{panelTitle[tab]}</h2>
        <button
          onClick={onClose}
          aria-label="Close panel"
          className="p-1 rounded text-[#8f99a8] hover:text-white hover:bg-white/6 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Drawer Content */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-6">
        {/* ======================= MODEL TAB ======================= */}
        {tab === 'model' && (
          <>
            {/* Scene Outliner */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[#96a0b0]">Scene Outliner</h3>
                <span className="text-xs text-[#7b8494] font-mono tabular-nums">
                  {parts.length} parts · {totalVerts}v
                </span>
              </div>
              <div className="border border-white/8 rounded-md divide-y divide-white/6 max-h-48 overflow-y-auto bg-[#12151b]">
                {parts.length === 0 ? (
                  <p className="px-3 py-4 text-xs text-[#7b8494] text-center">No parts in scene. Add a primitive below.</p>
                ) : (
                  parts.map((p) => {
                    const active = p.name === selectedPart?.name;
                    return (
                      <div
                        key={p.name}
                        onClick={() => onSelectPart(p.name)}
                        className={`flex items-center justify-between gap-2 px-3 py-2 cursor-pointer transition-colors ${
                          active ? 'bg-[#f08c2e]/14 text-white' : 'text-[#c9d1dd] hover:bg-white/[0.03]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium truncate">{p.name}</div>
                          <div className="text-[11px] text-[#7b8494] font-mono tabular-nums">
                            {p.invariants.vertCount}v · {p.invariants.faceCount}f · {p.invariants.watertight ? 'Manifold' : 'Open'}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleVisibility(p.name);
                            }}
                            aria-label={`Toggle ${p.name} visibility`}
                            className="p-1 text-[#8f99a8] hover:text-white rounded"
                          >
                            {p.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeletePart(p.name);
                            }}
                            aria-label={`Delete ${p.name}`}
                            className="p-1 text-[#8f99a8] hover:text-[#e05555] rounded"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>

            {/* Add Primitives + Import */}
            <section className="space-y-2.5 pt-2 border-t border-white/8">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[#96a0b0]">Add Procedural Solid</h3>
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 text-xs text-[#f08c2e] hover:text-[#ffab5c] transition-colors whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Import Mesh
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".obj,.stl,.glb"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onImportFile(f);
                    e.target.value = '';
                  }}
                />
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { id: 'box', label: 'Box' },
                  { id: 'cylinder', label: 'Cylinder' },
                  { id: 'sphere', label: 'Sphere' },
                  { id: 'torus', label: 'Torus' },
                  { id: 'pipe', label: 'Pipe' },
                  { id: 'gear', label: 'Spur Gear' },
                  { id: 'thread', label: 'ISO Thread' },
                  { id: 'tube', label: 'Sweep Tube' },
                  { id: 'text3d', label: '3D Text' },
                ].map((item) => (
                  <button
                    key={item.id}
                    onClick={() => onAddPrimitive(item.id)}
                    className="px-2.5 py-2 text-xs font-medium rounded bg-[#1d222b] text-[#d4dce8] hover:bg-[#272d39] hover:text-white transition-colors whitespace-nowrap"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </section>

            {/* CSG Booleans */}
            {selectedPart && otherParts.length > 0 && (
              <section className="space-y-2.5 pt-2 border-t border-white/8">
                <h3 className="text-xs font-semibold text-[#96a0b0]">CSG Boolean ({selectedPart.name})</h3>
                <select
                  value={effectiveBoolTarget}
                  onChange={(e) => setBoolTarget(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs rounded bg-[#12151b] border border-white/10 text-[#e8ecf2] focus:outline-none focus:border-[#f08c2e]"
                >
                  {otherParts.map((op) => (
                    <option key={op.name} value={op.name}>
                      Operand B: {op.name}
                    </option>
                  ))}
                </select>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    onClick={() => effectiveBoolTarget && onApplyBoolean('union', effectiveBoolTarget)}
                    className="px-2.5 py-1.5 text-xs font-medium rounded bg-[#1d222b] text-[#d4dce8] hover:bg-[#f08c2e] hover:text-[#111317] transition-colors whitespace-nowrap"
                  >
                    Union
                  </button>
                  <button
                    onClick={() => effectiveBoolTarget && onApplyBoolean('difference', effectiveBoolTarget)}
                    className="px-2.5 py-1.5 text-xs font-medium rounded bg-[#1d222b] text-[#d4dce8] hover:bg-[#f08c2e] hover:text-[#111317] transition-colors whitespace-nowrap"
                  >
                    Difference
                  </button>
                  <button
                    onClick={() => effectiveBoolTarget && onApplyBoolean('intersect', effectiveBoolTarget)}
                    className="px-2.5 py-1.5 text-xs font-medium rounded bg-[#1d222b] text-[#d4dce8] hover:bg-[#f08c2e] hover:text-[#111317] transition-colors whitespace-nowrap"
                  >
                    Intersect
                  </button>
                </div>
              </section>
            )}

            {/* Modifiers & WASM Deformers */}
            {selectedPart && (
              <section className="space-y-2.5 pt-2 border-t border-white/8">
                <h3 className="text-xs font-semibold text-[#96a0b0]">Modifiers & WASM Deform</h3>
                <div className="grid grid-cols-2 gap-1.5">
                  {[
                    { id: 'bevel', label: 'Bevel Edges' },
                    { id: 'subdiv', label: 'Catmull-Clark' },
                    { id: 'inset_top', label: 'Inset Top' },
                    { id: 'extrude_top', label: 'Extrude Top' },
                    { id: 'twist', label: 'Twist 35° (WASM)' },
                    { id: 'taper', label: 'Taper -25% (WASM)' },
                    { id: 'bend', label: 'Bend 30° (WASM)' },
                    { id: 'smooth', label: 'Taubin Smooth' },
                    { id: 'solidify', label: 'Shell Solidify' },
                    { id: 'bisect', label: 'Bisect Z-Mid' },
                    { id: 'remesh', label: 'Voxel Remesh' },
                    { id: 'z0', label: 'Ground Z = 0' },
                  ].map((m) => (
                    <button
                      key={m.id}
                      onClick={() => onApplyModifier(m.id)}
                      className="px-2.5 py-1.5 text-xs font-medium rounded bg-[#1d222b] text-[#d4dce8] hover:bg-[#272d39] hover:text-white transition-colors text-left truncate"
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* PBR Material Finish */}
            {selectedPart && selectedMat && (
              <section className="space-y-3 pt-2 border-t border-white/8">
                <h3 className="text-xs font-semibold text-[#96a0b0]">Surface Material</h3>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      onClick={() => onUpdateMaterial({ colorHex: hex })}
                      aria-label={`Color ${hex}`}
                      className={`w-6 h-6 rounded border transition-transform ${
                        currentHex.toLowerCase() === hex.toLowerCase()
                          ? 'border-[#f08c2e] scale-110'
                          : 'border-white/15 hover:scale-105'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
                <div className="space-y-2.5">
                  <label className="block space-y-1">
                    <div className="flex justify-between text-xs text-[#96a0b0] tabular-nums">
                      <span>Metallic</span>
                      <span className="font-mono text-[#e8ecf2]">{selectedMat.metallic.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.02}
                      value={selectedMat.metallic}
                      onChange={(e) => onUpdateMaterial({ metallic: parseFloat(e.target.value) })}
                      className="w-full accent-[#f08c2e]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <div className="flex justify-between text-xs text-[#96a0b0] tabular-nums">
                      <span>Roughness</span>
                      <span className="font-mono text-[#e8ecf2]">{selectedMat.roughness.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0.04}
                      max={1}
                      step={0.02}
                      value={selectedMat.roughness}
                      onChange={(e) => onUpdateMaterial({ roughness: parseFloat(e.target.value) })}
                      className="w-full accent-[#f08c2e]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <div className="flex justify-between text-xs text-[#96a0b0] tabular-nums">
                      <span>Optical Transmission</span>
                      <span className="font-mono text-[#e8ecf2]">{selectedMat.transmission.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={0.95}
                      step={0.05}
                      value={selectedMat.transmission}
                      onChange={(e) => onUpdateMaterial({ transmission: parseFloat(e.target.value) })}
                      className="w-full accent-[#f08c2e]"
                    />
                  </label>
                </div>
              </section>
            )}
          </>
        )}

        {/* ======================= SCRIPT TAB ======================= */}
        {tab === 'script' && (
          <>
            <section className="space-y-2">
              <label className="block text-xs font-semibold text-[#96a0b0]">Parametric Assembly Preset</label>
              <select
                value={activePresetId}
                onChange={(e) => onSelectPreset(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded bg-[#12151b] border border-white/10 text-[#e8ecf2] focus:outline-none focus:border-[#f08c2e]"
              >
                {PRESET_SCRIPTS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </section>

            <section className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#96a0b0]">Pipeline DSL</span>
                <div className="flex items-center gap-3">
                  <select
                    value={unit}
                    onChange={(e) => onUnitChange(e.target.value as UnitId)}
                    className="px-2 py-1 text-xs rounded bg-[#12151b] border border-white/10 text-[#e8ecf2] font-mono"
                  >
                    {Object.values(UNITS).map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.symbol}
                      </option>
                    ))}
                  </select>
                  <label className="inline-flex items-center gap-1.5 text-xs text-[#96a0b0] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={strictManifold}
                      onChange={onToggleStrictManifold}
                      className="accent-[#f08c2e]"
                    />
                    Strict Manifold
                  </label>
                </div>
              </div>

              <textarea
                value={scriptCode}
                onChange={(e) => onScriptChange(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault();
                    onRunScript();
                  }
                }}
                spellCheck={false}
                rows={18}
                className="code-editor w-full p-3 text-xs leading-relaxed rounded bg-[#0f1217] border border-white/10 text-[#dce3ee] focus:outline-none focus:border-[#f08c2e] resize-y"
              />

              <div className="flex items-center justify-between gap-2">
                <button
                  onClick={onRunScript}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded bg-[#f08c2e] text-[#111317] hover:bg-[#ff9f43] transition-colors whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" />
                  Run Script
                </button>
                <span className="text-[11px] text-[#7b8494] font-mono">Ctrl+Enter</span>
              </div>

              <div className="p-2.5 rounded bg-[#12151b] border border-white/8 text-xs font-mono">
                <div className={evalStatus.ok ? 'text-[#5cc489]' : 'text-[#e05555]'}>
                  {evalStatus.telemetry}
                </div>
                {evalStatus.error && (
                  <div className="text-[#f28b82] mt-1 break-words">{evalStatus.error}</div>
                )}
              </div>
            </section>

            {/* CoW Checkpoints */}
            <section className="space-y-2.5 pt-2 border-t border-white/8">
              <h3 className="text-xs font-semibold text-[#96a0b0]">Scene Checkpoints</h3>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={ckptInput}
                  onChange={(e) => setCkptInput(e.target.value)}
                  placeholder="Checkpoint name"
                  className="flex-1 px-2.5 py-1.5 text-xs rounded bg-[#12151b] border border-white/10 text-[#e8ecf2]"
                />
                <button
                  onClick={() => ckptInput.trim() && onSaveCheckpoint(ckptInput.trim())}
                  className="px-3 py-1.5 text-xs font-medium rounded bg-[#1d222b] text-[#e8ecf2] hover:bg-[#272d39] whitespace-nowrap"
                >
                  Save
                </button>
              </div>
              {checkpointTags.length > 0 && (
                <div className="space-y-1">
                  {checkpointTags.map((tag) => (
                    <div key={tag} className="flex items-center justify-between text-xs py-1 px-2 rounded bg-[#12151b]">
                      <span className="font-mono text-[#c9d1dd]">{tag}</span>
                      <button
                        onClick={() => onRestoreCheckpoint(tag)}
                        className="text-[#f08c2e] hover:text-[#ffab5c] text-xs"
                      >
                        Restore
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}

        {/* ======================= INSPECT TAB ======================= */}
        {tab === 'inspect' && (
          <>
            {/* WebAssembly & Hardware Acceleration Runtime */}
            <section className="space-y-2">
              <h3 className="text-xs font-semibold text-[#96a0b0]">WebAssembly & Hardware Runtime</h3>
              <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs p-3 rounded bg-[#12151b] border border-white/8 tabular-nums">
                <div>
                  <div className="text-[#7b8494]">WASM Binary</div>
                  <div className="font-mono text-[#e8ecf2] mt-0.5">
                    {wasmStats.loaded ? `${(wasmStats.binaryBytes / 1024).toFixed(2)} KB (.wasm)` : 'Loading...'}
                  </div>
                </div>
                <div>
                  <div className="text-[#7b8494]">Linear Memory</div>
                  <div className="font-mono text-[#e8ecf2] mt-0.5">
                    {(wasmStats.memoryBytes / (1024 * 1024)).toFixed(1)} MB / 68 MB
                  </div>
                </div>
                <div>
                  <div className="text-[#7b8494]">WASM Kernel Calls</div>
                  <div className="font-mono text-[#e8ecf2] mt-0.5">
                    {wasmStats.totalCalls} ({wasmStats.cumulativeMs.toFixed(2)} ms)
                  </div>
                </div>
                <div>
                  <div className="text-[#7b8494]">3D Renderer</div>
                  <div className="font-mono text-[#e8ecf2] mt-0.5 truncate" title={gpuInfo.renderer}>
                    {gpuInfo.webgl2 ? 'WebGL2' : 'WebGL'} · {gpuInfo.isSoftwareGl ? 'Software' : 'GPU Accel'}
                  </div>
                </div>
                <div className="col-span-2 pt-1 border-t border-white/6">
                  <div className="text-[#7b8494]">GPU Device</div>
                  <div className="font-mono text-[11px] text-[#c9d1dd] truncate mt-0.5" title={gpuInfo.renderer}>
                    {gpuInfo.renderer}
                  </div>
                </div>
              </div>
            </section>

            {/* Topological Invariants */}
            {selectedPart && (
              <section className="space-y-2 pt-2 border-t border-white/8">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-[#96a0b0]">Topology: {selectedPart.name}</h3>
                  <span className={`text-xs font-mono ${selectedPart.invariants.watertight ? 'text-[#5cc489]' : 'text-[#e05555]'}`}>
                    {selectedPart.invariants.watertight ? 'Watertight' : 'Non-Manifold'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs font-mono tabular-nums p-3 rounded bg-[#12151b] border border-white/8">
                  <div className="flex justify-between"><span className="text-[#7b8494]">Verts</span><span>{selectedPart.invariants.vertCount}</span></div>
                  <div className="flex justify-between"><span className="text-[#7b8494]">Faces</span><span>{selectedPart.invariants.faceCount}</span></div>
                  <div className="flex justify-between"><span className="text-[#7b8494]">Tris</span><span>{selectedPart.invariants.triCount}</span></div>
                  <div className="flex justify-between"><span className="text-[#7b8494]">Edges</span><span>{selectedPart.invariants.edgeCount}</span></div>
                  <div className="flex justify-between"><span className="text-[#7b8494]">Open</span><span>{selectedPart.invariants.boundaryEdges}</span></div>
                  <div className="flex justify-between"><span className="text-[#7b8494]">NM Edge</span><span>{selectedPart.invariants.nonManifoldEdges}</span></div>
                  <div className="flex justify-between"><span className="text-[#7b8494]">Pinch V</span><span>{selectedPart.invariants.nonManifoldVerts}</span></div>
                  <div className="flex justify-between"><span className="text-[#7b8494]">Genus</span><span>{selectedPart.invariants.genus}</span></div>
                  <div className="flex justify-between"><span className="text-[#7b8494]">Euler χ</span><span>{selectedPart.invariants.euler}</span></div>
                  <div className="flex justify-between"><span className="text-[#7b8494]">Shells</span><span>{selectedPart.invariants.components}</span></div>
                  <div className="col-span-2 flex justify-between pt-1 border-t border-white/6">
                    <span className="text-[#7b8494]">Signed Volume</span>
                    <span>{selectedPart.invariants.signedVolume.toFixed(2)} {unit}³</span>
                  </div>
                  <div className="col-span-2 flex justify-between">
                    <span className="text-[#7b8494]">Surface Area</span>
                    <span>{selectedPart.invariants.surfaceArea.toFixed(2)} {unit}²</span>
                  </div>
                  <div className="col-span-2 flex justify-between">
                    <span className="text-[#7b8494]">Compactness</span>
                    <span>{selectedPart.invariants.compactness.toFixed(5)}</span>
                  </div>
                </div>
              </section>
            )}

            {/* Compiled CAD Features */}
            {selectedFeatures && (
              <section className="space-y-2 pt-2 border-t border-white/8">
                <h3 className="text-xs font-semibold text-[#96a0b0]">Compiled CAD Features</h3>
                <div className="text-xs space-y-2 p-3 rounded bg-[#12151b] border border-white/8 tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-[#7b8494]">Mirror Symmetry</span>
                    <span className="font-mono text-[#e8ecf2]">
                      X:{selectedFeatures.symmetry.x ? 'Yes' : 'No'} · Y:{selectedFeatures.symmetry.y ? 'Yes' : 'No'} · Z:{selectedFeatures.symmetry.z ? 'Yes' : 'No'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#7b8494]">Wall Thickness (min / med)</span>
                    <span className="font-mono text-[#e8ecf2]">
                      {selectedFeatures.wallThickness.min.toFixed(2)} / {selectedFeatures.wallThickness.median.toFixed(2)} {unit}
                    </span>
                  </div>
                  <div className="pt-1 border-t border-white/6">
                    <div className="text-[#7b8494] mb-1">Cylindrical Bores & Bosses ({selectedFeatures.cylinders.length})</div>
                    {selectedFeatures.cylinders.length === 0 ? (
                      <div className="text-[#697282]">No circular cylinders detected</div>
                    ) : (
                      selectedFeatures.cylinders.slice(0, 5).map((c, idx) => (
                        <div key={idx} className="flex justify-between font-mono text-[11px] py-0.5 text-[#c9d1dd]">
                          <span>{c.kind === 'bore' ? 'Bore' : 'Boss'} R={c.radius.toFixed(2)} {unit}</span>
                          <span className="text-[#7b8494]">H={c.height.toFixed(1)} · {c.sweepDeg.toFixed(0)}°</span>
                        </div>
                      ))
                    )}
                  </div>
                  <div className="pt-1 border-t border-white/6">
                    <div className="text-[#7b8494] mb-1">Major Planes ({selectedFeatures.planes.length})</div>
                    {selectedFeatures.planes.slice(0, 4).map((pl, idx) => (
                      <div key={idx} className="flex justify-between font-mono text-[11px] py-0.5 text-[#c9d1dd]">
                        <span>{pl.label}</span>
                        <span className="text-[#7b8494]">{pl.area.toFixed(1)} {unit}²</span>
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            )}

            {/* Lint & Assembly Contacts */}
            <section className="space-y-2 pt-2 border-t border-white/8">
              <h3 className="text-xs font-semibold text-[#96a0b0]">
                Assembly Audit ({auditResult.findings.length} findings · {totalFaces} faces)
              </h3>
              {auditResult.findings.length === 0 ? (
                <p className="text-xs text-[#5cc489]">All solids clean and contact-verified.</p>
              ) : (
                <div className="space-y-1.5">
                  {auditResult.findings.slice(0, 8).map((f, idx) => (
                    <div key={idx} className="p-2 rounded bg-[#12151b] border border-white/8 text-xs">
                      <div className="flex justify-between font-mono">
                        <span className="text-[#e8ecf2]">{f.part}</span>
                        <span className={f.severity === 'error' ? 'text-[#e05555]' : 'text-[#e6a23c]'}>{f.code}</span>
                      </div>
                      <p className="text-[#8f99a8] mt-0.5">{f.message}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}

        {/* ======================= PRINT DFM TAB ======================= */}
        {tab === 'dfm' && (
          <>
            <section className="space-y-2.5">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-[#96a0b0]">Target Printer (18 Profiles)</label>
                <select
                  value={printerId}
                  onChange={(e) => onPrinterChange(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs rounded bg-[#12151b] border border-white/10 text-[#e8ecf2]"
                >
                  {PRINTER_PROFILES.map((pr) => (
                    <option key={pr.id} value={pr.id}>
                      {pr.name} ({pr.tech} · {pr.buildMm.join('×')}mm)
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold text-[#96a0b0]">Filament / Resin (9 Profiles)</label>
                <select
                  value={materialId}
                  onChange={(e) => onMaterialChange(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs rounded bg-[#12151b] border border-white/10 text-[#e8ecf2]"
                >
                  {MATERIAL_PROFILES.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.tech})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  onClick={onAutoOrient}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded bg-[#f08c2e] text-[#111317] hover:bg-[#ff9f43] transition-colors whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Auto-Orient
                </button>
                <button
                  onClick={onToggleHeatmap}
                  className={`px-3 py-2 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                    heatmapActive
                      ? 'bg-[#2a241c] border-[#f08c2e] text-[#f08c2e]'
                      : 'bg-[#1d222b] border-white/10 text-[#d4dce8] hover:text-white'
                  }`}
                >
                  {heatmapActive ? 'Hide Heatmap' : 'Show Heatmap'}
                </button>
              </div>
            </section>

            {dfmReport && (
              <>
                <section className="p-3 rounded bg-[#12151b] border border-white/8 space-y-2 tabular-nums">
                  <div className="flex items-baseline justify-between">
                    <span className="text-xs font-semibold text-[#e8ecf2]">{dfmReport.partName}</span>
                    <span
                      className={`text-xs font-mono font-semibold ${
                        dfmReport.overall === 'PASS'
                          ? 'text-[#5cc489]'
                          : dfmReport.overall === 'WARN'
                            ? 'text-[#e6a23c]'
                            : 'text-[#e05555]'
                      }`}
                    >
                      {dfmReport.overall} · {dfmReport.score}/100
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[11px] font-mono text-[#96a0b0]">
                    <div>Bed Area: {dfmReport.bedContactAreaMm2.toFixed(0)} mm²</div>
                    <div>Overhang: {dfmReport.overhangAreaMm2.toFixed(1)} mm²</div>
                    <div>Est. Mass: {dfmReport.estimatedMassG.toFixed(1)} g</div>
                    <div>Est. Time: {dfmReport.estimatedTimeMin} min</div>
                  </div>
                </section>

                <section className="space-y-1.5">
                  <h3 className="text-xs font-semibold text-[#96a0b0]">9-Point Manufacturability Checks</h3>
                  <div className="divide-y divide-white/6 border border-white/8 rounded bg-[#12151b]">
                    {dfmReport.checks.map((ch) => (
                      <div key={ch.id} className="px-3 py-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-[#e8ecf2]">{ch.name}</span>
                          <span
                            className={`font-mono text-[11px] font-semibold shrink-0 ${
                              ch.status === 'PASS'
                                ? 'text-[#5cc489]'
                                : ch.status === 'WARN'
                                  ? 'text-[#e6a23c]'
                                  : 'text-[#e05555]'
                            }`}
                          >
                            {ch.status}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#8f99a8] mt-0.5">{ch.summary}</p>
                      </div>
                    ))}
                  </div>
                </section>

                <section className="space-y-1.5 pt-2 border-t border-white/8">
                  <h3 className="text-xs font-semibold text-[#96a0b0]">Heat-Set Brass Insert Specs (M2–M5)</h3>
                  <div className="border border-white/8 rounded bg-[#12151b] overflow-hidden">
                    <table className="w-full text-[11px] font-mono tabular-nums text-left">
                      <thead className="bg-white/[0.03] text-[#8f99a8]">
                        <tr>
                          <th className="px-2.5 py-1.5">Size</th>
                          <th className="px-2.5 py-1.5">Hole Ø</th>
                          <th className="px-2.5 py-1.5">Boss Ø</th>
                          <th className="px-2.5 py-1.5">Depth</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/6 text-[#c9d1dd]">
                        {HEAT_SET_INSERTS.map((ins) => (
                          <tr key={ins.size}>
                            <td className="px-2.5 py-1.5 font-semibold">{ins.size}</td>
                            <td className="px-2.5 py-1.5">{ins.holeDiameterMm.toFixed(1)}mm</td>
                            <td className="px-2.5 py-1.5">{ins.minBossDiameterMm.toFixed(1)}mm</td>
                            <td className="px-2.5 py-1.5">{ins.minDepthMm.toFixed(1)}mm</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              </>
            )}
          </>
        )}

        {/* ======================= BLUEPRINT TAB ======================= */}
        {tab === 'blueprint' && (
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs text-[#8f99a8]">
                1200×900 4-view orthographic + isometric vector drawing ({unit})
              </p>
              <button
                onClick={() =>
                  triggerFileDownload(
                    new Blob([blueprintSvg], { type: 'image/svg+xml;charset=utf-8' }),
                    `amrof_${activePresetId}_blueprint.svg`
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-[#f08c2e] text-[#111317] hover:bg-[#ff9f43] whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Download SVG
              </button>
            </div>
            <div
              className="w-full aspect-[4/3] rounded border border-white/10 overflow-hidden bg-[#0f1217]"
              dangerouslySetInnerHTML={{ __html: blueprintSvg }}
            />
          </section>
        )}
      </div>
    </aside>
  );
}
