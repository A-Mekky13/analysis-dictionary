'use client';

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { ModelLink, ModelTable } from '@/lib/model-types';

export type PremiumGraphHandle = {
  fitView: () => void;
  focusNode: (id: string) => void;
};

type Props = {
  tables: ModelTable[];
  links: ModelLink[];
  selectedId: string;
  motionReduced: boolean;
  onSelect: (id: string) => void;
};

type Runtime = {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  nodes: THREE.InstancedMesh;
  selectedLinks: THREE.LineSegments;
  hoverLinks: THREE.LineSegments;
  particles: THREE.InstancedMesh;
  raycaster: THREE.Raycaster;
  pointer: THREE.Vector2;
  animation: number;
  hoveredId: string;
  hoverMix: number;
  hoverTarget: number;
  pointerX: number;
  pointerY: number;
  navigating: boolean;
  navigationTimer: number;
  nodeStateKey: string;
  linkStateKey: string;
  pointerDown?: { x: number; y: number };
  cameraTween?: {
    from: THREE.Vector3;
    to: THREE.Vector3;
    lookAt: THREE.Vector3;
    started: number;
    duration: number;
  };
};

const color = {
  background: new THREE.Color('#d7d7d2'),
  backgroundMid: new THREE.Color('#c3c3bd'),
  backgroundStrong: new THREE.Color('#a8a8a2'),
  selected: new THREE.Color('#171716'),
  hovered: new THREE.Color('#3d3d39'),
  related: new THREE.Color('#74746f'),
};
const unitMatrix = new THREE.Matrix4();
const tempPosition = new THREE.Vector3();
const tempScale = new THREE.Vector3();
const tempQuaternion = new THREE.Quaternion();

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
    { tables, links, selectedId, motionReduced, onSelect },
    ref,
  ) {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const labelCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const runtimeRef = useRef<Runtime | null>(null);
    const propsRef = useRef({
      tables,
      links,
      selectedId,
      motionReduced,
      onSelect,
    });
    useEffect(() => {
      propsRef.current = { tables, links, selectedId, motionReduced, onSelect };
    }, [links, motionReduced, onSelect, selectedId, tables]);

    const fitView = useCallback(() => {
      const runtime = runtimeRef.current;
      const currentTables = propsRef.current.tables;
      if (!runtime || currentTables.length === 0) return;
      const box = new THREE.Box3();
      currentTables.forEach((table) =>
        box.expandByPoint(
          new THREE.Vector3(table.x ?? 0, table.y ?? 0, table.z ?? 0),
        ),
      );
      const sphere = box.getBoundingSphere(new THREE.Sphere());
      const distance = Math.max(
        210,
        sphere.radius /
          Math.tan(THREE.MathUtils.degToRad(runtime.camera.fov / 2)),
      );
      runtime.camera.position.set(
        sphere.center.x,
        sphere.center.y,
        sphere.center.z + distance * 0.82,
      );
      runtime.controls.target.copy(sphere.center);
      runtime.controls.update();
    }, []);

    const focusNode = useCallback((id: string) => {
      const runtime = runtimeRef.current;
      const table = propsRef.current.tables.find((item) => item.id === id);
      if (!runtime || !table) return;
      const lookAt = new THREE.Vector3(
        table.x ?? 0,
        table.y ?? 0,
        table.z ?? 0,
      );
      const direction = runtime.camera.position
        .clone()
        .sub(runtime.controls.target)
        .normalize();
      runtime.cameraTween = {
        from: runtime.camera.position.clone(),
        to: lookAt.clone().add(direction.multiplyScalar(270)),
        lookAt,
        started: performance.now(),
        duration: propsRef.current.motionReduced ? 1 : 620,
      };
    }, []);

    useImperativeHandle(ref, () => ({ fitView, focusNode }));

    useEffect(() => {
      const host = hostRef.current;
      const labelCanvas = labelCanvasRef.current;
      if (!host || !labelCanvas) return;

      const renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: 'high-performance',
      });
      renderer.setClearColor('#f3f3f0');
      renderer.setPixelRatio(window.devicePixelRatio);
      renderer.domElement.className = 'premium-graph-webgl';
      host.insertAdjacentElement('afterbegin', renderer.domElement);
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 5000);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.085;
      controls.rotateSpeed = 0.72;
      controls.zoomSpeed = 0.85;
      controls.panSpeed = 0.65;

      const tableIndex = new Map(
        tables.map((table, index) => [table.id, index]),
      );
      const degreeMap = new Map<string, number>();
      const adjacency = new Map<string, Set<string>>();
      const linkRecords = links.flatMap((link) => {
        const source = tables[tableIndex.get(endpointId(link.source)) ?? -1];
        const target = tables[tableIndex.get(endpointId(link.target)) ?? -1];
        if (!source || !target) return [];
        degreeMap.set(source.id, (degreeMap.get(source.id) ?? 0) + 1);
        degreeMap.set(target.id, (degreeMap.get(target.id) ?? 0) + 1);
        if (!adjacency.has(source.id)) adjacency.set(source.id, new Set());
        if (!adjacency.has(target.id)) adjacency.set(target.id, new Set());
        adjacency.get(source.id)!.add(target.id);
        adjacency.get(target.id)!.add(source.id);
        return [{ sourceId: source.id, targetId: target.id }];
      });
      const displayPositions = tables.map(
        (table) => new THREE.Vector3(table.x ?? 0, table.y ?? 0, table.z ?? 0),
      );

      const geometry = new THREE.SphereGeometry(1, 12, 10);
      const material = new THREE.MeshBasicMaterial({ color: '#ffffff' });
      const nodes = new THREE.InstancedMesh(
        geometry,
        material,
        Math.max(1, tables.length),
      );
      nodes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      scene.add(nodes);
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
      scene.add(selectedLinks, hoverLinks);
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
      scene.add(particles);

      const runtime: Runtime = {
        renderer,
        scene,
        camera,
        controls,
        nodes,
        selectedLinks,
        hoverLinks,
        particles,
        raycaster: new THREE.Raycaster(),
        pointer: new THREE.Vector2(),
        animation: 0,
        hoveredId: '',
        hoverMix: 0,
        hoverTarget: 0,
        pointerX: -9999,
        pointerY: -9999,
        navigating: false,
        navigationTimer: 0,
        nodeStateKey: '',
        linkStateKey: '',
      };
      runtimeRef.current = runtime;

      const resize = () => {
        const width = host.clientWidth,
          height = host.clientHeight;
        renderer.setSize(width, height, false);
        camera.aspect = width / Math.max(1, height);
        camera.updateProjectionMatrix();
        labelCanvas.width = Math.round(width * window.devicePixelRatio);
        labelCanvas.height = Math.round(height * window.devicePixelRatio);
        labelCanvas.style.width = `${width}px`;
        labelCanvas.style.height = `${height}px`;
      };
      resize();
      const observer = new ResizeObserver(resize);
      observer.observe(host);
      fitView();

      const markNavigation = () => {
        runtime.navigating = true;
        window.clearTimeout(runtime.navigationTimer);
        runtime.navigationTimer = window.setTimeout(() => {
          runtime.navigating = false;
        }, 140);
      };
      controls.addEventListener('change', markNavigation);

      const pointerMove = (event: PointerEvent) => {
        const rect = renderer.domElement.getBoundingClientRect();
        runtime.pointerX = event.clientX - rect.left;
        runtime.pointerY = event.clientY - rect.top;
        runtime.pointer.set(
          (runtime.pointerX / rect.width) * 2 - 1,
          -(runtime.pointerY / rect.height) * 2 + 1,
        );
        runtime.raycaster.setFromCamera(runtime.pointer, camera);
        const hit = runtime.raycaster.intersectObject(nodes, false)[0];
        const next =
          hit?.instanceId === undefined
            ? ''
            : (propsRef.current.tables[hit.instanceId]?.id ?? '');
        if (next !== runtime.hoveredId) {
          runtime.hoveredId = next;
          runtime.hoverTarget = next ? 1 : 0;
        }
      };
      const pointerLeave = () => {
        runtime.hoveredId = '';
        runtime.hoverTarget = 0;
        runtime.pointerX = -9999;
      };
      const click = () => {
        if (runtime.hoveredId) propsRef.current.onSelect(runtime.hoveredId);
      };
      const pointerDown = (event: PointerEvent) => {
        runtime.pointerDown = { x: event.clientX, y: event.clientY };
      };
      const pointerUp = (event: PointerEvent) => {
        const start = runtime.pointerDown;
        runtime.pointerDown = undefined;
        if (
          start &&
          Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5
        )
          click();
      };
      renderer.domElement.addEventListener('pointermove', pointerMove);
      renderer.domElement.addEventListener('pointerleave', pointerLeave);
      renderer.domElement.addEventListener('pointerdown', pointerDown);
      renderer.domElement.addEventListener('pointerup', pointerUp);

      const buildLinks = (
        activeId: string,
        line: THREE.LineSegments,
        steps: number,
      ) => {
        const positions: number[] = [];
        linkRecords.forEach((link) => {
          if (
            !activeId ||
            (link.sourceId !== activeId && link.targetId !== activeId)
          )
            return;
          const sourceIndex = tableIndex.get(link.sourceId);
          const targetIndex = tableIndex.get(link.targetId);
          if (sourceIndex === undefined || targetIndex === undefined) return;
          const points = curvePoints(
            displayPositions[sourceIndex],
            displayPositions[targetIndex],
            steps,
          );
          for (let index = 0; index < points.length - 1; index++) {
            positions.push(
              ...points[index].toArray(),
              ...points[index + 1].toArray(),
            );
          }
        });
        line.geometry.setAttribute(
          'position',
          new THREE.Float32BufferAttribute(positions, 3),
        );
        line.geometry.computeBoundingSphere();
      };

      const labelFont = 'ui-monospace, SFMono-Regular, Menlo, monospace';

      const renderFrame = (time: number) => {
        runtime.animation = requestAnimationFrame(renderFrame);
        controls.update();
        runtime.hoverMix +=
          (runtime.hoverTarget - runtime.hoverMix) *
          (propsRef.current.motionReduced ? 1 : 0.12);
        if (runtime.cameraTween) {
          const t = Math.min(
            1,
            (time - runtime.cameraTween.started) / runtime.cameraTween.duration,
          );
          const eased = 1 - Math.pow(1 - t, 3);
          camera.position.lerpVectors(
            runtime.cameraTween.from,
            runtime.cameraTween.to,
            eased,
          );
          controls.target.lerp(runtime.cameraTween.lookAt, 0.2);
          if (t >= 1) runtime.cameraTween = undefined;
        }

        const current = propsRef.current;
        const neighbors = new Set<string>([
          ...(adjacency.get(current.selectedId) ?? []),
          ...(adjacency.get(runtime.hoveredId) ?? []),
        ]);
        const hoveredIndex = tableIndex.get(runtime.hoveredId);
        const hovered =
          hoveredIndex === undefined
            ? undefined
            : displayPositions[hoveredIndex];
        const nodeStateKey = `${current.selectedId}:${runtime.hoveredId}:${runtime.navigating}:${runtime.hoverMix.toFixed(3)}`;
        if (nodeStateKey !== runtime.nodeStateKey) {
          current.tables.forEach((table, index) => {
            const selected = table.id === current.selectedId;
            const hover = table.id === runtime.hoveredId;
            const related = neighbors.has(table.id);
            tempPosition.set(table.x ?? 0, table.y ?? 0, table.z ?? 0);
            if (hovered && related && !runtime.navigating) {
              tempPosition.lerp(hovered, 0.085 * runtime.hoverMix);
            }
            displayPositions[index].copy(tempPosition);
            const degree = degreeMap.get(table.id) ?? 0;
            const size =
              (selected ? 5.8 : hover ? 5 : 3.2) +
              Math.min(2.5, Math.sqrt(degree) * 0.72);
            tempScale.setScalar(size);
            unitMatrix.compose(tempPosition, tempQuaternion, tempScale);
            nodes.setMatrixAt(index, unitMatrix);
            nodes.setColorAt(
              index,
              selected
                ? color.selected
                : hover
                  ? color.hovered
                  : related
                    ? color.related
                    : degree >= 5
                      ? color.backgroundStrong
                      : degree >= 2
                        ? color.backgroundMid
                        : color.background,
            );
          });
          nodes.count = current.tables.length;
          nodes.instanceMatrix.needsUpdate = true;
          if (nodes.instanceColor) nodes.instanceColor.needsUpdate = true;
          runtime.nodeStateKey = nodeStateKey;
        }

        const linkStateKey = `${current.selectedId}:${runtime.hoveredId}:${runtime.navigating}:${runtime.hoverMix.toFixed(2)}`;
        if (linkStateKey !== runtime.linkStateKey) {
          buildLinks(
            current.selectedId,
            selectedLinks,
            runtime.navigating ? 2 : 7,
          );
          buildLinks(
            runtime.hoveredId !== current.selectedId ? runtime.hoveredId : '',
            hoverLinks,
            runtime.navigating ? 2 : 6,
          );
          runtime.linkStateKey = linkStateKey;
        }

        let particleIndex = 0;
        if (!current.motionReduced && !runtime.navigating) {
          const activeIds = [current.selectedId, runtime.hoveredId].filter(
            Boolean,
          );
          linkRecords.forEach((link) => {
            if (
              !activeIds.some(
                (id) => link.sourceId === id || link.targetId === id,
              )
            )
              return;
            const sourceIndex = tableIndex.get(link.sourceId);
            const targetIndex = tableIndex.get(link.targetId);
            if (sourceIndex === undefined || targetIndex === undefined) return;
            const points = curvePoints(
              displayPositions[sourceIndex],
              displayPositions[targetIndex],
              12,
            );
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
        particles.instanceMatrix.needsUpdate = true;

        const ctx = labelCanvas.getContext('2d');
        if (ctx) {
          const ratio = window.devicePixelRatio;
          ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
          ctx.clearRect(
            0,
            0,
            labelCanvas.width / ratio,
            labelCanvas.height / ratio,
          );
          const projected = current.tables.map((table, index) => {
            const pos = tempPosition
              .copy(displayPositions[index])
              .project(camera);
            return {
              table,
              x: ((pos.x + 1) * host.clientWidth) / 2,
              y: ((-pos.y + 1) * host.clientHeight) / 2,
              distance: Math.hypot(
                ((pos.x + 1) * host.clientWidth) / 2 - runtime.pointerX,
                ((-pos.y + 1) * host.clientHeight) / 2 - runtime.pointerY,
              ),
            };
          });
          const labelIds = new Set<string>(
            [current.selectedId, runtime.hoveredId, ...neighbors].filter(
              Boolean,
            ),
          );
          projected
            .filter((item) => item.distance < 170)
            .sort((a, b) => a.distance - b.distance)
            .slice(0, 15)
            .forEach((item) => labelIds.add(item.table.id));
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          projected
            .filter((item) => labelIds.has(item.table.id))
            .forEach(({ table, x, y }) => {
              const emphasis =
                table.id === current.selectedId ||
                table.id === runtime.hoveredId;
              ctx.font = `${emphasis ? 600 : 500} ${emphasis ? 12 : 10}px ${labelFont}`;
              ctx.lineWidth = emphasis ? 4 : 3;
              ctx.strokeStyle = emphasis ? '#222220' : '#f3f3f0';
              ctx.fillStyle = emphasis ? '#f7f7f3' : '#595954';
              ctx.strokeText(table.name.toUpperCase(), x, y);
              ctx.fillText(table.name.toUpperCase(), x, y);
            });
        }
        renderer.render(scene, camera);
      };
      runtime.animation = requestAnimationFrame(renderFrame);

      return () => {
        cancelAnimationFrame(runtime.animation);
        window.clearTimeout(runtime.navigationTimer);
        observer.disconnect();
        controls.removeEventListener('change', markNavigation);
        controls.dispose();
        renderer.domElement.removeEventListener('pointermove', pointerMove);
        renderer.domElement.removeEventListener('pointerleave', pointerLeave);
        renderer.domElement.removeEventListener('pointerdown', pointerDown);
        renderer.domElement.removeEventListener('pointerup', pointerUp);
        geometry.dispose();
        material.dispose();
        selectedLinks.geometry.dispose();
        (selectedLinks.material as THREE.Material).dispose();
        hoverLinks.geometry.dispose();
        (hoverLinks.material as THREE.Material).dispose();
        particleGeometry.dispose();
        particleMaterial.dispose();
        renderer.dispose();
        renderer.domElement.remove();
        runtimeRef.current = null;
      };
    }, [fitView, links, tables]);

    useEffect(() => {
      if (selectedId) focusNode(selectedId);
    }, [focusNode, selectedId]);

    return (
      <div ref={hostRef} className="premium-graph">
        <canvas
          ref={labelCanvasRef}
          className="premium-labels"
          aria-hidden="true"
        />
      </div>
    );
  },
);
