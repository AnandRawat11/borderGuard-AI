import { FenceRule } from '../types';

export interface DetectionGeomBox {
  left: number;
  top: number;
  w: number;
  h: number;
  className: string;
  score: number;
}

export function isPointInPolygon(point: [number, number], polygon: number[][]): boolean {
  if (!Array.isArray(polygon) || polygon.length < 3) return false;
  const [px, py] = point;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = Number(polygon[i][0]);
    const yi = Number(polygon[i][1]);
    const xj = Number(polygon[j][0]);
    const yj = Number(polygon[j][1]);
    const intersects = ((yi > py) !== (yj > py)) &&
      (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-9) + xi);
    if (intersects) inside = !inside;
  }
  return inside;
}

function orientation(a: [number, number], b: [number, number], c: [number, number]): number {
  const val = (b[1] - a[1]) * (c[0] - b[0]) - (b[0] - a[0]) * (c[1] - b[1]);
  if (Math.abs(val) < 1e-9) return 0;
  return val > 0 ? 1 : 2;
}

function onSegment(a: [number, number], b: [number, number], c: [number, number]): boolean {
  return (
    b[0] <= Math.max(a[0], c[0]) + 1e-9 &&
    b[0] >= Math.min(a[0], c[0]) - 1e-9 &&
    b[1] <= Math.max(a[1], c[1]) + 1e-9 &&
    b[1] >= Math.min(a[1], c[1]) - 1e-9
  );
}

export function segmentsIntersect(
  a: [number, number],
  b: [number, number],
  c: [number, number],
  d: [number, number]
): boolean {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);

  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(a, c, b)) return true;
  if (o2 === 0 && onSegment(a, d, b)) return true;
  if (o3 === 0 && onSegment(c, a, d)) return true;
  if (o4 === 0 && onSegment(c, b, d)) return true;
  return false;
}

function directionMatches(
  prev: [number, number],
  curr: [number, number],
  direction: FenceRule['direction']
): boolean {
  if (!direction || direction === 'bidirectional' || direction === 'entry') return true;
  const dx = curr[0] - prev[0];
  const dy = curr[1] - prev[1];
  if (direction === 'left_to_right') return dx > 0.25;
  if (direction === 'right_to_left') return dx < -0.25;
  if (direction === 'exit') return dy < -0.25;
  return true;
}

export function getPrimaryTripwireY(rules: FenceRule[], camId?: string | null): number {
  if (!camId) return 70;
  const activeTripwire = rules.find(
    r => r.cameraId === camId && r.enabled && r.ruleType === 'tripwire' && r.coordinates.length >= 2
  );
  if (!activeTripwire) return 70;
  const y0 = Number(activeTripwire.coordinates[0][1]);
  const y1 = Number(activeTripwire.coordinates[1][1]);
  if (!Number.isFinite(y0) || !Number.isFinite(y1)) return 70;
  return Math.max(5, Math.min(95, Math.round((y0 + y1) / 2)));
}

export function evaluateDetectionAgainstRules(
  camId: string,
  box: DetectionGeomBox,
  prevCentroid: [number, number] | null,
  rules: FenceRule[]
): FenceRule | null {
  const activeRules = rules.filter(r => r.cameraId === camId && r.enabled);
  if (activeRules.length === 0) return null;

  const centroid: [number, number] = [box.left + box.w / 2, box.top + box.h / 2];
  const footPoint: [number, number] = [box.left + box.w / 2, box.top + box.h];
  const cname = box.className.toLowerCase();

  for (const rule of activeRules) {
    const allowedClasses = (rule.targetClasses || []).map(c => c.toLowerCase());
    if (allowedClasses.length > 0 && !allowedClasses.includes(cname)) {
      continue;
    }

    if (rule.ruleType === 'tripwire' && rule.coordinates.length >= 2) {
      const p1: [number, number] = [Number(rule.coordinates[0][0]), Number(rule.coordinates[0][1])];
      const p2: [number, number] = [Number(rule.coordinates[1][0]), Number(rule.coordinates[1][1])];
      if (prevCentroid) {
        const crossed =
          segmentsIntersect(prevCentroid, centroid, p1, p2) ||
          segmentsIntersect([prevCentroid[0], prevCentroid[1]], footPoint, p1, p2);
        if (crossed && directionMatches(prevCentroid, centroid, rule.direction)) {
          return rule;
        }
      } else {
        // Check if bottom edge is actively crossing the line on first lock
        const minY = Math.min(p1[1], p2[1]);
        const maxY = Math.max(p1[1], p2[1]);
        if (footPoint[1] >= minY && box.top <= maxY && footPoint[0] >= Math.min(p1[0], p2[0]) && footPoint[0] <= Math.max(p1[0], p2[0])) {
          if (Math.abs(footPoint[1] - (minY + maxY) / 2) <= 4.0) {
            return rule;
          }
        }
      }
    } else if ((rule.ruleType === 'polygon_zone' || rule.ruleType === 'loiter_zone') && rule.coordinates.length >= 3) {
      if (isPointInPolygon(centroid, rule.coordinates) || isPointInPolygon(footPoint, rule.coordinates)) {
        return rule;
      }
    }
  }
  return null;
}
