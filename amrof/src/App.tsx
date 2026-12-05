import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Grid3x3,
  Layers,
  MousePointer2,
  Move,
  RotateCw,
  Scaling,
  Undo2,
} from 'lucide-react';
import type { CachedPart, SceneSnapshot, UnitId, WasmRuntimeStats } from './kernel/types';
import { wasmKernel } from './kernel/wasmBridge';
import { evaluateScript, PRESET_SCRIPTS } from './kernel/dsl';
import {
  autoOrientPart,
  runDfmAudit,
  runSceneAudit,
} from './kernel/featuresAndDfm';
import { createCachedPart } from './kernel/topology';
import { booleanOp } from './kernel/csg';
import {
  makeBox,
  makeCylinder,
  makePipe,
  makeSphere,
  makeSpurGear,
  makeText3D,
  makeThread,
  makeTorus,
  makeTube,
} from './kernel/primitives';
import {
  bevelEdges,
  bisectMesh,
  deformMesh,
  extrudeFaces,
  groundZ0,
  insetFaces,
  setMaterial,
  smoothMesh,
  solidifyMesh,
  subdivideCatmullClark,
  transformMesh,
  voxelRemesh,
} from './kernel/modifiers';
import { hexToSrgb } from './kernel/math';
import { importGlb, importObj, importStl } from './kernel/ioAndDrafting';
import {
  CameraPreset,
  GizmoMode,
  ShadingMode,
  Viewport3D,
  Viewport3DHandle,
} from './components/Viewport3D';
import { WorkbenchDrawer, WorkbenchTab } from './components/WorkbenchDrawer';
import { ExportModal } from './components/ExportModal';

export default function App() {
  const viewportRef = useRef<Viewport3DHandle | null>(null);

  // Scene & CoW transaction state
  const [activePresetId, setActivePresetId] = useState<string>(PRESET_SCRIPTS[0].id);
  const [scriptCode, setScriptCode] = useState<string>(PRESET_SCRIPTS[0].code);
  const [unit, setUnit] = useState<UnitId>(PRESET_SCRIPTS[0].unit);
  const [strictManifold, setStrictManifold] = useState<boolean>(false);
  const [partsMap, setPartsMap] = useState<Map<string, CachedPart>>(() => new Map());
  const [selectedPartName, setSelectedPartName] = useState<string | null>(null);
  const [undoStack, setUndoStack] = useState<SceneSnapshot[]>([]);
  const [checkpoints, setCheckpoints] = useState<Map<string, SceneSnapshot>>(() => new Map());
  const [revision, setRevision] = useState<number>(1);
  const [evalStatus, setEvalStatus] = useState<{ ok: boolean; telemetry: string; error?: string }>({
    ok: true,
    telemetry: 'Initializing WebAssembly kernel...',
  });

  // WASM & GPU runtime stats
  const [wasmStats, setWasmStats] = useState<WasmRuntimeStats>(() => wasmKernel.getStats());

  // Studio UI & Viewport controls
  const [activeTab, setActiveTab] = useState<WorkbenchTab | null>(null);
  const [dockExpanded, setDockExpanded] = useState<boolean>(true);
  const [exportOpen, setExportOpen] = useState<boolean>(false);
  const [shadingMode, setShadingMode] = useState<ShadingMode>('pbr');
  const [showEdges, setShowEdges] = useState<boolean>(true);
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [explodeFactor, setExplodeFactor] = useState<number>(0);
  const [gizmoMode, setGizmoMode] = useState<GizmoMode>('select');

  // 3D Print DFM config
  const [printerId, setPrinterId] = useState<string>('bambu_x1c');
  const [materialId, setMaterialId] = useState<string>('PLA');

  const partsList = useMemo(() => Array.from(partsMap.values()), [partsMap]);

  const pushUndoSnapshot = useCallback(
    (currentParts: Map<string, CachedPart>, currentUnit: UnitId, rev: number) => {
      const snap: SceneSnapshot = {
        tag: `rev_${rev}`,
        timestamp: Date.now(),
        parts: new Map(currentParts),
        scalars: new Map(),
        unit: currentUnit,
        revision: rev,
      };
      setUndoStack((prev) => [...prev.slice(-63), snap]);
    },
    []
  );

  const runDsl = useCallback(
    (code: string, targetUnit: UnitId, strict: boolean, recordUndo = true) => {
      if (recordUndo && partsMap.size > 0) {
        pushUndoSnapshot(partsMap, unit, revision);
      }
      const res = evaluateScript(code, targetUnit, strict);
      setWasmStats(wasmKernel.getStats());
      if (res.ok) {
        setPartsMap(res.parts);
        setUnit(res.unit);
        setRevision((r) => r + 1);
        setEvalStatus({ ok: true, telemetry: res.telemetryLine });
        const names = Array.from(res.parts.keys());
        setSelectedPartName((prev) => (prev && res.parts.has(prev) ? prev : names[0] ?? null));
      } else {
        setEvalStatus({ ok: false, telemetry: res.telemetryLine, error: res.error });
      }
    },
    [partsMap, unit, revision, pushUndoSnapshot]
  );

  // Boot real WebAssembly kernel (/wasm/amrof_kernel.wasm) and evaluate initial preset
  useEffect(() => {
    let cancelled = false;
    wasmKernel.init().then(() => {
      if (cancelled) return;
      const preset = PRESET_SCRIPTS[0];
      const res = evaluateScript(preset.code, preset.unit, false);
      setWasmStats(wasmKernel.getStats());
      if (res.ok) {
        setPartsMap(res.parts);
        setUnit(res.unit);
        setEvalStatus({ ok: true, telemetry: res.telemetryLine });
        const first = Array.from(res.parts.keys())[0] ?? null;
        setSelectedPartName(first);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Keyboard shortcuts: H dock toggle, G/R/S gizmo, Esc select, Ctrl+Z undo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'h' || e.key === 'H') setDockExpanded((v) => !v);
      else if (e.key === 'g' || e.key === 'G') setGizmoMode('translate');
      else if (e.key === 'r' || e.key === 'R') setGizmoMode('rotate');
      else if (e.key === 's' || e.key === 'S') setGizmoMode('scale');
      else if (e.key === 'Escape') setGizmoMode('select');
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        handleUndo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleSelectPreset = useCallback(
    (presetId: string) => {
      const preset = PRESET_SCRIPTS.find((p) => p.id === presetId);
      if (!preset) return;
      setActivePresetId(presetId);
      setScriptCode(preset.code);
      setExplodeFactor(0);
      runDsl(preset.code, preset.unit, strictManifold, true);
      setTimeout(() => viewportRef.current?.setCameraPreset('iso'), 30);
    },
    [runDsl, strictManifold]
  );

  const mutateSelectedPart = useCallback(
    (updater: (part: CachedPart) => CachedPart) => {
      const targetName = selectedPartName ?? partsList[0]?.name;
      if (!targetName) return;
      const existing = partsMap.get(targetName);
      if (!existing) return;
      pushUndoSnapshot(partsMap, unit, revision);
      const updated = updater(existing);
      const next = new Map(partsMap);
      next.set(targetName, updated);
      setPartsMap(next);
      setRevision((r) => r + 1);
      setWasmStats(wasmKernel.getStats());
    },
    [selectedPartName, partsList, partsMap, unit, revision, pushUndoSnapshot]
  );

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setPartsMap(new Map(last.parts));
      setUnit(last.unit);
      setRevision((r) => r + 1);
      return prev.slice(0, -1);
    });
  }, []);

  const handleAddPrimitive = useCallback(
    (kind: string) => {
      pushUndoSnapshot(partsMap, unit, revision);
      let mesh;
      if (kind === 'box') mesh = makeBox(24, 24, 24);
      else if (kind === 'cylinder') mesh = makeCylinder(12, 26, 36);
      else if (kind === 'sphere') mesh = makeSphere(14, 32, 18);
      else if (kind === 'torus') mesh = makeTorus(18, 5, 36, 18);
      else if (kind === 'pipe') mesh = makePipe(16, 11, 24, 36);
      else if (kind === 'gear') mesh = makeSpurGear(18, 1.8, 10, 20, 5.5);
      else if (kind === 'thread') mesh = makeThread(8, 2.5, 6, 0.9, 32);
      else if (kind === 'text3d') mesh = makeText3D('AMROF', 14, 3.5);
      else {
        const pts = Array.from({ length: 16 }, (_, i) => {
          const a = (Math.PI * i) / 15;
          return { x: 20 * Math.cos(a), y: 0, z: 20 * Math.sin(a) };
        });
        mesh = makeTube(pts, 4.5, 20, false);
      }

      // Offset slightly so new solid doesn't sit directly inside existing parts
      const offset = (partsMap.size % 5) * 14;
      mesh = groundZ0(transformMesh(mesh, { tx: offset, ty: 0, tz: 0 }));

      let idx = 1;
      while (partsMap.has(`${kind}_${idx}`)) idx++;
      const name = `${kind}_${idx}`;
      const next = new Map(partsMap);
      next.set(name, createCachedPart(name, mesh));
      setPartsMap(next);
      setSelectedPartName(name);
      setRevision((r) => r + 1);
      setWasmStats(wasmKernel.getStats());
    },
    [partsMap, unit, revision, pushUndoSnapshot]
  );

  const handleApplyModifier = useCallback(
    (op: string) => {
      mutateSelectedPart((part) => {
        let nextMesh = part.mesh;
        if (op === 'bevel') nextMesh = bevelEdges(nextMesh, 1.4, 1);
        else if (op === 'subdiv') nextMesh = subdivideCatmullClark(nextMesh, 1, 55);
        else if (op === 'inset_top') nextMesh = insetFaces(nextMesh, 'top', 2.2);
        else if (op === 'extrude_top') nextMesh = extrudeFaces(nextMesh, 'top', 6.0);
        else if (op === 'twist') nextMesh = deformMesh(nextMesh, 'twist', 35);
        else if (op === 'taper') nextMesh = deformMesh(nextMesh, 'taper', -0.25);
        else if (op === 'bend') nextMesh = deformMesh(nextMesh, 'bend', 30);
        else if (op === 'smooth') nextMesh = smoothMesh(nextMesh, 2);
        else if (op === 'solidify') nextMesh = solidifyMesh(nextMesh, 1.6);
        else if (op === 'bisect') {
          const midZ = (part.invariants.bbox.min.z + part.invariants.bbox.max.z) * 0.5;
          nextMesh = bisectMesh(nextMesh, { x: 0, y: 0, z: 1 }, midZ);
        } else if (op === 'remesh') nextMesh = voxelRemesh(nextMesh, 20);
        else if (op === 'z0') nextMesh = groundZ0(nextMesh);
        return createCachedPart(part.name, nextMesh, part.group, part.visible);
      });
    },
    [mutateSelectedPart]
  );

  const handleApplyBoolean = useCallback(
    (op: 'union' | 'difference' | 'intersect', targetName: string) => {
      const selName = selectedPartName ?? partsList[0]?.name;
      if (!selName) return;
      const partA = partsMap.get(selName);
      const partB = partsMap.get(targetName);
      if (!partA || !partB) return;

      pushUndoSnapshot(partsMap, unit, revision);
      const resultMesh = booleanOp(partA.mesh, partB.mesh, op);
      const next = new Map(partsMap);
      next.set(selName, createCachedPart(selName, resultMesh, partA.group, partA.visible));
      next.delete(targetName);
      setPartsMap(next);
      setRevision((r) => r + 1);
      setWasmStats(wasmKernel.getStats());
    },
    [selectedPartName, partsList, partsMap, unit, revision, pushUndoSnapshot]
  );

  const handleUpdateMaterial = useCallback(
    (patch: { colorHex?: string; metallic?: number; roughness?: number; transmission?: number }) => {
      mutateSelectedPart((part) => {
        const cur = part.mesh.materials[0];
        const rgb = patch.colorHex ? hexToSrgb(patch.colorHex) : null;
        const nextMesh = setMaterial(part.mesh, {
          ...(rgb ? { colorSrgb: [rgb[0], rgb[1], rgb[2], cur?.colorSrgb[3] ?? 1] as [number, number, number, number] } : {}),
          ...(patch.metallic !== undefined ? { metallic: patch.metallic } : {}),
          ...(patch.roughness !== undefined ? { roughness: patch.roughness } : {}),
          ...(patch.transmission !== undefined ? { transmission: patch.transmission } : {}),
        });
        return { ...part, mesh: nextMesh };
      });
    },
    [mutateSelectedPart]
  );

  const handleTransformCommit = useCallback(
    (
      partName: string,
      delta: { tx: number; ty: number; tz: number; rx: number; ry: number; rz: number; sx: number; sy: number; sz: number }
    ) => {
      const part = partsMap.get(partName);
      if (!part) return;
      pushUndoSnapshot(partsMap, unit, revision);
      const updatedMesh = transformMesh(part.mesh, delta);
      const next = new Map(partsMap);
      next.set(partName, createCachedPart(partName, updatedMesh, part.group, part.visible));
      setPartsMap(next);
      setRevision((r) => r + 1);
      setWasmStats(wasmKernel.getStats());
    },
    [partsMap, unit, revision, pushUndoSnapshot]
  );

  const handleImportFile = useCallback(
    async (file: File) => {
      try {
        const lower = file.name.toLowerCase();
        let mesh;
        if (lower.endsWith('.obj')) {
          mesh = importObj(await file.text());
        } else if (lower.endsWith('.stl')) {
          mesh = importStl(await file.arrayBuffer());
        } else if (lower.endsWith('.glb')) {
          mesh = importGlb(await file.arrayBuffer(), unit);
        } else {
          return;
        }
        pushUndoSnapshot(partsMap, unit, revision);
        const cleanName = file.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_]/g, '_') || 'imported_mesh';
        const next = new Map(partsMap);
        next.set(cleanName, createCachedPart(cleanName, groundZ0(mesh)));
        setPartsMap(next);
        setSelectedPartName(cleanName);
        setRevision((r) => r + 1);
        setWasmStats(wasmKernel.getStats());
        setTimeout(() => viewportRef.current?.setCameraPreset('iso'), 30);
      } catch (err) {
        setEvalStatus({
          ok: false,
          telemetry: 'Import failed',
          error: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [partsMap, unit, revision, pushUndoSnapshot]
  );

  // Lazy scene audit (only when Inspect tab open)
  const auditResult = useMemo(() => {
    if (activeTab !== 'inspect') return { findings: [], contacts: [] };
    return runSceneAudit(partsList, false);
  }, [activeTab, partsList]);

  // Live WASM DFM report for selected part (when DFM tab or Heatmap shading is active)
  const selectedPartObj = useMemo(
    () => (selectedPartName ? partsMap.get(selectedPartName) : partsList[0]) ?? null,
    [selectedPartName, partsMap, partsList]
  );

  const dfmReport = useMemo(() => {
    if ((activeTab !== 'dfm' && shadingMode !== 'heatmap') || !selectedPartObj) return null;
    const rep = runDfmAudit(selectedPartObj, printerId, materialId, unit, partsList);
    return rep;
  }, [activeTab, shadingMode, selectedPartObj, printerId, materialId, unit, partsList]);

  const handleAutoOrient = useCallback(() => {
    if (!selectedPartObj) return;
    pushUndoSnapshot(partsMap, unit, revision);
    const { mesh } = autoOrientPart(selectedPartObj, printerId, materialId, unit);
    const next = new Map(partsMap);
    next.set(selectedPartObj.name, createCachedPart(selectedPartObj.name, mesh, selectedPartObj.group, selectedPartObj.visible));
    setPartsMap(next);
    setRevision((r) => r + 1);
    setWasmStats(wasmKernel.getStats());
  }, [selectedPartObj, partsMap, unit, revision, printerId, materialId, pushUndoSnapshot]);

  const activePresetName = PRESET_SCRIPTS.find((p) => p.id === activePresetId)?.name ?? 'AMROF Assembly';
  const gpuInfo = viewportRef.current?.getGpuInfo() ?? {
    renderer: 'WebGL2 Hardware Accelerated',
    isSoftwareGl: false,
    webgl2: true,
  };

  const navItems: { id: WorkbenchTab; label: string }[] = [
    { id: 'model', label: 'Model' },
    { id: 'script', label: 'Script' },
    { id: 'inspect', label: 'Inspect' },
    { id: 'dfm', label: 'Print DFM' },
    { id: 'blueprint', label: 'Blueprint' },
  ];

  return (
    <div className="w-screen h-screen flex flex-col bg-[#111317] text-[#e8ecf2] overflow-hidden">
      {/* Strict 3-Zone Top Bar Contract: Brand — 5 single-line nav links — 1 primary action */}
      <header className="h-12 shrink-0 flex items-center justify-between gap-8 px-5 bg-[#15181f] border-b border-white/8 z-30">
        {/* Zone 1: Single-element brand wordmark */}
        <button
          onClick={() => setActiveTab(null)}
          className="text-base font-bold tracking-tight text-[#e8ecf2] hover:text-white transition-colors whitespace-nowrap shrink-0"
        >
          AMROF
        </button>

        {/* Zone 2: 5 clean single-line navigation links */}
        <nav className="flex items-center gap-6 overflow-x-auto">
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab((prev) => (prev === item.id ? null : item.id))}
                className={`relative py-3 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isActive ? 'text-[#f08c2e]' : 'text-[#9aa4b4] hover:text-[#e8ecf2]'
                }`}
              >
                {item.label}
                {isActive && (
                  <span className="absolute left-0 right-0 bottom-0 h-[2px] bg-[#f08c2e]" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single primary action */}
        <div className="shrink-0">
          <button
            onClick={() => setExportOpen(true)}
            className="px-4 py-1.5 text-xs font-semibold rounded bg-[#f08c2e] text-[#111317] hover:bg-[#ff9f43] transition-colors whitespace-nowrap shrink-0"
          >
            Export
          </button>
        </div>
      </header>

      {/* Main Studio Workspace: Optional Docked Workbench Drawer + Full Hardware 3D Viewport */}
      <div className="flex-1 flex min-h-0 relative overflow-hidden">
        {activeTab && (
          <WorkbenchDrawer
            tab={activeTab}
            onClose={() => setActiveTab(null)}
            parts={partsList}
            selectedPartName={selectedPartName}
            onSelectPart={setSelectedPartName}
            onToggleVisibility={(name) => {
              const p = partsMap.get(name);
              if (!p) return;
              const next = new Map(partsMap);
              next.set(name, { ...p, visible: !p.visible });
              setPartsMap(next);
            }}
            onDeletePart={(name) => {
              pushUndoSnapshot(partsMap, unit, revision);
              const next = new Map(partsMap);
              next.delete(name);
              setPartsMap(next);
              if (selectedPartName === name) setSelectedPartName(Array.from(next.keys())[0] ?? null);
            }}
            onAddPrimitive={handleAddPrimitive}
            onApplyModifier={handleApplyModifier}
            onApplyBoolean={handleApplyBoolean}
            onUpdateMaterial={handleUpdateMaterial}
            onImportFile={handleImportFile}
            scriptCode={scriptCode}
            onScriptChange={setScriptCode}
            onRunScript={() => runDsl(scriptCode, unit, strictManifold, true)}
            onSelectPreset={handleSelectPreset}
            activePresetId={activePresetId}
            strictManifold={strictManifold}
            onToggleStrictManifold={() => setStrictManifold((v) => !v)}
            unit={unit}
            onUnitChange={setUnit}
            evalStatus={evalStatus}
            checkpointTags={Array.from(checkpoints.keys())}
            onSaveCheckpoint={(tag) => {
              const next = new Map(checkpoints);
              next.set(tag, {
                tag,
                timestamp: Date.now(),
                parts: new Map(partsMap),
                scalars: new Map(),
                unit,
                revision,
              });
              setCheckpoints(next);
            }}
            onRestoreCheckpoint={(tag) => {
              const snap = checkpoints.get(tag);
              if (!snap) return;
              pushUndoSnapshot(partsMap, unit, revision);
              setPartsMap(new Map(snap.parts));
              setUnit(snap.unit);
              setRevision((r) => r + 1);
            }}
            auditResult={auditResult}
            wasmStats={wasmStats}
            gpuInfo={gpuInfo}
            printerId={printerId}
            onPrinterChange={setPrinterId}
            materialId={materialId}
            onMaterialChange={setMaterialId}
            dfmReport={dfmReport}
            onAutoOrient={handleAutoOrient}
            heatmapActive={shadingMode === 'heatmap'}
            onToggleHeatmap={() => setShadingMode((m) => (m === 'heatmap' ? 'pbr' : 'heatmap'))}
          />
        )}

        {/* Full-Bleed Hardware-Accelerated 3D Viewport */}
        <main className="flex-1 min-w-0 relative h-full overflow-hidden">
          <Viewport3D
            ref={viewportRef}
            parts={partsList}
            selectedPartName={selectedPartName}
            onSelectPart={setSelectedPartName}
            shadingMode={shadingMode}
            showEdges={showEdges}
            showGrid={showGrid}
            explodeFactor={explodeFactor}
            gizmoMode={gizmoMode}
            dfmReport={dfmReport}
            onTransformCommit={handleTransformCommit}
          />

          {/* Quiet Top-Left Viewport Title & Unboxed Quantitative Readout */}
          <div className="pointer-events-none absolute top-4 left-5 z-10 select-none">
            <h1 className="text-sm font-semibold text-[#e8ecf2] tracking-tight">
              {activePresetName}
            </h1>
            <div className="flex items-center gap-2 text-xs text-[#96a0b0] mt-0.5 font-mono tabular-nums">
              <span>{partsList.length} parts</span>
              <span aria-hidden="true">·</span>
              <span>{partsList.reduce((a, p) => a + p.invariants.triCount, 0).toLocaleString()} tris</span>
              <span aria-hidden="true">·</span>
              <span>
                {wasmStats.loaded ? `${(wasmStats.binaryBytes / 1024).toFixed(1)} KB .wasm` : 'WASM'}
              </span>
              {selectedPartName && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#f08c2e]">{selectedPartName}</span>
                </>
              )}
            </div>
          </div>

          {/* Unified Collapsible Bottom Studio Control Dock (Zero Viewport Occlusion, No backdrop-blur) */}
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center max-w-[96%]">
            <button
              onClick={() => setDockExpanded((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-medium text-[#b5bfce] bg-[#181c24] border border-white/10 border-b-0 rounded-t-md hover:text-white transition-colors whitespace-nowrap"
            >
              {dockExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
              {dockExpanded ? 'Hide Controls' : 'Show Controls'}
            </button>

            {dockExpanded && (
              <div className="flex items-center gap-3 px-3.5 py-2 rounded-lg bg-[#181c24] border border-white/10 shadow-2xl overflow-x-auto max-w-full">
                {/* Assembly Preset Picker */}
                <select
                  value={activePresetId}
                  onChange={(e) => handleSelectPreset(e.target.value)}
                  aria-label="Select 3D assembly preset"
                  className="px-2.5 py-1.5 text-xs font-medium rounded bg-[#12151b] border border-white/10 text-[#e8ecf2] focus:outline-none focus:border-[#f08c2e] max-w-[185px] truncate"
                >
                  {PRESET_SCRIPTS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>

                <div className="w-px h-5 bg-white/10 shrink-0" />

                {/* Shading Mode Segmented Buttons */}
                <div className="flex items-center gap-0.5 p-0.5 rounded bg-[#12151b] shrink-0">
                  {(['pbr', 'clay', 'wireframe', 'heatmap'] as ShadingMode[]).map((mode) => (
                    <button
                      key={mode}
                      onClick={() => setShadingMode(mode)}
                      className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                        shadingMode === mode
                          ? 'bg-[#2a3140] text-[#f08c2e]'
                          : 'text-[#8f99a8] hover:text-[#e8ecf2]'
                      }`}
                    >
                      {mode === 'pbr' ? 'PBR' : mode === 'clay' ? 'Clay' : mode === 'wireframe' ? 'Wire' : 'DFM'}
                    </button>
                  ))}
                </div>

                <div className="w-px h-5 bg-white/10 shrink-0" />

                {/* Transform Gizmo Tools (Select, G, R, S) */}
                <div className="flex items-center gap-0.5 p-0.5 rounded bg-[#12151b] shrink-0">
                  {[
                    { id: 'select' as GizmoMode, icon: MousePointer2, label: 'Select (Esc)' },
                    { id: 'translate' as GizmoMode, icon: Move, label: 'Move (G)' },
                    { id: 'rotate' as GizmoMode, icon: RotateCw, label: 'Rotate (R)' },
                    { id: 'scale' as GizmoMode, icon: Scaling, label: 'Scale (S)' },
                  ].map((tool) => {
                    const Icon = tool.icon;
                    return (
                      <button
                        key={tool.id}
                        onClick={() => setGizmoMode(tool.id)}
                        title={tool.label}
                        aria-label={tool.label}
                        className={`p-1.5 rounded transition-colors ${
                          gizmoMode === tool.id
                            ? 'bg-[#2a3140] text-[#f08c2e]'
                            : 'text-[#8f99a8] hover:text-[#e8ecf2]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                      </button>
                    );
                  })}
                </div>

                <div className="w-px h-5 bg-white/10 shrink-0" />

                {/* Camera View Presets */}
                <div className="flex items-center gap-1 shrink-0">
                  {(['iso', 'front', 'right', 'top'] as CameraPreset[]).map((cam) => (
                    <button
                      key={cam}
                      onClick={() => viewportRef.current?.setCameraPreset(cam)}
                      className="px-2 py-1 text-xs font-medium text-[#96a0b0] hover:text-white hover:bg-white/6 rounded transition-colors capitalize whitespace-nowrap"
                    >
                      {cam}
                    </button>
                  ))}
                </div>

                <div className="w-px h-5 bg-white/10 shrink-0" />

                {/* Exploded View Slider */}
                <label className="flex items-center gap-2 shrink-0">
                  <span className="text-xs text-[#96a0b0] whitespace-nowrap">Explode</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={explodeFactor}
                    onChange={(e) => setExplodeFactor(parseFloat(e.target.value))}
                    className="w-20 accent-[#f08c2e]"
                  />
                </label>

                <div className="w-px h-5 bg-white/10 shrink-0" />

                {/* Edge Overlay, Grid & Undo */}
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => setShowEdges((v) => !v)}
                    title="Toggle CAD Feature Edges"
                    aria-label="Toggle CAD Feature Edges"
                    className={`p-1.5 rounded transition-colors ${
                      showEdges ? 'text-[#f08c2e] bg-[#2a3140]' : 'text-[#8f99a8] hover:text-white'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => setShowGrid((v) => !v)}
                    title="Toggle Floor Grid"
                    aria-label="Toggle Floor Grid"
                    className={`p-1.5 rounded transition-colors ${
                      showGrid ? 'text-[#f08c2e] bg-[#2a3140]' : 'text-[#8f99a8] hover:text-white'
                    }`}
                  >
                    <Grid3x3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={handleUndo}
                    disabled={undoStack.length === 0}
                    title="Undo (Ctrl+Z)"
                    aria-label="Undo"
                    className="p-1.5 rounded text-[#8f99a8] hover:text-white disabled:opacity-35 transition-colors"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </main>
      </div>

      <ExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        parts={partsList}
        unit={unit}
        presetName={activePresetName}
        onCapturePng={() => viewportRef.current?.capturePng() ?? null}
      />
    </div>
  );
}
