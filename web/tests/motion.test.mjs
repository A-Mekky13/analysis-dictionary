import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampAngularSpeed,
  decayVelocity,
  easeInOutCubic,
  hasFreshVelocity,
  integratedVelocity,
  ENTRANCE_DURATION,
  ENTRANCE_STAGGER,
  entranceProgress,
  partialCurve,
  stepDriftMix,
} from '../lib/graph-motion.ts';

test('velocity decay is frame-time independent', () => {
  const oneSecond = decayVelocity(1, 1);
  const sixtyFrames = Array.from({ length: 60 }, () => 0).reduce(
    (value) => decayVelocity(value, 1 / 60),
    1,
  );
  assert.ok(Math.abs(oneSecond - sixtyFrames) < 1e-10);
  assert.ok(decayVelocity(1, 0.25) > oneSecond);
  const integratedOver = (steps) => {
    let velocity = 1;
    let angle = 0;
    for (let index = 0; index < steps; index++) {
      const dt = 1 / steps;
      angle += integratedVelocity(velocity, dt);
      velocity = decayVelocity(velocity, dt);
    }
    return angle;
  };
  const expected = integratedVelocity(1, 1);
  for (const steps of [30, 60, 120])
    assert.ok(Math.abs(integratedOver(steps) - expected) < 1e-10);
});

test('angular velocity is capped and stale samples can be discarded by callers', () => {
  assert.equal(clampAngularSpeed(99), 2.4);
  assert.equal(clampAngularSpeed(-99), -2.4);
  assert.equal(decayVelocity(0, 0.1), 0);
  assert.equal(hasFreshVelocity(100, 219), true);
  assert.equal(hasFreshVelocity(100, 221), false);
});

test('ease-in-out has stable endpoints and a midpoint', () => {
  assert.equal(easeInOutCubic(0), 0);
  assert.equal(easeInOutCubic(1), 1);
  assert.equal(easeInOutCubic(0.5), 0.5);
  assert.ok(easeInOutCubic(0.1) < 0.1);
  assert.ok(easeInOutCubic(0.9) > 0.9);
});

test('entrance spreads nodes out from the centre, inner ones first, and finishes', () => {
  assert.equal(entranceProgress(0, 0), 0);
  assert.ok(entranceProgress(300, 0) > entranceProgress(300, 1));
  assert.equal(entranceProgress(ENTRANCE_DURATION + ENTRANCE_STAGGER, 1), 1);
  assert.equal(entranceProgress(-50, 0), 0);
});

test('idle drift eases in slowly, stops quickly, and settles exactly', () => {
  const starting = stepDriftMix(0, true, 0.1);
  const stopping = stepDriftMix(1, false, 0.1);
  assert.ok(starting > 0 && starting < 0.2);
  assert.ok(stopping < 0.6);
  let mix = 0;
  for (let i = 0; i < 600; i++) mix = stepDriftMix(mix, true, 1 / 60);
  assert.equal(mix, 1);
  for (let i = 0; i < 120; i++) mix = stepDriftMix(mix, false, 1 / 60);
  assert.equal(mix, 0);
});

test('partial curves end part-way along a segment and return the whole curve when done', () => {
  const point = (x) => ({ x, clone() { return point(this.x); }, lerp(other, alpha) { this.x += (other.x - this.x) * alpha; return this; } });
  const line = [point(0), point(1), point(2), point(3)];
  assert.deepEqual(partialCurve(line, 0.5).map((p) => p.x), [0, 1, 1.5]);
  assert.equal(partialCurve(line, 1), line);
  assert.deepEqual(partialCurve(line, 0).map((p) => p.x), [0]);
});
