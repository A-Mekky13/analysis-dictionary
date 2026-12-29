'use client';

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  ENABLE_OUTSIDE_ORBIT_SELECTION_FIT,
  fitNeighborhood,
  outsideOrbitSelectionFit,
  transformGraphPoints,
} from '@/lib/graph-camera';
import {
  clampAngularSpeed,
  decayVelocity,
  easeInOutCubic,
  easeOutCubic,
  driftStrength,
  ENTRANCE_DURATION,
  ENTRANCE_STAGGER,
  entranceProgress,
  FOCUS_RING_DURATION,
  focusRing,
  hasFreshVelocity,
  IDLE_DRIFT_DELAY,
  IDLE_DRIFT_SPEED,
  integratedVelocity,
  LINK_GROW_DURATION,
  partialCurve,
} from '@/lib/graph-motion';
import type { ModelLink, ModelTable } from '@/lib/model-types';

export type PremiumGraphHandle = {
  fitView: () => void;
  zoomBy: (factor: number) => void;
  focusNode: (id: string) => void;
};

type Props = {
  tables: ModelTable[];
  links: ModelLink[];
  selectedId: string;
  motionReduced: boolean;
  showHidden: boolean;
  onSelect: (id: string) => void;
  onClear: () => void;
};

type Runtime = {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  nodes: THREE.InstancedMesh;
  blurNodes: THREE.InstancedMesh;
  graphRoot: THREE.Group;
  graphContent: THREE.Group;
  selectedLinks: THREE.LineSegments;
  hoverLinks: THREE.LineSegments;
  particles: THREE.InstancedMesh;
  raycaster: THREE.Raycaster;
  pointer: THREE.Vector2;
  animation: number;
  invalidate: () => void;
  hoveredId: string;
  hoverMix: number;
  hoverTarget: number;
  focusMix: number;
  focusTarget: number;
  pointerX: number;
  pointerY: number;
  navigating: boolean;
  interacting: boolean;
  framedId: string;
  navigationTimer: number;
  nodeStateKey: string;
  linkStateKey: string;
  pointerDown?: { x: number; y: number };
  spinPointer?: { x: number; y: number };
  dragStarted: boolean;
  angularVelocity: THREE.Vector2;
  lastFrameTime: number;
  lastDragTime: number;
  blurMaskId: string;
  blurOrientationKey: string;
  pendingFullFit: boolean;
  clearFitFrame: number;
  lastSelectedId: string;
  /** Entrance start time: 0 until the first frame, -1 once finished or skipped. */
  introStarted: number;
  /** Idle drift strength, 0 to 1, and when the overview was last busy (camera moves count a little longer). */
  driftMix: number;
  lastActivity: number;
  driftTimer: number;
  /** Focus rings: one on the hovered table and one on the selected table, each with when it started. */
  hoverRingId: string;
  hoverRingStarted: number;
  selectedRingId: string;
  selectedRingStarted: number;
  /** Relationship lines grow out from this table, starting at this time. */
  linkGrowKey: string;
  linkGrowStarted: number;
  /** Glides the picture from its old centre to the new one after a one-step canvas resize. */
  viewShift?: { x: number; y: number; started: number; duration: number };
  cameraTween?: {
    from: THREE.Vector3;
    fromTarget: THREE.Vector3;
    to: THREE.Vector3;
    lookAt: THREE.Vector3;
    started: number;
    duration: number;
    pathSample?: (time: number) => THREE.Vector3;
  };
};

const color = {
  background: new THREE.Color('#d7d7d2'),
  backgroundMid: new THREE.Color('#c3c3bd'),
  backgroundStrong: new THREE.Color('#a8a8a2'),
  selected: new THREE.Color('#171716'),
  hovered: new THREE.Color('#3d3d39'),
  related: new THREE.Color('#494945'),
  faded: new THREE.Color('#e9e9e5'),
  fadedMid: new THREE.Color('#e4e4df'),
  fadedStrong: new THREE.Color('#ddddD7'),
};
// Each model's entrance plays once per page load, not again when coming back from Lineage.
const introducedModels = new WeakSet<ModelTable[]>();
const worldUp = new THREE.Vector3(0, 1, 0);
const unitMatrix = new THREE.Matrix4();
const tempPosition = new THREE.Vector3();
const tempScale = new THREE.Vector3();
const tempQuaternion = new THREE.Quaternion();

/** The 3D renderer, or null when the browser will not start 3D graphics. */
function createRenderer() {
  try {
    return new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
  } catch {
    return null;
  }
}

function cancelGraphMotion(runtime: Runtime) {
  runtime.angularVelocity.set(0, 0);
  runtime.interacting = false;
  runtime.navigating = false;
}

const endpointId = (endpoint: string | ModelTable) =>
  typeof endpoint === 'string' ? endpoint : endpoint.id;

function curvePoints(
  source: THREE.Vector3,
  target: THREE.Vector3,
  steps: number,
) {
  const midpoint = source.clone().add(target).multiplyScalar(0.5);
  const normal = source.clone().cross(target);
  if (normal.lengthSq() < 0.0001) normal.set(0, 0, 1);
  else normal.normalize();
  const distance = source.distanceTo(target);
  const control = midpoint.add(
    normal.multiplyScalar(Math.min(28, distance * 0.12)),
  );
  return new THREE.QuadraticBezierCurve3(source, control, target).getPoints(
    steps,
  );
}

export const PremiumGraph = forwardRef<PremiumGraphHandle, Props>(
  function PremiumGraph(
    { tables, links, selectedId, motionReduced, showHidden, onSelect, onClear },
    ref,
  ) {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const labelCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const runtimeRef = useRef<Runtime | null>(null);
    // The browser can refuse 3D graphics (after graphics crashes, or when they are turned off). Only the graph is
    // lost then; `attempt` counts the presses of "Try again".
    const [unavailable, setUnavailable] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const destinationViewport = useCallback((host: HTMLDivElement) => {
      const shell = host.closest('.catalog-shell');
      const shellBounds = shell?.getBoundingClientRect();
      const panelBounds = shell?.querySelector('.detail-panel')?.getBoundingClientRect();
      if (!shellBounds) return { width: host.clientWidth, height: host.clientHeight };
      if (!panelBounds)
        return { width: shellBounds.width, height: shellBounds.height };
      const bottomPane = panelBounds.top > shellBounds.top + 24;
      return bottomPane
        ? { width: shellBounds.width, height: shellBounds.height - panelBounds.height }
        : { width: shellBounds.width - panelBounds.width, height: shellBounds.height };
    }, []);
    // How much of the graph's lower part the source rows window hides, so a selection lands above it.
    // Nothing when the window is hidden or fills the screen (phones).
    const coveredBelow = useCallback((host: HTMLDivElement, viewport: { height: number }) => {
      const shell = host.closest('.catalog-shell');
      const rows = shell?.querySelector('.source-rows-window')?.getBoundingClientRect();
      if (!shell || !rows || !rows.height) return 0;
      const covered = shell.getBoundingClientRect().top + viewport.height - rows.top;
      return covered > 0 && covered < viewport.height * 0.8 ? covered : 0;
    }, []);
    const propsRef = useRef({
      tables,
      links,
      selectedId,
      motionReduced,
      showHidden,
      onSelect,
      onClear,
    });
    useEffect(() => {
      propsRef.current = {
        tables,
        links,
        selectedId,
        motionReduced,
        showHidden,
        onSelect,
        onClear,
      };
      runtimeRef.current?.invalidate();
    }, [
      links,
      motionReduced,
      onClear,
      onSelect,
      selectedId,
      showHidden,
      tables,
    ]);

    const fitView = useCallback((smooth = false) => {
      const runtime = runtimeRef.current;
      const currentTables = propsRef.current.tables.filter(
        (table) => propsRef.current.showHidden || !table.hidden,
      );
      if (!runtime || currentTables.length === 0) return;
      cancelGraphMotion(runtime);
      runtime.graphRoot.updateMatrixWorld(true);
      const points = transformGraphPoints(
        currentTables.map(
          (table) =>
            new THREE.Vector3(table.x ?? 0, table.y ?? 0, table.z ?? 0),
        ),
        runtime.graphContent.matrixWorld,
      );
      const viewport = smooth && hostRef.current
        ? destinationViewport(hostRef.current)
        : { width: hostRef.current?.clientWidth ?? 1, height: hostRef.current?.clientHeight ?? 1 };
      const fit = fitNeighborhood(
        points,
        runtime.camera.quaternion,
        runtime.camera.fov,
        viewport.width,
        viewport.height,
      );
      if (smooth) {
        runtime.cameraTween = {
          from: runtime.camera.position.clone(),
          fromTarget: runtime.controls.target.clone(),
          to: fit.position,
          lookAt: fit.center,
          started: performance.now(),
          duration: propsRef.current.motionReduced ? 1 : 620,
        };
        runtime.invalidate();
      } else {
        runtime.camera.position.copy(fit.position);
        runtime.cameraTween = undefined;
        runtime.controls.target.copy(fit.center);
        runtime.controls.update();
      }
      runtime.framedId = '';
    }, [destinationViewport]);

    const focusNode = useCallback((id: string) => {
      const runtime = runtimeRef.current;
      const table = propsRef.current.tables.find((item) => item.id === id);
      if (!runtime || !table) return;
      cancelGraphMotion(runtime);
      runtime.graphRoot.updateMatrixWorld(true);
      const current = propsRef.current;
      const ids = new Set([id]);
      for (const link of current.links) {
        if (link.source === id) ids.add(link.target);
        if (link.target === id) ids.add(link.source);
      }
      const points = transformGraphPoints(
        current.tables
          .filter(
            (item) => ids.has(item.id) && (current.showHidden || !item.hidden),
          )
          .map(
            (item) => new THREE.Vector3(item.x ?? 0, item.y ?? 0, item.z ?? 0),
          ),
        runtime.graphContent.matrixWorld,
      );
      if (!points.length) return;
      const host = hostRef.current!;
      const viewport = destinationViewport(host);
      const fullModelRadius =
        Math.max(
          ...transformGraphPoints(
            current.tables
              .filter((item) => current.showHidden || !item.hidden)
              .map(
                (item) =>
                  new THREE.Vector3(item.x ?? 0, item.y ?? 0, item.z ?? 0),
              ),
            runtime.graphContent.matrixWorld,
          ).map((point) => point.distanceTo(runtime.graphRoot.position)),
        ) + 10;
      const orbit = ENABLE_OUTSIDE_ORBIT_SELECTION_FIT
        ? outsideOrbitSelectionFit(
            points,
            transformGraphPoints(
              [new THREE.Vector3(table.x ?? 0, table.y ?? 0, table.z ?? 0)],
              runtime.graphContent.matrixWorld,
            )[0],
            runtime.graphRoot.position,
            runtime.camera.position,
            runtime.camera.quaternion,
            runtime.camera.fov,
            viewport.width,
            viewport.height,
            fullModelRadius,
          )
        : undefined;
      const fit = orbit
        ? orbit.fit
        : fitNeighborhood(
            points,
            runtime.camera.quaternion,
            runtime.camera.fov,
            viewport.width,
            viewport.height,
            coveredBelow(host, viewport),
          );
      runtime.framedId = id;
      runtime.cameraTween = {
        from: runtime.camera.position.clone(),
        fromTarget: runtime.controls.target.clone(),
        to: fit.position,
        lookAt: fit.center,
        started: performance.now(),
        duration: current.motionReduced ? 1 : 620,
        pathSample: orbit?.sample,
      };
      runtime.invalidate();
    }, [coveredBelow, destinationViewport]);

    const zoomBy = useCallback((factor: number) => {
      const runtime = runtimeRef.current;
      if (!runtime) return;
      const { camera, controls } = runtime;
      const offset = camera.position.clone().sub(controls.target);
      const distance = Math.max(Math.max(1, controls.minDistance),
        Math.min(controls.maxDistance, offset.length() / factor));
      runtime.cameraTween = undefined;
      camera.position.copy(controls.target).add(offset.setLength(distance));
      controls.update();
      runtime.invalidate();
    }, []);
    useImperativeHandle(ref, () => ({ fitView, focusNode, zoomBy }));

    useEffect(() => {
      const host = hostRef.current;
      const labelCanvas = labelCanvasRef.current;
      if (!host || !labelCanvas) return;

      const renderer = createRenderer();
      if (!renderer) {
        const report = requestAnimationFrame(() => setUnavailable(true));
        // Runs before the next try (another model, or "Try again"), which reports again if it fails too.
        return () => {
          cancelAnimationFrame(report);
          setUnavailable(false);
        };
      }
      renderer.setClearColor('#f3f3f0');
      renderer.setPixelRatio(window.devicePixelRatio);
      renderer.domElement.className = 'premium-graph-webgl';
      host.insertAdjacentElement('afterbegin', renderer.domElement);
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 5000);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.12;
      controls.rotateSpeed = 1.0;
      controls.zoomSpeed = 0.85;
      controls.panSpeed = 0.65;
      // Primary drag spins the model. Keeping the camera fixed makes the model
      // center stable and keeps fits independent from the current spin.
      controls.enableRotate = false;
      controls.enablePan = false;

      const tableIndex = new Map(
        tables.map((table, index) => [table.id, index]),
      );
      let visibilityKey: boolean | undefined;
      let visibleLinks: typeof linkRecords = [];
      const degreeMap = new Map<string, number>();
      const adjacency = new Map<string, Set<string>>();
      const linkRecords = links.flatMap((link) => {
        const source = tables[tableIndex.get(endpointId(link.source)) ?? -1];
        const target = tables[tableIndex.get(endpointId(link.target)) ?? -1];
        if (!source || !target) return [];
        return [
          {
            sourceId: source.id,
            targetId: target.id,
            sourceIndex: tableIndex.get(source.id)!,
            targetIndex: tableIndex.get(target.id)!,
          },
        ];
      });
      const displayPositions = tables.map(
        (table) => new THREE.Vector3(table.x ?? 0, table.y ?? 0, table.z ?? 0),
      );
      const modelBounds = new THREE.Box3().setFromPoints(displayPositions);
      const modelPivot = modelBounds.getCenter(new THREE.Vector3());
      // How far each table sits from the centre, 0 to 1, so the entrance can ripple outwards.
      const centreDistances = displayPositions.map((position) => position.distanceTo(modelPivot));
      const farthest = Math.max(1, ...centreDistances);
      const centreRatios = centreDistances.map((distance) => distance / farthest);
      const playEntrance = !propsRef.current.motionReduced && !introducedModels.has(tables);
      const graphRoot = new THREE.Group();
      const graphContent = new THREE.Group();
      graphRoot.position.copy(modelPivot);
      graphContent.position.copy(modelPivot).multiplyScalar(-1);
      graphRoot.add(graphContent);
      scene.add(graphRoot);

      const geometry = new THREE.SphereGeometry(1, 12, 10);
      const matcapCanvas = document.createElement('canvas');
      matcapCanvas.width = matcapCanvas.height = 96;
      const matcapContext = matcapCanvas.getContext('2d')!;
      const matcapGradient = matcapContext.createRadialGradient(
        30,
        23,
        3,
        51,
        54,
        64,
      );
      matcapGradient.addColorStop(0, '#fbfbf7');
      matcapGradient.addColorStop(0.45, '#d0d0c9');
      matcapGradient.addColorStop(1, '#777772');
      matcapContext.fillStyle = matcapGradient;
      matcapContext.fillRect(0, 0, 96, 96);
      const matcapTexture = new THREE.CanvasTexture(matcapCanvas);
      matcapTexture.colorSpace = THREE.SRGBColorSpace;
      const material = new THREE.MeshMatcapMaterial({
        color: '#ffffff',
        matcap: matcapTexture,
        transparent: true,
        depthWrite: true,
      });
      const nodes = new THREE.InstancedMesh(
        geometry,
        material,
        Math.max(1, tables.length),
      );
      nodes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      graphContent.add(nodes);
      // Draw the active neighborhood above the pale context so foreground context
      // spheres cannot obscure the objects being inspected. Picking still uses nodes.
      const emphasisMaterial = new THREE.MeshMatcapMaterial({
        color: '#ffffff',
        matcap: matcapTexture,
        depthTest: false,
        depthWrite: false,
      });
      const emphasisNodes = new THREE.InstancedMesh(
        geometry,
        emphasisMaterial,
        Math.max(1, tables.length),
      );
      emphasisNodes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      emphasisNodes.frustumCulled = false;
      emphasisNodes.renderOrder = 1;
      emphasisNodes.count = 0;
      graphContent.add(emphasisNodes);
      const blurCanvas = document.createElement('canvas');
      blurCanvas.width = blurCanvas.height = 96;
      const blurContext = blurCanvas.getContext('2d')!;
      const blurGradient = blurContext.createRadialGradient(
        48,
        48,
        4,
        48,
        48,
        45,
      );
      blurGradient.addColorStop(0, 'rgba(120,120,115,0.48)');
      blurGradient.addColorStop(0.52, 'rgba(172,172,166,0.28)');
      blurGradient.addColorStop(1, 'rgba(230,230,225,0)');
      blurContext.fillStyle = blurGradient;
      blurContext.fillRect(0, 0, 96, 96);
      const blurTexture = new THREE.CanvasTexture(blurCanvas);
      const blurMaterial = new THREE.MeshBasicMaterial({
        map: blurTexture,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        depthTest: true,
      });
      const blurNodes = new THREE.InstancedMesh(
        new THREE.PlaneGeometry(1, 1),
        blurMaterial,
        Math.max(1, tables.length),
      );
      blurNodes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      blurNodes.count = 0;
      blurNodes.frustumCulled = false;
      graphContent.add(blurNodes);
      const selectedLinks = new THREE.LineSegments(
        new THREE.BufferGeometry(),
        new THREE.LineBasicMaterial({
          color: '#4a4a46',
          transparent: true,
          opacity: 0.82,
        }),
      );
      const hoverLinks = new THREE.LineSegments(
        new THREE.BufferGeometry(),
        new THREE.LineBasicMaterial({
          color: '#8e8e89',
          transparent: true,
          opacity: 0.62,
        }),
      );
      for (const line of [selectedLinks, hoverLinks]) {
        const positions = new THREE.BufferAttribute(
          new Float32Array(Math.max(1, links.length) * 7 * 6),
          3,
        );
        positions.setUsage(THREE.DynamicDrawUsage);
        line.geometry.setAttribute('position', positions);
        line.geometry.setDrawRange(0, 0);
        line.frustumCulled = false;
      }
      graphContent.add(selectedLinks, hoverLinks);
      const particleGeometry = new THREE.SphereGeometry(1, 6, 5);
      const particleMaterial = new THREE.MeshBasicMaterial({
        color: '#41413e',
      });
      const particles = new THREE.InstancedMesh(
        particleGeometry,
        particleMaterial,
        Math.max(2, links.length * 2),
      );
      particles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      particles.count = 0;
      particles.frustumCulled = false;
      graphContent.add(particles);

      // Opt-in DOM diagnostics for repeatable production verification; no UI overlay.
      const profiling =
        new URLSearchParams(location.search).get('profile') === '1';
      const stats = {
        frames: 0,
        labelDraws: 0,
        curveBuilds: 0,
        picks: 0,
        labelRasters: 0,
        neighborhoodTotal: 0,
        neighborhoodOnScreen: 0,
        labelsPlaced: 0,
        labelIds: [] as string[],
      };
      if (profiling) host.dataset.rendererId = String(performance.now());
      const labelCache = new Map<
        string,
        { canvas: HTMLCanvasElement; width: number; height: number }
      >();
      let labelsDirty = true;
      let projectionDirty = true;
      let pointerDirty = false;
      let disposed = false;
      let width = host.clientWidth,
        height = host.clientHeight;
      let pendingResize: { width: number; height: number } | undefined;
      let hasAppliedResize = false;
      let renderedPixelRatio = window.devicePixelRatio;
      let pendingWindowRefit = false;
      let windowResizeTimer = 0;
      const ctx = labelCanvas.getContext('2d');
      const projected = tables.map((table) => ({
        table,
        x: 0,
        y: 0,
        distance: Infinity,
        depth: 1,
        visible: true,
        radius: 0,
      }));
      let particleCurves: THREE.Vector3[][] = [];
      const requestFrame = () => {
        if (!disposed && !document.hidden && !runtime.animation)
          runtime.animation = requestAnimationFrame(renderFrame);
      };
      const runtime: Runtime = {
        renderer,
        scene,
        camera,
        controls,
        nodes,
        blurNodes,
        graphRoot,
        graphContent,
        selectedLinks,
        hoverLinks,
        particles,
        raycaster: new THREE.Raycaster(),
        pointer: new THREE.Vector2(),
        animation: 0,
        invalidate: requestFrame,
        hoveredId: '',
        hoverMix: 0,
        hoverTarget: 0,
        focusMix: propsRef.current.selectedId ? 1 : 0,
        focusTarget: propsRef.current.selectedId ? 1 : 0,
        pointerX: -9999,
        pointerY: -9999,
        navigating: false,
        interacting: false,
        framedId: '',
        navigationTimer: 0,
        nodeStateKey: '',
        linkStateKey: '',
        lastSelectedId: propsRef.current.selectedId,
        dragStarted: false,
        angularVelocity: new THREE.Vector2(),
        lastFrameTime: 0,
        lastDragTime: 0,
        blurMaskId: propsRef.current.selectedId,
        blurOrientationKey: '',
        pendingFullFit: false,
        clearFitFrame: 0,
        introStarted: playEntrance ? 0 : -1,
        driftMix: 0,
        lastActivity: performance.now(),
        driftTimer: 0,
        hoverRingId: '',
        hoverRingStarted: 0,
        selectedRingId: '',
        selectedRingStarted: 0,
        linkGrowKey: '',
        linkGrowStarted: 0,
      };
      runtimeRef.current = runtime;

      const viewShiftAt = (time: number) => {
        const shift = runtime.viewShift;
        if (!shift) return { x: 0, y: 0, done: true };
        const t = Math.min(1, Math.max(0, (time - shift.started) / shift.duration));
        // Ease out, like the panel's own motion.
        const remaining = (1 - t) ** 3;
        return { x: shift.x * remaining, y: shift.y * remaining, done: t >= 1 };
      };
      const applyResize = () => {
        const next = pendingResize;
        pendingResize = undefined;
        const pixelRatio = window.devicePixelRatio;
        if (
          hasAppliedResize &&
          pixelRatio === renderedPixelRatio &&
          (!next || (next.width === width && next.height === height))
        )
          return;
        const previous = { width, height, applied: hasAppliedResize };
        width = next?.width ?? width;
        height = next?.height ?? height;
        hasAppliedResize = true;
        // The canvas is anchored top-left, so a panel opening or closing moves its centre in one step. Keep the
        // picture where it was and glide it to the new centre, instead of resizing on every frame of a transition.
        const shiftX = (width - previous.width) / 2;
        const shiftY = (height - previous.height) / 2;
        if (
          previous.applied &&
          !pendingWindowRefit &&
          !propsRef.current.motionReduced &&
          Math.max(Math.abs(shiftX), Math.abs(shiftY)) >= 60
        ) {
          const now = performance.now();
          const current = viewShiftAt(now);
          runtime.viewShift = { x: current.x + shiftX, y: current.y + shiftY, started: now, duration: 620 };
        }
        if (pixelRatio !== renderedPixelRatio) labelCache.clear();
        renderedPixelRatio = pixelRatio;
        renderer.setPixelRatio(pixelRatio);
        renderer.setSize(width, height, false);
        camera.aspect = width / Math.max(1, height);
        camera.updateProjectionMatrix();
        labelCanvas.width = Math.round(width * pixelRatio);
        labelCanvas.height = Math.round(height * pixelRatio);
        labelCanvas.style.width = `${width}px`;
        labelCanvas.style.height = `${height}px`;
        projectionDirty = labelsDirty = true;
      };
      const resize = () => {
        pendingResize = { width: host.clientWidth, height: host.clientHeight };
        if (disposed || document.hidden) return;
        // Draw at the new size now: ResizeObserver runs before the browser paints, so waiting for the next frame
        // would show one frame of the old picture stretched to the new size (very visible when a panel toggles).
        cancelAnimationFrame(runtime.animation);
        renderFrame(performance.now());
      };
      const observer = new ResizeObserver(resize);
      const handleWindowResize = () => {
        pendingWindowRefit = true;
        resize();
        window.clearTimeout(windowResizeTimer);
        windowResizeTimer = window.setTimeout(() => {
          if (runtime.cameraTween || runtime.interacting) return;
          pendingWindowRefit = false;
          if (runtime.framedId) focusNode(runtime.framedId);
          else fitView(true);
        }, 180);
      };
      const cancelPendingWindowRefit = () => {
        pendingWindowRefit = false;
        window.clearTimeout(windowResizeTimer);
      };
      window.addEventListener('resize', handleWindowResize);

      const markNavigation = () => {
        runtime.navigating = true;
        projectionDirty = labelsDirty = true;
        requestFrame();
        window.clearTimeout(runtime.navigationTimer);
        runtime.navigationTimer = window.setTimeout(() => {
          if (runtime.interacting) return;
          runtime.navigating = false;
          pointerDirty = runtime.pointerX >= 0;
          requestFrame();
        }, 140);
      };
      const startNavigation = () => {
        cancelPendingWindowRefit();
        runtime.interacting = true;
        runtime.angularVelocity.set(0, 0);
        runtime.cameraTween = undefined;
        runtime.framedId = '';
        runtime.pendingFullFit = false;
        cancelAnimationFrame(runtime.clearFitFrame);
        runtime.hoveredId = '';
        runtime.hoverTarget = runtime.hoverMix = 0;
        pointerDirty = false;
        markNavigation();
      };
      const endNavigation = () => {
        runtime.interacting = false;
        markNavigation();
      };
      controls.addEventListener('start', startNavigation);
      controls.addEventListener('end', endNavigation);
      controls.addEventListener('change', markNavigation);

      const pointerMove = (event: PointerEvent) => {
        const rect = renderer.domElement.getBoundingClientRect();
        runtime.pointerX = event.clientX - rect.left;
        runtime.pointerY = event.clientY - rect.top;
        runtime.pointer.set(
          (runtime.pointerX / rect.width) * 2 - 1,
          -(runtime.pointerY / rect.height) * 2 + 1,
        );
        pointerDirty = !runtime.navigating;
        if (
          runtime.spinPointer &&
          runtime.pointerDown &&
          Math.hypot(
            event.clientX - runtime.pointerDown.x,
            event.clientY - runtime.pointerDown.y,
          ) >= 5 &&
          event.buttons & 1
        ) {
          if (!runtime.dragStarted) {
            runtime.dragStarted = true;
            runtime.interacting = true;
            runtime.navigating = true;
            runtime.hoveredId = '';
            runtime.hoverTarget = runtime.hoverMix = 0;
            runtime.cameraTween = undefined;
            runtime.pendingFullFit = false;
            cancelAnimationFrame(runtime.clearFitFrame);
          }
          const dx = event.clientX - runtime.spinPointer.x;
          const dy = event.clientY - runtime.spinPointer.y;
          if (dx || dy) {
            const up = new THREE.Vector3(0, 1, 0);
            const right = new THREE.Vector3(1, 0, 0).applyQuaternion(
              camera.quaternion,
            );
            // Positive screen movement rotates the visible surface in the same
            // direction as the pointer on both axes.
            graphRoot.rotateOnWorldAxis(up, dx * 0.006);
            graphRoot.rotateOnWorldAxis(right, dy * 0.006);
            const now = event.timeStamp || performance.now();
            const sampleDelta = now - runtime.lastDragTime;
            if (hasFreshVelocity(runtime.lastDragTime, now)) {
              const seconds = sampleDelta / 1000;
              runtime.angularVelocity.set(
                clampAngularSpeed((dx * 0.006) / seconds),
                clampAngularSpeed((dy * 0.006) / seconds),
              );
            } else {
              // A held pointer should not release with an old fling.
              runtime.angularVelocity.set(0, 0);
            }
            runtime.lastDragTime = now;
            runtime.spinPointer = { x: event.clientX, y: event.clientY };
            projectionDirty = labelsDirty = true;
            pointerDirty = false;
          }
        }
        if (!runtime.navigating) labelsDirty = true;
        requestFrame();
      };
      const pick = () => {
        pointerDirty = false;
        stats.picks++;
        camera.updateMatrixWorld();
        graphRoot.updateMatrixWorld(true);
        nodes.updateMatrixWorld();
        runtime.raycaster.setFromCamera(runtime.pointer, camera);
        const hits = runtime.raycaster
          .intersectObject(nodes, false)
          .filter(
            (hit) =>
              hit.instanceId !== undefined &&
              (propsRef.current.showHidden || !tables[hit.instanceId].hidden),
          );
        const selection = propsRef.current.selectedId;
        // Match the emphasis draw order: background context cannot steal a pick
        // from a highlighted node visible in front of it.
        const hit =
          hits.find((hit) => tables[hit.instanceId!].id === selection) ??
          hits.find((hit) =>
            adjacency.get(selection)?.has(tables[hit.instanceId!].id),
          ) ??
          hits[0];
        const next =
          hit?.instanceId === undefined ? '' : tables[hit.instanceId].id;
        if (next !== runtime.hoveredId) {
          runtime.hoveredId = next;
          runtime.hoverTarget = next ? 1 : 0;
          labelsDirty = true;
        }
      };
      const pointerLeave = () => {
        runtime.hoveredId = '';
        runtime.hoverTarget = 0;
        runtime.pointerX = -9999;
        pointerDirty = false;
        labelsDirty = true;
        requestFrame();
      };
      const click = () => {
        if (runtime.hoveredId) propsRef.current.onSelect(runtime.hoveredId);
        else if (propsRef.current.selectedId) propsRef.current.onClear();
      };
      const pointerDown = (event: PointerEvent) => {
        runtime.pointerDown = { x: event.clientX, y: event.clientY };
        if (event.button === 0) {
          cancelPendingWindowRefit();
          runtime.dragStarted = false;
          runtime.cameraTween = undefined;
          runtime.framedId = '';
          runtime.pendingFullFit = false;
          cancelAnimationFrame(runtime.clearFitFrame);
          cancelGraphMotion(runtime);
          runtime.spinPointer = { x: event.clientX, y: event.clientY };
          runtime.lastDragTime = event.timeStamp || performance.now();
          renderer.domElement.setPointerCapture(event.pointerId);
        }
      };
      const pointerUp = (event: PointerEvent) => {
        const start = runtime.pointerDown;
        const dragged = runtime.dragStarted;
        runtime.pointerDown = undefined;
        runtime.spinPointer = undefined;
        if (renderer.domElement.hasPointerCapture(event.pointerId))
          renderer.domElement.releasePointerCapture(event.pointerId);
        if (dragged) {
          runtime.dragStarted = false;
          runtime.interacting = true;
          runtime.navigating = true;
          window.clearTimeout(runtime.navigationTimer);
          const releasedAt = event.timeStamp || performance.now();
          if (!hasFreshVelocity(runtime.lastDragTime, releasedAt))
            runtime.angularVelocity.set(0, 0);
          if (
            propsRef.current.motionReduced ||
            runtime.angularVelocity.lengthSq() < 0.0004
          ) {
            cancelGraphMotion(runtime);
            pointerDirty = runtime.pointerX >= 0;
          }
          requestFrame();
          return;
        }
        if (
          start &&
          event.button === 0 &&
          Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5
        ) {
          pointerMove(event);
          pick();
          click();
        }
      };
      const pointerCancel = (event: PointerEvent) => {
        const dragged = runtime.dragStarted;
        runtime.pointerDown = undefined;
        runtime.spinPointer = undefined;
        runtime.angularVelocity.set(0, 0);
        runtime.dragStarted = false;
        if (renderer.domElement.hasPointerCapture(event.pointerId))
          renderer.domElement.releasePointerCapture(event.pointerId);
        if (dragged) endNavigation();
      };
      renderer.domElement.addEventListener('pointercancel', pointerCancel);
      renderer.domElement.addEventListener('pointermove', pointerMove);
      renderer.domElement.addEventListener('pointerleave', pointerLeave);
      renderer.domElement.addEventListener('pointerdown', pointerDown);
      renderer.domElement.addEventListener('pointerup', pointerUp);

      const buildLinks = (
        activeId: string,
        line: THREE.LineSegments,
        steps: number,
        progress = 1,
      ) => {
        const positions = line.geometry.getAttribute(
          'position',
        ) as THREE.BufferAttribute;
        let offset = 0;
        visibleLinks.forEach((link) => {
          if (
            !activeId ||
            (link.sourceId !== activeId && link.targetId !== activeId)
          )
            return;
          const sourceIndex = tableIndex.get(link.sourceId);
          const targetIndex = tableIndex.get(link.targetId);
          if (sourceIndex === undefined || targetIndex === undefined) return;
          const curve = curvePoints(
            displayPositions[sourceIndex],
            displayPositions[targetIndex],
            steps,
          );
          // Grow each line outwards from the active table.
          const points = partialCurve(
            link.sourceId === activeId ? curve : curve.reverse(),
            progress,
          );
          for (let index = 0; index < points.length - 1; index++) {
            const a = points[index],
              b = points[index + 1];
            positions.setXYZ(offset++, a.x, a.y, a.z);
            positions.setXYZ(offset++, b.x, b.y, b.z);
          }
        });
        line.geometry.setDrawRange(0, offset);
        positions.clearUpdateRanges();
        if (offset) positions.addUpdateRange(0, offset * 3);
        positions.needsUpdate = true;
      };

      const labelFont = 'ui-monospace, SFMono-Regular, Menlo, monospace';
      const getLabel = (
        name: string,
        kind: 'selected' | 'related' | 'hover' | 'near',
      ) => {
        const ratio = window.devicePixelRatio;
        const key = `${ratio}:${kind}:${name}`;
        const cached = labelCache.get(key);
        if (cached) return cached;
        const fontSize = kind === 'selected' ? 16 : kind === 'near' ? 11 : 13;
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d')!;
        const font = `${kind === 'selected' ? 700 : 600} ${fontSize}px ${labelFont}`;
        context.font = font;
        // Wrap long names rather than shrinking the text or widening past the viewport.
        const words = name.split(/(?<=[ _-])/);
        const lines: string[] = [];
        let line = '';
        for (const word of words) {
          for (const character of word) {
            if (context.measureText(line + character).width > 260 && line) {
              lines.push(line.trim());
              line = '';
            }
            line += character;
          }
        }
        if (line) lines.push(line.trim());
        if (!lines.length) lines.push(name);
        const labelWidth =
          Math.ceil(
            Math.max(...lines.map((text) => context.measureText(text).width)),
          ) + 18;
        const labelHeight = lines.length * (fontSize + 3) + 12;
        canvas.width = Math.ceil(labelWidth * ratio);
        canvas.height = Math.ceil(labelHeight * ratio);
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        context.fillStyle = kind === 'selected' ? '#222220' : '#f7f7f3';
        context.strokeStyle = kind === 'selected' ? '#222220' : '#c6c6bf';
        context.lineWidth = 1;
        context.beginPath();
        context.roundRect(0.5, 0.5, labelWidth - 1, labelHeight - 1, 5);
        context.fill();
        context.stroke();
        context.font = font;
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        context.fillStyle = kind === 'selected' ? '#fafaf6' : '#333330';
        lines.forEach((text, index) =>
          context.fillText(
            text,
            labelWidth / 2,
            6 + (index + 0.5) * (fontSize + 3),
          ),
        );
        const label = { canvas, width: labelWidth, height: labelHeight };
        // Bounded cache, reset on model or pixel-ratio changes.
        if (labelCache.size >= 512)
          labelCache.delete(labelCache.keys().next().value!);
        labelCache.set(key, label);
        stats.labelRasters++;
        return label;
      };

      const updateBlurBillboards = () => {
        const maskId = runtime.blurMaskId;
        if (!maskId) {
          blurNodes.count = 0;
          return;
        }
        graphRoot.updateMatrixWorld(true);
        const localBillboard = new THREE.Quaternion()
          .copy(graphRoot.quaternion)
          .invert()
          .multiply(camera.quaternion);
        let count = 0;
        currentTablesForBlur().forEach(({ table, index }) => {
          const degree = degreeMap.get(table.id) ?? 0;
          const size = 3.2 + Math.min(2.5, Math.sqrt(degree) * 0.72);
          tempScale.setScalar(size * 5.2);
          unitMatrix.compose(
            displayPositions[index],
            localBillboard,
            tempScale,
          );
          blurNodes.setMatrixAt(count++, unitMatrix);
        });
        blurNodes.count = count;
        blurNodes.instanceMatrix.needsUpdate = true;
      };
      const currentTablesForBlur = () =>
        tables
          .map((table, index) => ({ table, index }))
          .filter(
            ({ table }) =>
              (propsRef.current.showHidden || !table.hidden) &&
              table.id !== runtime.blurMaskId &&
              !adjacency.get(runtime.blurMaskId)?.has(table.id),
          );

      const renderFrame = (time: number) => {
        runtime.animation = 0;
        if (document.hidden) return;
        applyResize();
        const frameStarted = profiling ? performance.now() : 0;
        stats.frames++;
        const current = propsRef.current;
        if (
          current.motionReduced &&
          !runtime.spinPointer &&
          runtime.angularVelocity.lengthSq() > 0
        )
          cancelGraphMotion(runtime);
        const deltaSeconds = runtime.lastFrameTime
          ? Math.min(0.05, Math.max(0, (time - runtime.lastFrameTime) / 1000))
          : 0;
        runtime.lastFrameTime = time;
        if (
          !propsRef.current.motionReduced &&
          !runtime.spinPointer &&
          runtime.angularVelocity.lengthSq() > 0
        ) {
          const up = new THREE.Vector3(0, 1, 0);
          const right = new THREE.Vector3(1, 0, 0).applyQuaternion(
            camera.quaternion,
          );
          graphRoot.rotateOnWorldAxis(
            up,
            integratedVelocity(runtime.angularVelocity.x, deltaSeconds),
          );
          graphRoot.rotateOnWorldAxis(
            right,
            integratedVelocity(runtime.angularVelocity.y, deltaSeconds),
          );
          runtime.angularVelocity.set(
            decayVelocity(runtime.angularVelocity.x, deltaSeconds),
            decayVelocity(runtime.angularVelocity.y, deltaSeconds),
          );
          projectionDirty = labelsDirty = true;
          if (runtime.angularVelocity.lengthSq() < 0.0004) {
            cancelGraphMotion(runtime);
            pointerDirty = runtime.pointerX >= 0;
          }
        }
        // Idle drift, like a slow turntable: it starts half a second after the overview stops being used, ramps up,
        // and pauses while a table is hovered. Camera moves hold it back a little longer so they can settle.
        const busy =
          !!current.selectedId ||
          runtime.focusMix > 0 ||
          runtime.introStarted >= 0 ||
          !!runtime.spinPointer ||
          runtime.interacting ||
          runtime.angularVelocity.lengthSq() > 0;
        if (busy) runtime.lastActivity = time;
        if (runtime.cameraTween) runtime.lastActivity = Math.max(runtime.lastActivity, time + 600);
        const canDrift = !current.motionReduced && !busy && !runtime.cameraTween;
        runtime.driftMix = canDrift && !runtime.hoveredId ? driftStrength(time - runtime.lastActivity) : 0;
        if (runtime.driftMix > 0) {
          graphRoot.rotateOnWorldAxis(worldUp, IDLE_DRIFT_SPEED * runtime.driftMix * deltaSeconds);
          projectionDirty = labelsDirty = true;
          // Tables drift under a resting pointer, so check what it is over.
          if (runtime.pointerX >= 0) pointerDirty = true;
        } else if (canDrift && !runtime.hoveredId && !runtime.driftTimer) {
          // Nothing else is animating, so wake up when the drift is due.
          runtime.driftTimer = window.setTimeout(() => {
            runtime.driftTimer = 0;
            requestFrame();
          }, Math.max(16, IDLE_DRIFT_DELAY - (time - runtime.lastActivity) + 16));
        }
        if (runtime.introStarted === 0) {
          // Counted as played once it is actually drawn, so a mount that never painted doesn't use it up.
          runtime.introStarted = time;
          introducedModels.add(tables);
        }
        const introElapsed = runtime.introStarted > 0 ? time - runtime.introStarted : Infinity;
        if (current.motionReduced || introElapsed >= ENTRANCE_DURATION + ENTRANCE_STAGGER) runtime.introStarted = -1;
        const introRunning = runtime.introStarted > 0;
        const cameraChanged = controls.update();
        if (cameraChanged) projectionDirty = labelsDirty = true;
        if (pointerDirty && !runtime.navigating) pick();
        runtime.hoverMix +=
          (runtime.hoverTarget - runtime.hoverMix) *
          (propsRef.current.motionReduced ? 1 : 0.12);
        if (Math.abs(runtime.hoverTarget - runtime.hoverMix) < 0.001)
          runtime.hoverMix = runtime.hoverTarget;
        runtime.focusTarget = current.selectedId ? 1 : 0;
        runtime.focusMix +=
          (runtime.focusTarget - runtime.focusMix) *
          (current.motionReduced ? 1 : 0.16);
        if (Math.abs(runtime.focusTarget - runtime.focusMix) < 0.001)
          runtime.focusMix = runtime.focusTarget;
        if (current.selectedId !== runtime.lastSelectedId) {
          // Dismissal must stop an active coast before scheduling the full fit.
          cancelGraphMotion(runtime);
          cancelAnimationFrame(runtime.clearFitFrame);
          if (current.selectedId) {
            runtime.blurMaskId = current.selectedId;
            runtime.pendingFullFit = false;
          } else if (runtime.lastSelectedId) {
            // Wait one paint for the panel-closed viewport, then frame only if
            // no new selection or manual interaction has superseded the clear.
            runtime.pendingFullFit = true;
            runtime.clearFitFrame = requestAnimationFrame(() => {
              runtime.clearFitFrame = 0;
              if (
                runtime.pendingFullFit &&
                !runtime.interacting &&
                !propsRef.current.selectedId
              ) {
                runtime.pendingFullFit = false;
                fitView(true);
              }
            });
          }
          runtime.lastSelectedId = current.selectedId;
        }
        if (!current.selectedId && runtime.focusMix === 0) {
          runtime.blurMaskId = '';
          blurNodes.count = 0;
        }
        if (runtime.viewShift) {
          const shift = viewShiftAt(time);
          if (shift.done) {
            runtime.viewShift = undefined;
            camera.clearViewOffset();
          } else camera.setViewOffset(width, height, shift.x, shift.y, width, height);
          projectionDirty = labelsDirty = true;
        }
        if (runtime.cameraTween) {
          projectionDirty = labelsDirty = true;
          const t = Math.min(
            1,
            (time - runtime.cameraTween.started) / runtime.cameraTween.duration,
          );
          const eased = easeInOutCubic(t);
          if (runtime.cameraTween.pathSample)
            camera.position.copy(runtime.cameraTween.pathSample(eased));
          else
            camera.position.lerpVectors(
              runtime.cameraTween.from,
              runtime.cameraTween.to,
              eased,
            );
          controls.target.lerpVectors(
            runtime.cameraTween.fromTarget,
            runtime.cameraTween.lookAt,
            eased,
          );
          if (t >= 1) {
            controls.target.copy(runtime.cameraTween.lookAt);
            runtime.cameraTween = undefined;
            if (pendingWindowRefit && !runtime.interacting) {
              pendingWindowRefit = false;
              if (runtime.framedId) focusNode(runtime.framedId);
              else fitView(true);
            }
          }
          controls.update();
        }

        if (visibilityKey !== current.showHidden) {
          visibilityKey = current.showHidden;
          visibleLinks = linkRecords.filter(
            (link) =>
              current.showHidden ||
              (!tables[link.sourceIndex].hidden &&
                !tables[link.targetIndex].hidden),
          );
          adjacency.clear();
          degreeMap.clear();
          for (const link of visibleLinks) {
            for (const [id, other] of [
              [link.sourceId, link.targetId],
              [link.targetId, link.sourceId],
            ]) {
              degreeMap.set(id, (degreeMap.get(id) ?? 0) + 1);
              if (!adjacency.has(id)) adjacency.set(id, new Set());
              adjacency.get(id)!.add(other);
            }
          }
          if (
            !current.showHidden &&
            tables[tableIndex.get(runtime.hoveredId) ?? -1]?.hidden
          ) {
            runtime.hoveredId = '';
            runtime.hoverTarget = 0;
          }
        }
        const hoveredIndex = tableIndex.get(runtime.hoveredId);
        const hovered =
          hoveredIndex === undefined
            ? undefined
            : displayPositions[hoveredIndex];
        const nodeStateKey = `${current.showHidden}:${current.selectedId}:${runtime.hoveredId}:${runtime.hoverMix.toFixed(3)}:${runtime.focusMix.toFixed(3)}:${introRunning ? introElapsed : 'done'}`;
        const nodesChanged = nodeStateKey !== runtime.nodeStateKey;
        if (nodesChanged) {
          projectionDirty = labelsDirty = true;
          let emphasisCount = 0;
          current.tables.forEach((table, index) => {
            const selected = table.id === current.selectedId;
            const hover = table.id === runtime.hoveredId;
            const related =
              (adjacency.get(current.selectedId)?.has(table.id) ?? false) ||
              (!current.selectedId &&
                (adjacency.get(runtime.hoveredId)?.has(table.id) ?? false));
            tempPosition.set(table.x ?? 0, table.y ?? 0, table.z ?? 0);
            if (
              hovered &&
              related &&
              !current.selectedId &&
              !runtime.navigating
            ) {
              tempPosition.lerp(hovered, 0.085 * runtime.hoverMix);
            }
            const entrance = introRunning ? entranceProgress(introElapsed, centreRatios[index]) : 1;
            if (entrance < 1)
              tempPosition.sub(modelPivot).multiplyScalar(0.55 + 0.45 * entrance).add(modelPivot);
            displayPositions[index].copy(tempPosition);
            const degree = degreeMap.get(table.id) ?? 0;
            const size =
              ((selected ? 5.8 : hover ? 5 : 3.2) +
                Math.min(2.5, Math.sqrt(degree) * 0.72)) *
              entrance;
            tempScale.setScalar(current.showHidden || !table.hidden ? size : 0);
            unitMatrix.compose(tempPosition, tempQuaternion, tempScale);
            nodes.setMatrixAt(index, unitMatrix);
            if (
              !selected &&
              (hover || related) &&
              (current.showHidden || !table.hidden)
            ) {
              emphasisNodes.setMatrixAt(emphasisCount, unitMatrix);
              emphasisNodes.setColorAt(
                emphasisCount++,
                selected
                  ? color.selected
                  : hover
                    ? color.hovered
                    : color.related,
              );
            }
            const base =
              degree >= 5
                ? color.backgroundStrong
                : degree >= 2
                  ? color.backgroundMid
                  : color.background;
            const defocused =
              degree >= 5
                ? color.fadedStrong
                : degree >= 2
                  ? color.fadedMid
                  : color.faded;
            nodes.setColorAt(
              index,
              selected
                ? color.selected
                : hover
                  ? color.hovered
                  : related
                    ? color.related
                    : current.selectedId
                      ? base.clone().lerp(defocused, runtime.focusMix)
                      : base,
            );
          });
          const selectedIndex = tableIndex.get(current.selectedId);
          if (
            selectedIndex !== undefined &&
            (current.showHidden || !tables[selectedIndex].hidden)
          ) {
            nodes.getMatrixAt(selectedIndex, unitMatrix);
            emphasisNodes.setMatrixAt(emphasisCount, unitMatrix);
            emphasisNodes.setColorAt(emphasisCount++, color.selected);
          }
          emphasisNodes.count = emphasisCount;
          emphasisNodes.instanceMatrix.needsUpdate = true;
          if (emphasisNodes.instanceColor)
            emphasisNodes.instanceColor.needsUpdate = true;
          nodes.count = current.tables.length;
          nodes.instanceMatrix.needsUpdate = true;
          if (nodes.instanceColor) nodes.instanceColor.needsUpdate = true;
          nodes.computeBoundingSphere();
          runtime.nodeStateKey = nodeStateKey;
        }

        const blurOrientationKey = `${runtime.blurMaskId}:${graphRoot.quaternion
          .toArray()
          .map((value) => value.toFixed(4))
          .join(',')}:${camera.quaternion
          .toArray()
          .map((value) => value.toFixed(4))
          .join(',')}`;
        if (nodesChanged || blurOrientationKey !== runtime.blurOrientationKey) {
          updateBlurBillboards();
          runtime.blurOrientationKey = blurOrientationKey;
        }
        blurMaterial.opacity = 0.82 * runtime.focusMix;
        material.opacity = 1 - runtime.focusMix;
        // Invisible context must not occlude the blur pass. Once restored to
        // idle opacity it resumes normal depth behavior for dense overviews.
        material.depthWrite = runtime.focusMix < 0.001;

        // Curves live in graph space. Spin and defocus opacity must not rebuild
        // their buffers; only topology and hover displacement affect them.
        // Lines grow out from a newly hovered or selected table.
        const growKey = current.selectedId || runtime.hoveredId;
        if (growKey !== runtime.linkGrowKey) {
          runtime.linkGrowKey = growKey;
          runtime.linkGrowStarted = time;
        }
        const linkProgress =
          current.motionReduced || !growKey
            ? 1
            : easeOutCubic((time - runtime.linkGrowStarted) / LINK_GROW_DURATION);
        const linkStateKey = (current.selectedId
          ? `${current.showHidden}:${current.selectedId}`
          : `${current.showHidden}:${runtime.hoveredId}:${runtime.hoverMix.toFixed(3)}`) +
          // The entrance moves the tables for longer than the lines take to grow, so follow it until it ends.
          `:${linkProgress.toFixed(3)}:${introRunning ? introElapsed : 'done'}`;
        if (linkStateKey !== runtime.linkStateKey) {
          stats.curveBuilds++;
          buildLinks(current.selectedId, selectedLinks, 7, linkProgress);
          buildLinks(
            !current.selectedId && runtime.hoveredId !== current.selectedId
              ? runtime.hoveredId
              : '',
            hoverLinks,
            6,
            linkProgress,
          );
          // Particles travel the finished lines only.
          particleCurves = linkProgress < 1 ? [] : visibleLinks
            .filter(
              (link) =>
                (current.selectedId &&
                  (link.sourceId === current.selectedId ||
                    link.targetId === current.selectedId)) ||
                (!current.selectedId &&
                  runtime.hoveredId &&
                  (link.sourceId === runtime.hoveredId ||
                    link.targetId === runtime.hoveredId)),
            )
            .map((link) =>
              curvePoints(
                displayPositions[link.sourceIndex],
                displayPositions[link.targetIndex],
                12,
              ),
            );
          runtime.linkStateKey = linkStateKey;
        }

        let particleIndex = 0;
        // Camera easing triggers OrbitControls change events. Do not let that
        // transient navigation state suppress the selected neighborhood's
        // decorative particles once motion has been explicitly enabled.
        if (!current.motionReduced) {
          particleCurves.forEach((points) => {
            for (let p = 0; p < 2; p++) {
              const phase =
                ((time * 0.00016 + p * 0.5 + particleIndex * 0.07) % 1) *
                (points.length - 1);
              const a = Math.floor(phase),
                mix = phase - a;
              tempPosition.lerpVectors(
                points[a],
                points[Math.min(points.length - 1, a + 1)],
                mix,
              );
              tempScale.setScalar(0.75);
              unitMatrix.compose(tempPosition, tempQuaternion, tempScale);
              particles.setMatrixAt(particleIndex++, unitMatrix);
            }
          });
        }
        particles.count = particleIndex;
        if (particleIndex) particles.instanceMatrix.needsUpdate = true;

        // The selected table keeps its ring while another table is hovered.
        const hoverRingId = runtime.hoveredId === current.selectedId ? '' : runtime.hoveredId;
        if (hoverRingId !== runtime.hoverRingId) {
          runtime.hoverRingId = hoverRingId;
          runtime.hoverRingStarted = time;
        }
        if (current.selectedId !== runtime.selectedRingId) {
          runtime.selectedRingId = current.selectedId;
          runtime.selectedRingStarted = time;
        }
        const ringAnimating =
          !current.motionReduced &&
          ((!!hoverRingId && time - runtime.hoverRingStarted < FOCUS_RING_DURATION) ||
            (!!current.selectedId && time - runtime.selectedRingStarted < FOCUS_RING_DURATION));
        if (ringAnimating) labelsDirty = true;

        if (ctx && labelsDirty) {
          stats.labelDraws++;
          labelsDirty = false;
          camera.updateMatrixWorld();
          const ratio = window.devicePixelRatio;
          ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
          ctx.clearRect(
            0,
            0,
            labelCanvas.width / ratio,
            labelCanvas.height / ratio,
          );
          const focalPixels =
            height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
          for (let index = 0; index < projected.length; index++) {
            const item = projected[index];
            if (projectionDirty) {
              const view = graphContent
                .localToWorld(tempPosition.copy(displayPositions[index]))
                .applyMatrix4(camera.matrixWorldInverse);
              item.depth = -view.z;
              const pos = view.applyMatrix4(camera.projectionMatrix);
              item.x = ((pos.x + 1) * width) / 2;
              item.y = ((-pos.y + 1) * height) / 2;
              item.visible =
                item.depth > 0 &&
                pos.z >= -1 &&
                pos.z <= 1 &&
                item.x >= 0 &&
                item.x <= width &&
                item.y >= 0 &&
                item.y <= height;
              const degree = degreeMap.get(item.table.id) ?? 0;
              const radius =
                (item.table.id === current.selectedId
                  ? 5.8
                  : item.table.id === runtime.hoveredId
                    ? 5
                    : 3.2) + Math.min(2.5, Math.sqrt(degree) * 0.72);
              item.radius = (radius * focalPixels) / Math.max(1, item.depth);
            }
            item.distance = Math.hypot(
              item.x - runtime.pointerX,
              item.y - runtime.pointerY,
            );
          }
          projectionDirty = false;
          // Focus rings: thin dashed circles that fade in and tighten around the selected and the hovered table.
          for (const [id, started] of [
            [current.selectedId, runtime.selectedRingStarted],
            [hoverRingId, runtime.hoverRingStarted],
          ] as const) {
            const ringItem = id ? projected[tableIndex.get(id) ?? -1] : undefined;
            if (!ringItem?.visible || (!current.showHidden && ringItem.table.hidden)) continue;
            const ring = focusRing(current.motionReduced ? Infinity : time - started);
            ctx.save();
            ctx.globalAlpha = 0.6 * ring.opacity;
            ctx.strokeStyle = '#3d3d39';
            ctx.lineWidth = 1;
            ctx.setLineDash([2.5, 3.5]);
            ctx.beginPath();
            ctx.arc(ringItem.x, ringItem.y, ringItem.radius + ring.gap, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }
          const selectedNeighbors = adjacency.get(current.selectedId);
          if (profiling) {
            const neighborhood = projected.filter(
              (item) =>
                (current.showHidden || !item.table.hidden) &&
                (item.table.id === current.selectedId ||
                  selectedNeighbors?.has(item.table.id)),
            );
            stats.neighborhoodTotal = neighborhood.length;
            stats.neighborhoodOnScreen = neighborhood.filter(
              (item) => item.visible,
            ).length;
            stats.labelsPlaced = 0;
            stats.labelIds = [];
          }
          const hoverRelativeIds = new Set(
            !current.selectedId && !runtime.navigating
              ? projected
                  .filter(
                    (item) =>
                      item.visible &&
                      (current.showHidden || !item.table.hidden) &&
                      adjacency.get(runtime.hoveredId)?.has(item.table.id),
                  )
                  .sort((a, b) => a.distance - b.distance)
                  .slice(0, 12)
                  .map((item) => item.table.id)
              : [],
          );
          const candidates = projected
            .filter(
              (item) =>
                item.visible &&
                (current.showHidden || !item.table.hidden) &&
                (item.table.id === current.selectedId ||
                  item.table.id === runtime.hoveredId ||
                  selectedNeighbors?.has(item.table.id) ||
                  (!current.selectedId && hoverRelativeIds.has(item.table.id))),
            )
            .sort((a, b) => {
              const priority = (id: string) =>
                id === current.selectedId
                  ? 0
                  : id === runtime.hoveredId
                    ? 1
                    : selectedNeighbors?.has(id)
                      ? 2
                      : 3;
              return (
                priority(a.table.id) - priority(b.table.id) ||
                a.table.id.localeCompare(b.table.id)
              );
            });
          type Rect = { x: number; y: number; width: number; height: number };
          const placed: Rect[] = [];
          // Keep graph labels away from the model/search controls and header.
          const controlsElement = host
            .closest('main')
            ?.querySelector('.control-stack');
          if (controlsElement) {
            const bounds = controlsElement.getBoundingClientRect();
            const origin = host.getBoundingClientRect();
            placed.push({
              x: bounds.left - origin.left - 8,
              y: bounds.top - origin.top - 8,
              width: bounds.width + 16,
              height: bounds.height + 16,
            });
          }
          const overlaps = (a: Rect, b: Rect) =>
            a.x < b.x + b.width + 5 &&
            a.x + a.width + 5 > b.x &&
            a.y < b.y + b.height + 5 &&
            a.y + a.height + 5 > b.y;
          for (const item of candidates) {
            const selected = item.table.id === current.selectedId;
            const hover = item.table.id === runtime.hoveredId;
            const label = getLabel(
              item.table.name,
              selected
                ? 'selected'
                : hover
                  ? 'hover'
                  : selectedNeighbors?.has(item.table.id) ||
                      hoverRelativeIds.has(item.table.id)
                    ? 'related'
                    : 'near',
            );
            let position: Rect | undefined;
            const gap = item.radius + 9;
            for (const extra of [0, 25, 50]) {
              const options = [
                {
                  x: item.x - label.width / 2,
                  y: item.y - gap - label.height - extra,
                },
                { x: item.x - label.width / 2, y: item.y + gap + extra },
                { x: item.x + gap + extra, y: item.y - label.height / 2 },
                {
                  x: item.x - gap - label.width - extra,
                  y: item.y - label.height / 2,
                },
              ];
              for (const option of options) {
                const rect = {
                  ...option,
                  width: label.width,
                  height: label.height,
                };
                if (
                  rect.x >= 8 &&
                  rect.y >= 80 &&
                  rect.x + rect.width <= width - 8 &&
                  rect.y + rect.height <= height - 50 &&
                  !placed.some((other) => overlaps(rect, other))
                ) {
                  position = rect;
                  break;
                }
              }
              if (position) break;
            }
            // Selection and direct hover always have a readable label, even in dense neighborhoods.
            if (!position && (selected || hover))
              position = {
                x: Math.max(
                  8,
                  Math.min(width - label.width - 8, item.x - label.width / 2),
                ),
                y: Math.max(
                  80,
                  Math.min(height - label.height - 50, item.y + gap),
                ),
                width: label.width,
                height: label.height,
              };
            if (!position) continue;
            placed.push(position);
            stats.labelsPlaced++;
            if (profiling) stats.labelIds.push(item.table.id);
            const anchorX = Math.max(
              position.x,
              Math.min(position.x + position.width, item.x),
            );
            const anchorY = Math.max(
              position.y,
              Math.min(position.y + position.height, item.y),
            );
            ctx.strokeStyle = selected ? '#333330' : '#8c8c84';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(item.x, item.y);
            ctx.lineTo(anchorX, anchorY);
            ctx.stroke();
            ctx.drawImage(
              label.canvas,
              position.x,
              position.y,
              label.width,
              label.height,
            );
          }
        }
        renderer.render(scene, camera);
        if (profiling) {
          host.dataset.graphStats = JSON.stringify({
            ...stats,
            lastFrameMs: performance.now() - frameStarted,
            particles: particleIndex,
            calls: renderer.info.render.calls,
            camera: camera.position.toArray(),
            target: controls.target.toArray(),
            rootQuaternion: graphRoot.quaternion.toArray(),
            rootPivot: graphRoot.position.toArray(),
            spinning: Boolean(runtime.spinPointer),
            drift: { mix: runtime.driftMix, busy, intro: runtime.introStarted },
            geometries: renderer.info.memory.geometries,
          });
        }
        if (
          cameraChanged ||
          runtime.cameraTween ||
          runtime.viewShift ||
          (!runtime.spinPointer && runtime.angularVelocity.lengthSq() > 0) ||
          runtime.hoverMix !== runtime.hoverTarget ||
          runtime.focusMix !== runtime.focusTarget ||
          particleIndex > 0 ||
          introRunning ||
          runtime.driftMix > 0 ||
          ringAnimating ||
          linkProgress < 1
        )
          requestFrame();
        else if (!current.motionReduced && !current.selectedId && !runtime.hoveredId && !runtime.driftTimer) {
          // Whatever kept the overview busy settled during this frame, after the drift was decided:
          // come back when the drift is due, or the graph would sit still until the pointer moves.
          runtime.driftTimer = window.setTimeout(() => {
            runtime.driftTimer = 0;
            requestFrame();
          }, Math.max(16, IDLE_DRIFT_DELAY - (time - runtime.lastActivity) + 16));
        }
      };
      const visibilityChange = () => {
        if (document.hidden) {
          cancelGraphMotion(runtime);
          cancelAnimationFrame(runtime.animation);
          runtime.animation = 0;
        } else {
          projectionDirty = labelsDirty = true;
          requestFrame();
        }
      };
      document.addEventListener('visibilitychange', visibilityChange);
      // Size only; the first frame is drawn below, after the initial fit.
      pendingResize = { width: host.clientWidth, height: host.clientHeight };
      observer.observe(host);
      fitView();
      requestFrame();

      return () => {
        disposed = true;
        document.removeEventListener('visibilitychange', visibilityChange);
        window.removeEventListener('resize', handleWindowResize);
        cancelAnimationFrame(runtime.animation);
        cancelAnimationFrame(runtime.clearFitFrame);
        window.clearTimeout(runtime.navigationTimer);
        window.clearTimeout(runtime.driftTimer);
        window.clearTimeout(windowResizeTimer);
        observer.disconnect();
        controls.removeEventListener('start', startNavigation);
        controls.removeEventListener('end', endNavigation);
        controls.removeEventListener('change', markNavigation);
        controls.dispose();
        renderer.domElement.removeEventListener('pointercancel', pointerCancel);
        renderer.domElement.removeEventListener('pointermove', pointerMove);
        renderer.domElement.removeEventListener('pointerleave', pointerLeave);
        renderer.domElement.removeEventListener('pointerdown', pointerDown);
        renderer.domElement.removeEventListener('pointerup', pointerUp);
        emphasisNodes.dispose();
        emphasisMaterial.dispose();
        blurNodes.dispose();
        (blurNodes.geometry as THREE.BufferGeometry).dispose();
        blurMaterial.dispose();
        blurTexture.dispose();
        nodes.dispose();
        particles.dispose();
        geometry.dispose();
        material.dispose();
        matcapTexture.dispose();
        selectedLinks.geometry.dispose();
        (selectedLinks.material as THREE.Material).dispose();
        hoverLinks.geometry.dispose();
        (hoverLinks.material as THREE.Material).dispose();
        particleGeometry.dispose();
        particleMaterial.dispose();
        renderer.dispose();
        // This renderer owns its canvas and will never be reused after teardown.
        // Release the context explicitly instead of waiting for browser GC.
        renderer.forceContextLoss();
        renderer.domElement.remove();
        runtimeRef.current = null;
      };
    }, [attempt, fitView, focusNode, links, tables]);

    useEffect(() => {
      if (selectedId) focusNode(selectedId);
    }, [focusNode, selectedId, showHidden]);

    return (
      <div ref={hostRef} className="premium-graph">
        <canvas
          ref={labelCanvasRef}
          className="premium-labels"
          aria-hidden="true"
        />
        {unavailable && (
          <div className="graph-unavailable" role="alert">
            <h2>{attempt ? 'The graph still can’t start' : 'The graph can’t start'}</h2>
            <p>
              This browser could not start 3D graphics. Restarting the browser usually fixes it. Search, table details
              and Measure lineage still work.
            </p>
            <button type="button" onClick={() => setAttempt(attempt + 1)}>Try again</button>
          </div>
        )}
      </div>
    );
  },
);
