import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera, Quaternion, Euler, Matrix4, Vector3 } from 'three';
import {
  fitNeighborhood,
  outsideOrbitSelectionFit,
  transformGraphPoints,
} from '../lib/graph-camera.ts';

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

test('outside orbit uses clearance waypoints for opposite and interior starts', () => {
  const points = [
    new Vector3(-60, 0, 0),
    new Vector3(90, 40, -30),
    new Vector3(30, -70, 20),
  ];
  for (const current of [new Vector3(0, 0, 0), new Vector3(-600, 0, 0)]) {
    const orbit = outsideOrbitSelectionFit(
      points,
      points[1],
      new Vector3(),
      current,
      new Quaternion(),
      45,
      900,
      700,
      900,
    );
    for (let index = 22; index <= 100; index++)
      assert.ok(
        orbit.sample(index / 100).length() >= orbit.minimumRadius - 0.001,
      );
    assert.ok(orbit.transitRadius >= 948);
    assert.ok(orbit.fit.position.distanceTo(orbit.fit.center) > 0);
    const camera = new PerspectiveCamera(45, 900 / 700, 0.1, 5000);
    camera.position.copy(orbit.fit.position);
    camera.quaternion.copy(orbit.fit.orientation);
    camera.updateMatrixWorld();
    for (const point of points) {
      const projected = point.clone().project(camera);
      assert.ok(Math.abs(projected.x) < 1 && Math.abs(projected.y) < 1);
    }
  }
});

test('outside arc is continuous and finite for exactly opposite and central selections', () => {
  for (const selected of [new Vector3(0, 0, -100), new Vector3()]) {
    const points = [
      selected,
      new Vector3(-30, 30, -100),
      new Vector3(30, -30, -100),
    ];
    const start = new Vector3(0, 0, 600);
    const orbit = outsideOrbitSelectionFit(
      points,
      selected,
      new Vector3(),
      start,
      new Quaternion(),
      45,
      640,
      900,
      300,
    );
    assert.ok(orbit.sample(0).distanceTo(start) < 1e-6);
    assert.ok(orbit.sample(1).distanceTo(orbit.fit.position) < 1e-6);
    for (let index = 0; index <= 200; index++) {
      const point = orbit.sample(index / 200);
      assert.ok(point.toArray().every(Number.isFinite));
      assert.ok(point.length() >= orbit.minimumRadius - 1e-6);
    }
    for (const boundary of [0.22, 0.78])
      assert.ok(
        orbit
          .sample(boundary - 1e-7)
          .distanceTo(orbit.sample(boundary + 1e-7)) < 0.01,
      );
    const camera = new PerspectiveCamera(45, 640 / 900, 0.1, 5000);
    camera.position.copy(orbit.fit.position);
    camera.lookAt(orbit.fit.center);
    camera.updateMatrixWorld();
    for (const point of points) {
      const projected = point.clone().project(camera);
      assert.ok(
        Math.abs(projected.x) < 1 &&
          Math.abs(projected.y) < 1 &&
          projected.z < 1,
      );
    }
  }
});

test('a covered bottom band lifts the framed points into the middle of the visible part', async () => {
  const { Quaternion, Vector3, MathUtils } = await import('three');
  const points = [new Vector3(-20, -10, 0), new Vector3(20, 10, 0)];
  const plain = fitNeighborhood(points, new Quaternion(), 50, 1000, 800);
  const covered = fitNeighborhood(points, new Quaternion(), 50, 1000, 800, 300);
  assert.deepEqual(fitNeighborhood(points, new Quaternion(), 50, 1000, 800, 0), plain);
  // Project the points' centre (0,0,0) with the camera looking down -z from the fit.
  const distance = covered.position.z - covered.center.z;
  const tan = Math.tan(MathUtils.degToRad(25));
  const screenY = 400 - ((0 - covered.center.y) / (distance * tan)) * 400;
  assert.ok(Math.abs(screenY - 250) < 0.5, `centre lands at ${screenY}px, the middle of the 500px left visible`);
  assert.ok(distance >= plain.position.z - plain.center.z, 'a smaller band never frames closer');
});
