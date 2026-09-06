import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera, Quaternion, Euler, Matrix4, Vector3 } from 'three';
import { fitNeighborhood, transformGraphPoints } from '../lib/graph-camera.ts';

test('fits every relative with label margins across aspect ratios and orientations', () => {
  const points = [
    new Vector3(-300, 20, 180),
    new Vector3(400, -200, -220),
    new Vector3(10, 300, 300),
    new Vector3(0, 0, 0),
  ];
  for (const [width, height] of [
    [840, 720],
    [450, 900],
    [1600, 600],
  ]) {
    for (const angle of [0, 0.7, 2.1]) {
      const orientation = new Quaternion().setFromEuler(
        new Euler(0.3, angle, 0),
      );
      const fit = fitNeighborhood(points, orientation, 45, width, height);
      const camera = new PerspectiveCamera(45, width / height, 0.1, 5000);
      camera.quaternion.copy(orientation);
      camera.position.copy(fit.position);
      camera.updateMatrixWorld();
      for (const point of points) {
        const projected = point.clone().project(camera);
        assert.ok(
          Math.abs(projected.x) < 1 - (2 * Math.min(155, width * 0.22)) / width,
        );
        assert.ok(
          Math.abs(projected.y) <
            1 - (2 * Math.min(85, height * 0.22)) / height,
        );
        assert.ok(projected.z > -1 && projected.z < 1);
      }
    }
  }
});

test('isolated selection stays finite and narrower panel viewport fits farther out', () => {
  const fit = fitNeighborhood(
    [new Vector3(5, 7, 9)],
    new Quaternion(),
    45,
    840,
    720,
  );
  assert.ok(fit.position.toArray().every(Number.isFinite));
  assert.deepEqual(fit.center.toArray(), [5, 7, 9]);
  const points = [new Vector3(-200, 0, 0), new Vector3(200, 0, 0)];
  const wide = fitNeighborhood(points, new Quaternion(), 45, 1280, 720);
  const narrow = fitNeighborhood(points, new Quaternion(), 45, 640, 720);
  assert.ok(narrow.position.z > wide.position.z);
});

test('world-transformed selection points remain centered after a graph-root spin', () => {
  const pivot = new Vector3(40, -15, 8);
  const root = new Matrix4().makeTranslation(pivot.x, pivot.y, pivot.z);
  root.multiply(new Matrix4().makeRotationY(Math.PI / 2));
  root.multiply(new Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
  const local = [new Vector3(80, -15, 8), new Vector3(40, 25, 8)];
  const world = transformGraphPoints(local, root);
  const fit = fitNeighborhood(world, new Quaternion(), 45, 900, 700);
  assert.deepEqual(fit.center.toArray().map(Math.round), [40, 5, -12]);
  assert.ok(fit.position.toArray().every(Number.isFinite));
});

test('full-model fit respects both viewport axes after root rotation', () => {
  const points = transformGraphPoints(
    [
      new Vector3(-500, -140, 220),
      new Vector3(460, 250, -180),
      new Vector3(30, -310, 80),
    ],
    new Matrix4().makeRotationY(0.85),
  );
  for (const [width, height] of [
    [1500, 620],
    [620, 1100],
  ]) {
    const fit = fitNeighborhood(points, new Quaternion(), 45, width, height);
    const camera = new PerspectiveCamera(45, width / height, 0.1, 5000);
    camera.position.copy(fit.position);
    camera.updateMatrixWorld();
    for (const point of points) {
      const projected = point.clone().project(camera);
      assert.ok(Math.abs(projected.x) < 1);
      assert.ok(Math.abs(projected.y) < 1);
    }
  }
});
