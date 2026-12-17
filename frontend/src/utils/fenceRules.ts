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

function pointToSegmentDistance(
  p: [number, number],
  a: [number, number],
  b: [number, number]
): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-9) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

export function evaluateProximityToRules(
  camId: string,
  box: DetectionGeomBox,
  rules: FenceRule[],
  bufferPct = 10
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
      const minDist = Math.min(
        pointToSegmentDistance(centroid, p1, p2),
        pointToSegmentDistance(footPoint, p1, p2)
      );
      if (minDist <= bufferPct) {
        return rule;
      }
    } else if ((rule.ruleType === 'polygon_zone' || rule.ruleType === 'loiter_zone') && rule.coordinates.length >= 3) {
      for (let i = 0; i < rule.coordinates.length; i++) {
        const a: [number, number] = [Number(rule.coordinates[i][0]), Number(rule.coordinates[i][1])];
        const nextIdx = (i + 1) % rule.coordinates.length;
        const b: [number, number] = [Number(rule.coordinates[nextIdx][0]), Number(rule.coordinates[nextIdx][1])];
        const minDist = Math.min(
          pointToSegmentDistance(centroid, a, b),
          pointToSegmentDistance(footPoint, a, b)
        );
        if (minDist <= bufferPct) {
          return rule;
        }
      }
    }
  }
  return null;
}

function segmentIntersectsRect(
  p1: [number, number],
  p2: [number, number],
  left: number,
  top: number,
  right: number,
  bottom: number
): boolean {
  const inRect = (pt: [number, number]) =>
    pt[0] >= left && pt[0] <= right && pt[1] >= top && pt[1] <= bottom;
  if (inRect(p1) || inRect(p2)) return true;
  const tl: [number, number] = [left, top];
  const tr: [number, number] = [right, top];
  const br: [number, number] = [right, bottom];
  const bl: [number, number] = [left, bottom];
  return (
    segmentsIntersect(p1, p2, tl, tr) ||
    segmentsIntersect(p1, p2, tr, br) ||
    segmentsIntersect(p1, p2, br, bl) ||
    segmentsIntersect(p1, p2, bl, tl)
  );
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
      const torsoLeft = box.left + box.w * 0.2;
      const torsoRight = box.left + box.w * 0.8;
      const torsoTop = box.top + box.h * 0.2;
      const torsoBottom = box.top + box.h * 0.88;
      const straddlingLine = segmentIntersectsRect(p1, p2, torsoLeft, torsoTop, torsoRight, torsoBottom);

      if (prevCentroid) {
        const crossed =
          segmentsIntersect(prevCentroid, centroid, p1, p2) ||
          segmentsIntersect([prevCentroid[0], prevCentroid[1]], footPoint, p1, p2) ||
          straddlingLine;
        if (crossed && directionMatches(prevCentroid, centroid, rule.direction)) {
          return rule;
        }
      } else {
        // On first lock, check actual segment distance or active straddling/climbing over the fence line
        const nearLine =
          pointToSegmentDistance(centroid, p1, p2) <= 3.5 ||
          pointToSegmentDistance(footPoint, p1, p2) <= 3.5;
        if (straddlingLine || nearLine) {
          return rule;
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
