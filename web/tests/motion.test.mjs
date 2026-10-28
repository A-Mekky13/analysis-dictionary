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
  driftStrength,
  FOCUS_RING_DURATION,
  focusRing,
  IDLE_DRIFT_DELAY,
  IDLE_DRIFT_RAMP,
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

test('idle drift waits half a second, then ramps up smoothly to full speed', () => {
  assert.equal(driftStrength(0), 0);
  assert.equal(driftStrength(IDLE_DRIFT_DELAY), 0);
  const quarter = driftStrength(IDLE_DRIFT_DELAY + IDLE_DRIFT_RAMP / 4);
  const half = driftStrength(IDLE_DRIFT_DELAY + IDLE_DRIFT_RAMP / 2);
  assert.ok(quarter > 0 && quarter < half && Math.abs(half - 0.5) < 1e-9);
  assert.equal(driftStrength(IDLE_DRIFT_DELAY + IDLE_DRIFT_RAMP * 3), 1);
});

test('the focus ring fades in and tightens', () => {
  assert.deepEqual(focusRing(0), { opacity: 0, gap: 11 });
  assert.deepEqual(focusRing(FOCUS_RING_DURATION * 2), { opacity: 1, gap: 5 });
  assert.ok(focusRing(100).gap < 11 && focusRing(100).opacity > 0);
});

test('partial curves end part-way along a segment and return the whole curve when done', () => {
  const point = (x) => ({ x, clone() { return point(this.x); }, lerp(other, alpha) { this.x += (other.x - this.x) * alpha; return this; } });
  const line = [point(0), point(1), point(2), point(3)];
  assert.deepEqual(partialCurve(line, 0.5).map((p) => p.x), [0, 1, 1.5]);
  assert.equal(partialCurve(line, 1), line);
  assert.deepEqual(partialCurve(line, 0).map((p) => p.x), [0]);
});
