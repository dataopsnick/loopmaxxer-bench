import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { CachedPart, DfmReport } from '../kernel/types';
import { computeCornerShadingNormals, srgbToLinear, triangulateFaceIndices } from '../kernel/math';

export type ShadingMode = 'pbr' | 'clay' | 'wireframe' | 'heatmap';
export type CameraPreset = 'iso' | 'front' | 'right' | 'top' | 'back' | 'fit';
export type GizmoMode = 'select' | 'translate' | 'rotate' | 'scale';

export interface Viewport3DHandle {
  setCameraPreset: (preset: CameraPreset) => void;
  capturePng: () => string | null;
  getGpuInfo: () => { renderer: string; isSoftwareGl: boolean; webgl2: boolean };
}

interface Viewport3DProps {
  parts: CachedPart[];
  selectedPartName: string | null;
  onSelectPart: (name: string | null) => void;
  shadingMode: ShadingMode;
  showEdges: boolean;
  showGrid: boolean;
  explodeFactor: number;
  gizmoMode: GizmoMode;
  dfmReport: DfmReport | null;
  onTransformCommit: (
    partName: string,
    delta: { tx: number; ty: number; tz: number; rx: number; ry: number; rz: number; sx: number; sy: number; sz: number }
  ) => void;
}

// Reusable scratch objects (zero GC in render/damping loop)
const _targetPos = new THREE.Vector3();
const _targetLook = new THREE.Vector3();
const _box3 = new THREE.Box3();
const _size3 = new THREE.Vector3();
const _center3 = new THREE.Vector3();
const _mouse2 = new THREE.Vector2();
const _raycaster = new THREE.Raycaster();
const _euler = new THREE.Euler();

function buildThreeGeometry(part: CachedPart, heatmapFlags?: Uint8Array | null): THREE.BufferGeometry {
  const mesh = part.mesh;
  const cornerNormals = computeCornerShadingNormals(mesh);

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  let triIdx = 0;

  // 5-slot DFM severity palette (Pass emerald, Warn amber, Steep orange, Ceiling crimson, Thin red)
  const palette: [number, number, number][] = [
    [0.18, 0.72, 0.48], // 0: pass
    [0.92, 0.72, 0.18], // 1: warn overhang
    [0.95, 0.36, 0.14], // 2: steep overhang
    [0.88, 0.18, 0.32], // 3: unsupported ceiling/bridge
    [0.95, 0.12, 0.18], // 4: thin/island
  ];

  for (let fi = 0; fi < mesh.faces.length; fi++) {
    const f = mesh.faces[fi];
    const cNorms = cornerNormals[fi];
    const localMap = new Map<number, number>();
    f.verts.forEach((vi, ci) => localMap.set(vi, ci));

    const tris = triangulateFaceIndices(mesh.verts, f.verts);
    for (let k = 0; k < tris.length; k += 3) {
      const flag = heatmapFlags && triIdx < heatmapFlags.length ? heatmapFlags[triIdx] : 0;
      const col = palette[flag] ?? palette[0];
      triIdx++;

      for (let c = 0; c < 3; c++) {
        const vi = tris[k + c];
        const ci = localMap.get(vi) ?? 0;
        const p = mesh.verts[vi];
        const n = cNorms[ci] ?? { x: 0, y: 0, z: 1 };
        // Convert CAD Z-up (x, y, z) -> Three.js Y-up (x, z, -y)
        positions.push(p.x, p.z, -p.y);
        normals.push(n.x, n.z, -n.y);
        if (heatmapFlags) {
          colors.push(srgbToLinear(col[0]), srgbToLinear(col[1]), srgbToLinear(col[2]));
        }
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  if (heatmapFlags) {
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  }
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0,0,0,0.48)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.18)');
  grad.addColorStop(1, 'rgba(0,0,0,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export const Viewport3D = forwardRef<Viewport3DHandle, Viewport3DProps>(function Viewport3D(
  {
    parts,
    selectedPartName,
    onSelectPart,
    shadingMode,
    showEdges,
    showGrid,
    explodeFactor,
    gizmoMode,
    dfmReport,
    onTransformCommit,
  },
  ref
) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);

  // Stable refs so React state changes never tear down WebGLRenderer
  const callbacksRef = useRef({ onSelectPart, onTransformCommit });
  callbacksRef.current = { onSelectPart, onTransformCommit };

  const engineRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    transformControls: TransformControls;
    modelGroup: THREE.Group;
    gridHelper: THREE.GridHelper;
    axesGroup: THREE.Group;
    shadowPlane: THREE.Mesh;
    partObjects: Map<string, { group: THREE.Group; mesh: THREE.Mesh; edges: THREE.LineSegments; baseCenter: THREE.Vector3 }>;
    isSoftwareGl: boolean;
    gpuRenderer: string;
    webgl2: boolean;
    requestRender: () => void;
    animatingCam: boolean;
    camTargetPos: THREE.Vector3;
    camTargetLook: THREE.Vector3;
    currentExplode: number;
    targetExplode: number;
    assemblyCenter: THREE.Vector3;
    assemblyRadius: number;
    fitCamera: (preset: CameraPreset, instant?: boolean) => void;
  } | null>(null);

  useImperativeHandle(ref, () => ({
    setCameraPreset(preset: CameraPreset) {
      engineRef.current?.fitCamera(preset, false);
    },
    capturePng() {
      const eng = engineRef.current;
      if (!eng) return null;
      eng.renderer.render(eng.scene, eng.camera);
      return eng.renderer.domElement.toDataURL('image/png');
    },
    getGpuInfo() {
      const eng = engineRef.current;
      return {
        renderer: eng?.gpuRenderer ?? 'Initializing WebGL2...',
        isSoftwareGl: eng?.isSoftwareGl ?? false,
        webgl2: eng?.webgl2 ?? true,
      };
    },
  }));

  // Initialize WebGLRenderer & Studio Scene ONCE
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    // Detect software WebGL strictly from GPU renderer string (never userAgent)
    const probeInfo = (() => {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      if (!gl) return { isSoftwareGl: true, gpuRenderer: 'Unavailable', webgl2: false };
      const webgl2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpuRenderer = String(gl.getParameter(param) || 'WebGL Hardware');
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      const isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpuRenderer);
      return { isSoftwareGl, gpuRenderer, webgl2 };
    })();

    const { isSoftwareGl, gpuRenderer, webgl2 } = probeInfo;

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      alpha: false,
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(container.clientWidth || 1280, container.clientHeight || 720);

    const domEl = renderer.domElement;
    domEl.style.display = 'block';
    domEl.style.width = '100%';
    domEl.style.height = '100%';
    container.appendChild(domEl);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
    };
    domEl.addEventListener('webglcontextlost', onContextLost);
    domEl.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    const bgHex = 0x13161c;
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.FogExp2(bgHex, 0.0014);

    // Mandatory zero-dependency studio reflection environment (RoomEnvironment)
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(
      40,
      (container.clientWidth || 1280) / Math.max(1, container.clientHeight || 720),
      0.1,
      5000
    );
    camera.position.set(110, 85, 115);

    const controls = new OrbitControls(camera, domEl);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.maxDistance = 1800;
    controls.minDistance = 4;

    // 3-Point Warm/Cool Studio Lighting Rig
    const hemi = new THREE.HemisphereLight(0xdbe8ff, 0x262a34, 0.85);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff4e4, 2.2);
    keyLight.position.set(120, 180, 130);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(2048, 2048);
      keyLight.shadow.camera.near = 10;
      keyLight.shadow.camera.far = 600;
      const d = 140;
      keyLight.shadow.camera.left = -d;
      keyLight.shadow.camera.right = d;
      keyLight.shadow.camera.top = d;
      keyLight.shadow.camera.bottom = -d;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x9ec5ff, 0.9);
    rimLight.position.set(-140, 90, -130);
    scene.add(rimLight);

    // Ground CAD Grid + subtle axis lines (coplanar offset to prevent Z-fighting)
    const gridHelper = new THREE.GridHelper(320, 32, 0x3b4456, 0x212631);
    gridHelper.position.y = -0.04;
    const gridMats = Array.isArray(gridHelper.material) ? gridHelper.material : [gridHelper.material];
    gridMats.forEach((m) => {
      m.polygonOffset = true;
      m.polygonOffsetFactor = 1;
      m.polygonOffsetUnits = 1;
    });
    scene.add(gridHelper);

    // CAD Axis Indicator lines (+X red, +Y CAD = -Z Three green, +Z CAD = +Y Three blue)
    const axesGroup = new THREE.Group();
    const mkAxisLine = (end: THREE.Vector3, color: number) => {
      const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0.02, 0), end]);
      return new THREE.Line(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.72 }));
    };
    axesGroup.add(mkAxisLine(new THREE.Vector3(48, 0.02, 0), 0xe05555)); // +X
    axesGroup.add(mkAxisLine(new THREE.Vector3(0, 0.02, -48), 0x4db874)); // +Y (CAD depth)
    axesGroup.add(mkAxisLine(new THREE.Vector3(0, 48, 0), 0x4b93e6)); // +Z (CAD up)
    scene.add(axesGroup);

    // Contact shadow grounding plane beneath assembly
    const shadowTex = createContactShadowTexture();
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(160, 160),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.55 })
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -0.02;
    scene.add(shadowPlane);

    const modelGroup = new THREE.Group();
    scene.add(modelGroup);

    // TransformControls Gizmo for Blender-like G/R/S interactive editing
    const transformControls = new TransformControls(camera, domEl);
    transformControls.setSize(0.75);
    const gizmoHelper = transformControls.getHelper();
    scene.add(gizmoHelper);

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTime = performance.now();

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (gl && typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          const st = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (st === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 80);
      }
    };

    const requestRender = () => {
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        renderDirty = false;
        const now = performance.now();
        const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
        lastTime = now;

        const eng = engineRef.current;
        let needsAnother = false;

        if (eng) {
          // Smoothly damp scripted camera transitions
          if (eng.animatingCam) {
            const lambda = isSoftwareGl ? 100 : 10;
            camera.position.x = THREE.MathUtils.damp(camera.position.x, eng.camTargetPos.x, lambda, dt);
            camera.position.y = THREE.MathUtils.damp(camera.position.y, eng.camTargetPos.y, lambda, dt);
            camera.position.z = THREE.MathUtils.damp(camera.position.z, eng.camTargetPos.z, lambda, dt);
            controls.target.x = THREE.MathUtils.damp(controls.target.x, eng.camTargetLook.x, lambda, dt);
            controls.target.y = THREE.MathUtils.damp(controls.target.y, eng.camTargetLook.y, lambda, dt);
            controls.target.z = THREE.MathUtils.damp(controls.target.z, eng.camTargetLook.z, lambda, dt);

            if (
              camera.position.distanceTo(eng.camTargetPos) < 0.08 &&
              controls.target.distanceTo(eng.camTargetLook) < 0.08
            ) {
              camera.position.copy(eng.camTargetPos);
              controls.target.copy(eng.camTargetLook);
              eng.animatingCam = false;
            } else {
              needsAnother = true;
            }
          }

          // Smoothly damp exploded view separation
          if (Math.abs(eng.currentExplode - eng.targetExplode) > 0.001) {
            eng.currentExplode = isSoftwareGl
              ? eng.targetExplode
              : THREE.MathUtils.damp(eng.currentExplode, eng.targetExplode, 11, dt);
            if (Math.abs(eng.currentExplode - eng.targetExplode) <= 0.002) {
              eng.currentExplode = eng.targetExplode;
            } else {
              needsAnother = true;
            }
            for (const item of eng.partObjects.values()) {
              const dir = _targetPos.copy(item.baseCenter).sub(eng.assemblyCenter);
              if (dir.lengthSq() > 1e-6) {
                item.group.position.copy(dir.multiplyScalar(eng.currentExplode * 0.95));
              }
            }
          }
        }

        const dampingActive = controls.update();
        if (dampingActive && !isSoftwareGl) needsAnother = true;

        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (renderDirty || needsAnother) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };

    const fitCamera = (preset: CameraPreset, instant = false) => {
      const eng = engineRef.current;
      if (!eng) return;
      const c = eng.assemblyCenter;
      const r = Math.max(12, eng.assemblyRadius);
      const dist = r * 2.55;

      _targetLook.copy(c);
      if (preset === 'front') _targetPos.set(c.x, c.y, c.z + dist);
      else if (preset === 'back') _targetPos.set(c.x, c.y, c.z - dist);
      else if (preset === 'right') _targetPos.set(c.x + dist, c.y, c.z);
      else if (preset === 'top') _targetPos.set(c.x, c.y + dist, c.z + 0.01);
      else _targetPos.set(c.x + dist * 0.68, c.y + dist * 0.56, c.z + dist * 0.72);

      if (instant || isSoftwareGl) {
        camera.position.copy(_targetPos);
        controls.target.copy(_targetLook);
        controls.update();
        eng.animatingCam = false;
      } else {
        eng.camTargetPos.copy(_targetPos);
        eng.camTargetLook.copy(_targetLook);
        eng.animatingCam = true;
      }
      requestRender();
    };

    controls.addEventListener('start', () => {
      if (engineRef.current) engineRef.current.animatingCam = false;
    });
    controls.addEventListener('change', requestRender);

    // TransformControls drag commit back to PolyForge3D WASM mesh coordinates
    let dragStartPos = new THREE.Vector3();
    let dragStartEuler = new THREE.Euler();
    let dragStartScale = new THREE.Vector3(1, 1, 1);

    transformControls.addEventListener('dragging-changed', (ev) => {
      const isDragging = Boolean(ev.value);
      controls.enabled = !isDragging;
      const attached = transformControls.object;
      if (!attached) return;

      if (isDragging) {
        dragStartPos.copy(attached.position);
        dragStartEuler.copy(attached.rotation);
        dragStartScale.copy(attached.scale);
      } else {
        const partName = attached.userData.partName as string | undefined;
        if (partName) {
          // Convert Three.js delta (x, y, z) -> CAD Z-up delta (x, -z, y)
          const dx = attached.position.x - dragStartPos.x;
          const dyThree = attached.position.y - dragStartPos.y;
          const dzThree = attached.position.z - dragStartPos.z;
          _euler.set(
            attached.rotation.x - dragStartEuler.x,
            attached.rotation.y - dragStartEuler.y,
            attached.rotation.z - dragStartEuler.z
          );
          const rxDeg = (_euler.x * 180) / Math.PI;
          const ryDeg = (-_euler.z * 180) / Math.PI;
          const rzDeg = (_euler.y * 180) / Math.PI;
          const sx = attached.scale.x / Math.max(1e-4, dragStartScale.x);
          const sy = attached.scale.z / Math.max(1e-4, dragStartScale.z);
          const sz = attached.scale.y / Math.max(1e-4, dragStartScale.y);

          if (
            Math.abs(dx) > 1e-4 || Math.abs(dyThree) > 1e-4 || Math.abs(dzThree) > 1e-4 ||
            Math.abs(rxDeg) > 0.05 || Math.abs(ryDeg) > 0.05 || Math.abs(rzDeg) > 0.05 ||
            Math.abs(sx - 1) > 1e-3 || Math.abs(sy - 1) > 1e-3 || Math.abs(sz - 1) > 1e-3
          ) {
            callbacksRef.current.onTransformCommit(partName, {
              tx: dx,
              ty: -dzThree,
              tz: dyThree,
              rx: rxDeg,
              ry: ryDeg,
              rz: rzDeg,
              sx,
              sy,
              sz,
            });
          }
        }
      }
      requestRender();
    });
    transformControls.addEventListener('change', requestRender);

    // Click-to-select raycasting with pointer drag threshold
    let downX = 0, downY = 0;
    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };
    const onPointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;
      if (transformControls.dragging) return;
      const eng = engineRef.current;
      if (!eng) return;

      const rect = domEl.getBoundingClientRect();
      _mouse2.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      _mouse2.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      _raycaster.setFromCamera(_mouse2, camera);

      const meshes = Array.from(eng.partObjects.values()).map((o) => o.mesh);
      const hits = _raycaster.intersectObjects(meshes, false);
      if (hits.length > 0) {
        const name = hits[0].object.userData.partName as string;
        callbacksRef.current.onSelectPart(name);
      } else {
        callbacksRef.current.onSelectPart(null);
      }
    };
    domEl.addEventListener('pointerdown', onPointerDown);
    domEl.addEventListener('pointerup', onPointerUp);

    // ResizeObserver for crisp layout transitions
    const resizeObs = new ResizeObserver(() => {
      if (!container) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    resizeObs.observe(container);

    engineRef.current = {
      renderer,
      scene,
      camera,
      controls,
      transformControls,
      modelGroup,
      gridHelper,
      axesGroup,
      shadowPlane,
      partObjects: new Map(),
      isSoftwareGl,
      gpuRenderer,
      webgl2,
      requestRender,
      animatingCam: false,
      camTargetPos: new THREE.Vector3(110, 85, 115),
      camTargetLook: new THREE.Vector3(0, 15, 0),
      currentExplode: 0,
      targetExplode: 0,
      assemblyCenter: new THREE.Vector3(0, 15, 0),
      assemblyRadius: 45,
      fitCamera,
    };

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }
    requestRender();

    return () => {
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObs.disconnect();
      domEl.removeEventListener('pointerdown', onPointerDown);
      domEl.removeEventListener('pointerup', onPointerUp);
      domEl.removeEventListener('webglcontextlost', onContextLost);
      domEl.removeEventListener('webglcontextrestored', onContextRestored);
      transformControls.dispose();
      controls.dispose();
      envTex.dispose();
      shadowTex.dispose();
      renderer.dispose();
      if (domEl.parentNode === container) container.removeChild(domEl);
      engineRef.current = null;
    };
  }, []);

  // Sync PolyForge3D scene parts, shading, edges, selection, and heatmap into Three.js
  const hasFittedRef = useRef(false);
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;

    eng.transformControls.detach();

    // Dispose previous meshes cleanly
    for (const obj of eng.partObjects.values()) {
      obj.mesh.geometry.dispose();
      if (Array.isArray(obj.mesh.material)) obj.mesh.material.forEach((m) => m.dispose());
      else obj.mesh.material.dispose();
      obj.edges.geometry.dispose();
      (obj.edges.material as THREE.Material).dispose();
      eng.modelGroup.remove(obj.group);
    }
    eng.partObjects.clear();

    _box3.makeEmpty();
    const visibleParts = parts.filter((p) => p.visible);

    for (const part of visibleParts) {
      const isSelected = part.name === selectedPartName;
      const useHeatmap = shadingMode === 'heatmap' && dfmReport && dfmReport.partName === part.name;
      const geo = buildThreeGeometry(part, useHeatmap ? dfmReport.faceSeverity : null);

      const srcMat = part.mesh.materials[0];
      let mat: THREE.Material;

      if (shadingMode === 'wireframe') {
        mat = new THREE.MeshBasicMaterial({
          color: isSelected ? 0xf08c2e : 0x9aa8bd,
          wireframe: true,
        });
      } else if (useHeatmap) {
        mat = new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness: 0.42,
          metalness: 0.08,
        });
      } else if (shadingMode === 'clay') {
        mat = new THREE.MeshStandardMaterial({
          color: isSelected ? 0xe5b07c : 0xc5ccd6,
          roughness: 0.72,
          metalness: 0.04,
        });
      } else {
        const rgb = srcMat?.colorSrgb ?? [0.76, 0.79, 0.84, 1.0];
        const col = new THREE.Color().setRGB(
          srgbToLinear(rgb[0]),
          srgbToLinear(rgb[1]),
          srgbToLinear(rgb[2]),
          THREE.LinearSRGBColorSpace
        );
        const trans = srcMat?.transmission ?? 0;
        const isGlass = trans > 0.05;
        mat = new THREE.MeshPhysicalMaterial({
          color: col,
          metalness: srcMat?.metallic ?? 0.15,
          roughness: srcMat?.roughness ?? 0.42,
          clearcoat: isGlass ? 1.0 : (srcMat?.metallic ?? 0) > 0.7 ? 0.25 : 0.0,
          transmission: isGlass && !eng.isSoftwareGl ? trans : 0,
          ior: srcMat?.ior ?? 1.5,
          thickness: isGlass ? 1.5 : 0,
          transparent: isGlass || rgb[3] < 0.99,
          opacity: isGlass && eng.isSoftwareGl ? 0.38 : rgb[3],
          depthWrite: !isGlass,
          emissive: isSelected ? new THREE.Color(0x3a2008) : new THREE.Color(0x000000),
          emissiveIntensity: isSelected ? 0.55 : 0,
        });
      }

      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = !eng.isSoftwareGl && shadingMode !== 'wireframe';
      mesh.receiveShadow = !eng.isSoftwareGl;
      mesh.userData.partName = part.name;

      // Crisp CAD feature edge overlay
      const edgeGeo = new THREE.EdgesGeometry(geo, 24);
      const edgeMat = new THREE.LineBasicMaterial({
        color: isSelected ? 0xf08c2e : shadingMode === 'clay' ? 0x2a303c : 0x0b0e14,
        transparent: true,
        opacity: isSelected ? 0.95 : showEdges ? 0.38 : 0,
      });
      const edges = new THREE.LineSegments(edgeGeo, edgeMat);
      edges.visible = isSelected || (showEdges && shadingMode !== 'wireframe');

      const group = new THREE.Group();
      group.userData.partName = part.name;
      group.add(mesh);
      group.add(edges);
      eng.modelGroup.add(group);

      const partBox = geo.boundingBox ? geo.boundingBox.clone() : new THREE.Box3();
      const baseCenter = partBox.getCenter(new THREE.Vector3());
      _box3.union(partBox);

      eng.partObjects.set(part.name, { group, mesh, edges, baseCenter });
    }

    if (!_box3.isEmpty()) {
      _box3.getCenter(_center3);
      _box3.getSize(_size3);
      eng.assemblyCenter.copy(_center3);
      eng.assemblyRadius = Math.max(8, _size3.length() * 0.5);

      const floorSpan = Math.max(60, eng.assemblyRadius * 3.6);
      eng.shadowPlane.scale.set(floorSpan / 160, floorSpan / 160, 1);
      eng.shadowPlane.position.set(_center3.x, _box3.min.y - 0.03, _center3.z);
      eng.gridHelper.position.y = _box3.min.y - 0.05;
      eng.axesGroup.position.y = _box3.min.y - 0.02;

      // Apply current explode immediately to new parts
      for (const item of eng.partObjects.values()) {
        const dir = _targetPos.copy(item.baseCenter).sub(eng.assemblyCenter);
        if (dir.lengthSq() > 1e-6) {
          item.group.position.copy(dir.multiplyScalar(eng.currentExplode * 0.95));
        }
      }

      if (!hasFittedRef.current) {
        hasFittedRef.current = true;
        eng.fitCamera('iso', true);
      }
    }

    // Attach TransformControls if gizmo mode is active and part selected
    if (selectedPartName && gizmoMode !== 'select') {
      const sel = eng.partObjects.get(selectedPartName);
      if (sel) {
        eng.transformControls.setMode(gizmoMode);
        eng.transformControls.attach(sel.group);
      }
    }

    eng.requestRender();
  }, [parts, selectedPartName, shadingMode, showEdges, dfmReport, gizmoMode]);

  // Sync grid visibility & explode target smoothly
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;
    eng.gridHelper.visible = showGrid;
    eng.axesGroup.visible = showGrid;
    eng.targetExplode = explodeFactor;
    eng.requestRender();
  }, [showGrid, explodeFactor]);

  return (
    <div className="relative w-full h-full bg-[#13161c] select-none overflow-hidden">
      <div ref={mountRef} className="w-full h-full" />
      {contextLost && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#13161c] text-center p-6">
          <div className="max-w-sm space-y-2">
            <h2 className="text-base font-semibold text-[#e8ecf2]">WebGL Context Interrupted</h2>
            <p className="text-sm text-[#96a0b0]">
              Hardware graphics context was suspended by the browser. Reloading or resuming the tab restores the 3D viewport automatically.
            </p>
          </div>
        </div>
      )}
    </div>
  );
});
