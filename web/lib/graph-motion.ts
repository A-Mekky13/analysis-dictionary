/** Small, frame-rate independent helpers shared by the graph interaction loop. */
export const GRAPH_MOTION_DECAY = 7.5;
export const GRAPH_MAX_ANGULAR_SPEED = 2.4;

export function decayVelocity(value: number, deltaSeconds: number) {
  if (!Number.isFinite(value) || deltaSeconds <= 0) return value;
  return value * Math.exp(-GRAPH_MOTION_DECAY * deltaSeconds);
}

export function integratedVelocity(value: number, deltaSeconds: number) {
  if (!Number.isFinite(value) || deltaSeconds <= 0) return 0;
  return (
    (value * (1 - Math.exp(-GRAPH_MOTION_DECAY * deltaSeconds))) /
    GRAPH_MOTION_DECAY
  );
}

export function hasFreshVelocity(
  lastSample: number,
  now: number,
  maxAge = 120,
) {
  return lastSample > 0 && now >= lastSample && now - lastSample <= maxAge;
}

export function clampAngularSpeed(value: number) {
  return Math.max(
    -GRAPH_MAX_ANGULAR_SPEED,
    Math.min(GRAPH_MAX_ANGULAR_SPEED, value),
  );
}

export function easeInOutCubic(value: number) {
  const t = Math.max(0, Math.min(1, value));
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}
