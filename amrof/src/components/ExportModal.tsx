import { Download, X } from 'lucide-react';
import type { CachedPart, UnitId } from '../kernel/types';
import {
  export3mf,
  exportGlb,
  exportObj,
  exportStep,
  exportStl,
  generateSvgBlueprint,
  triggerFileDownload,
} from '../kernel/ioAndDrafting';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  parts: CachedPart[];
  unit: UnitId;
  presetName: string;
  onCapturePng: () => string | null;
}

export function ExportModal({ open, onClose, parts, unit, presetName, onCapturePng }: ExportModalProps) {
  if (!open) return null;

  const slug = presetName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'amrof_scene';
  const visibleCount = parts.filter((p) => p.visible).length;

  const handleExport = (fmt: 'glb' | 'stl' | 'obj' | 'step' | '3mf' | 'svg' | 'png') => {
    if (fmt === 'glb') {
      const data = exportGlb(parts, unit);
      triggerFileDownload(new Blob([data as BlobPart], { type: 'model/gltf-binary' }), `${slug}.glb`);
    } else if (fmt === 'stl') {
      const data = exportStl(parts);
      triggerFileDownload(new Blob([data as BlobPart], { type: 'application/octet-stream' }), `${slug}.stl`);
    } else if (fmt === 'obj') {
      const text = exportObj(parts);
      triggerFileDownload(new Blob([text], { type: 'text/plain;charset=utf-8' }), `${slug}.obj`);
    } else if (fmt === 'step') {
      const text = exportStep(parts, unit);
      triggerFileDownload(new Blob([text], { type: 'application/step;charset=utf-8' }), `${slug}.step`);
    } else if (fmt === '3mf') {
      const data = export3mf(parts, unit);
      triggerFileDownload(new Blob([data as BlobPart], { type: 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml' }), `${slug}.3mf`);
    } else if (fmt === 'svg') {
      const svg = generateSvgBlueprint(parts, unit, presetName);
      triggerFileDownload(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), `${slug}_blueprint.svg`);
    } else if (fmt === 'png') {
      const dataUrl = onCapturePng();
      if (dataUrl) {
        const a = document.createElement('a');
        a.href = dataUrl;
        a.download = `${slug}_studio.png`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }
    }
  };

  const formats: { id: 'glb' | 'stl' | 'obj' | 'step' | '3mf' | 'svg' | 'png'; label: string; ext: string; desc: string }[] = [
    { id: 'glb', label: 'glTF 2.0 Binary', ext: '.glb', desc: 'Y-up meters, linearized PBR + KHR transmission' },
    { id: '3mf', label: '3MF Slicer Package', ext: '.3mf', desc: 'OPC ZIP archive with unit metadata for Bambu/Prusa' },
    { id: 'step', label: 'STEP AP214 B-Rep', ext: '.step', desc: 'ISO 10303-21 faceted solid for CAD interoperability' },
    { id: 'stl', label: 'Binary STL', ext: '.stl', desc: 'Raw triangle mesh in active scene coordinates' },
    { id: 'obj', label: 'Wavefront OBJ', ext: '.obj', desc: 'Multi-object named mesh groups' },
    { id: 'svg', label: 'Engineering Blueprint', ext: '.svg', desc: '1200×900 4-view drawing with dimension callouts' },
    { id: 'png', label: 'Studio Render', ext: '.png', desc: 'Hardware WebGL2 ACES Filmic viewport capture' },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-lg rounded-lg bg-[#181b22] border border-white/10 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/8">
          <div>
            <h2 className="text-base font-semibold text-[#e8ecf2]">Export Assembly</h2>
            <p className="text-xs text-[#8f99a8] mt-0.5 tabular-nums">
              {visibleCount} visible parts · Active units: {unit}
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close export modal"
            className="p-1.5 rounded text-[#8f99a8] hover:text-white hover:bg-white/6 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="divide-y divide-white/6 max-h-[70vh] overflow-y-auto">
          {formats.map((f) => (
            <div key={f.id} className="flex items-center justify-between gap-4 px-5 py-3 hover:bg-white/[0.025] transition-colors">
              <div className="min-w-0">
                <div className="flex items-baseline gap-2">
                  <span className="text-sm font-medium text-[#e8ecf2]">{f.label}</span>
                  <span className="text-xs font-mono text-[#f08c2e]">{f.ext}</span>
                </div>
                <p className="text-xs text-[#8f99a8] truncate mt-0.5">{f.desc}</p>
              </div>
              <button
                onClick={() => handleExport(f.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-[#232833] text-[#e8ecf2] hover:bg-[#f08c2e] hover:text-[#111317] transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Save
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
