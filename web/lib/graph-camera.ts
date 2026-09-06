import { Box3, MathUtils, Matrix4, Quaternion, Vector3 } from 'three';

// The graph root is deliberately separate from the camera. Use this pure
// conversion for every framing calculation after a root spin.
export function transformGraphPoints(points: Vector3[], world: Matrix4) {
  return points.map((point) => point.clone().applyMatrix4(world));
}

// Fit in camera space: both viewport dimensions and point depth matter.
export function fitNeighborhood(
  points: Vector3[],
  orientation: Quaternion,
  fov: number,
  width: number,
  height: number,
) {
  const center = new Box3().setFromPoints(points).getCenter(new Vector3());
  const right = new Vector3(1, 0, 0).applyQuaternion(orientation);
  const up = new Vector3(0, 1, 0).applyQuaternion(orientation);
  const back = new Vector3(0, 0, 1).applyQuaternion(orientation);
  const tanY = Math.tan(MathUtils.degToRad(fov / 2));
  const tanX = (tanY * Math.max(1, width)) / Math.max(1, height);
  const usableX = 1 - (2 * Math.min(155, width * 0.22)) / Math.max(1, width);
  const usableY = 1 - (2 * Math.min(85, height * 0.22)) / Math.max(1, height);
  let distance = 160;
  const offset = new Vector3();
  for (const point of points) {
    offset.copy(point).sub(center);
    const depth = offset.dot(back);
    // Reserve world-space space for spheres and the small hover displacement.
    distance = Math.max(
      distance,
      depth + (Math.abs(offset.dot(right)) + 18) / (tanX * usableX),
      depth + (Math.abs(offset.dot(up)) + 18) / (tanY * usableY),
    );
  }
  return { center, position: center.clone().addScaledVector(back, distance) };
}
