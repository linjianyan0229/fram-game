import type { IslandState } from '../types/game';
import { isSafePosition, isSafeSegment, type GroundPoint } from './locomotion';

/** Continuous diagonal shortcuts over a grid search, with a quarter-cell footprint. */
export function groundRoute(island: IslandState, from: GroundPoint, goal: GroundPoint): Array<[number, number]> {
  const walkable = (x: number, z: number) => x >= 0 && z >= 0 && x < island.gridSize && z < island.gridSize
    && !island.structures[Math.floor(x) + ',' + Math.floor(z)] && !island.orchardPlots[Math.floor(x) + ',' + Math.floor(z)];
  if (!isSafePosition(from, walkable)) return [];
  let target: [number, number] = [goal[0], goal[1]];
  if (!isSafePosition(target, walkable)) {
    const candidates: Array<[number, number]> = [];
    // Workers perform orchard/building tasks from beside their footprint.
    for (const [dx, dz] of [[0, -.8], [.8, 0], [0, .8], [-.8, 0], [-.8, -.8], [.8, -.8], [.8, .8], [-.8, .8]]) {
      const point: [number, number] = [goal[0] + dx, goal[1] + dz];
      if (isSafePosition(point, walkable)) candidates.push(point);
    }
    candidates.sort((a, b) => Math.hypot(a[0] - from[0], a[1] - from[1]) - Math.hypot(b[0] - from[0], b[1] - from[1]));
    if (!candidates.length) return [];
    target = candidates[0];
  }
  if (isSafeSegment(from, target, walkable)) return [target];
  const key = (p: GroundPoint) => Math.floor(p[0]) + ',' + Math.floor(p[1]);
  const start = key(from), end = key(target);
  const queue = [start];
  const parents = new Map<string, string | null>([[start, null]]);
  for (let index = 0; index < queue.length && !parents.has(end); index++) {
    const current = queue[index];
    const [x, z] = current.split(',').map(Number);
    const point: GroundPoint = current === start ? from : [x + .5, z + .5];
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const next = [x + dx + .5, z + dz + .5] as [number, number];
      const nextKey = key(next);
      if (parents.has(nextKey) || !isSafeSegment(point, nextKey === end ? target : next, walkable)) continue;
      parents.set(nextKey, current); queue.push(nextKey);
    }
  }
  if (!parents.has(end)) return [];
  const reverse: Array<[number, number]> = [target];
  let current = parents.get(end);
  while (current && current !== start) {
    const [x, z] = current.split(',').map(Number); reverse.push([x + .5, z + .5]); current = parents.get(current);
  }
  const path = reverse.reverse();
  const smooth: Array<[number, number]> = [];
  let point = from;
  for (let index = 0; index < path.length;) {
    let last = index;
    while (last + 1 < path.length && isSafeSegment(point, path[last + 1], walkable)) last++;
    smooth.push(path[last]); point = path[last]; index = last + 1;
  }
  return smooth;
}
