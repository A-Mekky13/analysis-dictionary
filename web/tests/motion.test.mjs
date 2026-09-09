import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampAngularSpeed,
  decayVelocity,
  easeInOutCubic,
  hasFreshVelocity,
  integratedVelocity,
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
