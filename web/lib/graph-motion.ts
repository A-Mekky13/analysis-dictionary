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

export function easeOutCubic(value: number) {
  const t = Math.max(0, Math.min(1, value));
  return 1 - Math.pow(1 - t, 3);
}

/** Entrance: nodes spread out from the model's centre, the inner ones first. */
export const ENTRANCE_DURATION = 650;
export const ENTRANCE_STAGGER = 350;
export function entranceProgress(elapsedMs: number, distanceRatio: number) {
  return easeOutCubic((elapsedMs - Math.max(0, Math.min(1, distanceRatio)) * ENTRANCE_STAGGER) / ENTRANCE_DURATION);
}

/** Idle drift: a slow turn (about two and a half minutes per revolution) once the graph has been left alone. */
export const IDLE_DRIFT_SPEED = 0.045;
export const IDLE_DRIFT_DELAY = 500;
/** Relationship lines grow out from the active table over this long. */
export const LINK_GROW_DURATION = 380;
/** The first `progress` of a polyline, ending part-way along a segment so growth looks continuous. */
export function partialCurve<T extends { clone(): T; lerp(other: T, alpha: number): T }>(points: T[], progress: number): T[] {
  if (progress >= 1 || points.length < 2) return points;
  const length = Math.max(0, progress) * (points.length - 1);
  const whole = Math.floor(length);
  const result = points.slice(0, whole + 1);
  if (length > whole) result.push(points[whole].clone().lerp(points[whole + 1], length - whole));
  return result;
}

/** Idle drift like a slow turntable: waits briefly after the last interaction, then ramps up smoothly. */
export const IDLE_DRIFT_RAMP = 1600;
export function driftStrength(sinceActivityMs: number) {
  const t = Math.max(0, Math.min(1, (sinceActivityMs - IDLE_DRIFT_DELAY) / IDLE_DRIFT_RAMP));
  return t * t * (3 - 2 * t);
}

/** Focus ring: fades in and tightens around the active table as it settles. */
export const FOCUS_RING_DURATION = 420;
export function focusRing(elapsedMs: number) {
  const t = easeOutCubic(elapsedMs / FOCUS_RING_DURATION);
  return { opacity: t, gap: 11 - 6 * t };
}
