import { Box3, MathUtils, Matrix4, Quaternion, Vector3 } from 'three';

// A single switch keeps the alternate selection camera easy to revert.
export const ENABLE_OUTSIDE_ORBIT_SELECTION_FIT = false;

const orientationToward = (position: Vector3, target: Vector3) =>
  new Quaternion().setFromRotationMatrix(
    new Matrix4().lookAt(position, target, new Vector3(0, 1, 0)),
  );

export function outsideOrbitSelectionFit(
  points: Vector3[],
  selected: Vector3,
  pivot: Vector3,
  currentPosition: Vector3,
  currentOrientation: Quaternion,
  fov: number,
  width: number,
  height: number,
  modelRadius: number,
) {
  const bounds = new Box3().setFromPoints(points);
  const clearance = 48;
  const outward = selected.clone().sub(pivot);
  const fallback = new Vector3(0, 0, 1).applyQuaternion(currentOrientation);
  if (outward.lengthSq() < 0.0001) outward.copy(fallback);
  outward.normalize();
  const center = bounds.getCenter(new Vector3());
  const orientation = orientationToward(
    center.clone().addScaledVector(outward, modelRadius + clearance),
    center,
  );
  const fit = fitNeighborhood(points, orientation, fov, width, height);
  const minimumRadius = modelRadius + clearance;
  // Extend along the fitted viewing ray, not radially from the model pivot:
  // changing that ray would invalidate the projection fit and final orientation.
  const offset = fit.center.clone().sub(pivot);
  const parallel = offset.dot(outward);
  const perpendicularSq = Math.max(0, offset.lengthSq() - parallel * parallel);
  const safeDistance =
    perpendicularSq < minimumRadius * minimumRadius
      ? -parallel + Math.sqrt(minimumRadius * minimumRadius - perpendicularSq)
      : 0;
  const target = fit.center
    .clone()
    .addScaledVector(
      outward,
      Math.max(fit.position.distanceTo(fit.center), safeDistance),
    );
  const from = currentPosition.clone().sub(pivot);
  if (from.lengthSq() < 0.0001) from.copy(fallback);
  const radialDirection = from.normalize();
  const startRadius = currentPosition.distanceTo(pivot);
  const endDirection = target.clone().sub(pivot).normalize();
  const endRadius = target.distanceTo(pivot);
  const transitRadius = Math.max(startRadius, endRadius, minimumRadius);
  const directionAt = (t: number) => {
    const angle = Math.acos(
      MathUtils.clamp(radialDirection.dot(endDirection), -1, 1),
    );
    if (angle < 0.0001) return radialDirection.clone();
    const axis = radialDirection.clone().cross(endDirection);
    if (axis.lengthSq() < 0.0001) {
      axis.crossVectors(radialDirection, new Vector3(0, 1, 0));
      if (axis.lengthSq() < 0.0001)
        axis.crossVectors(radialDirection, new Vector3(1, 0, 0));
    }
    return radialDirection
      .clone()
      .applyQuaternion(
        new Quaternion().setFromAxisAngle(axis.normalize(), angle * t),
      );
  };
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const sample = (time: number) => {
    const t = MathUtils.clamp(time, 0, 1);
    if (t < 0.22)
      return pivot
        .clone()
        .addScaledVector(
          radialDirection,
          MathUtils.lerp(startRadius, transitRadius, smooth(t / 0.22)),
        );
    if (t < 0.78)
      return pivot
        .clone()
        .addScaledVector(directionAt(smooth((t - 0.22) / 0.56)), transitRadius);
    return pivot
      .clone()
      .addScaledVector(
        endDirection,
        MathUtils.lerp(transitRadius, endRadius, smooth((t - 0.78) / 0.22)),
      );
  };
  return {
    fit: { ...fit, position: target, orientation },
    minimumRadius,
    transitRadius,
    sample,
  };
}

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
