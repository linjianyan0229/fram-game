import type { IslandState } from '../types/game';
import { isFenceGate } from './enclosure';
import { isSafePosition, isSafeSegment, type GroundPoint } from './locomotion';

export interface RouteOptions {
  /** Allow island workers to walk through either kind of fence gate. */
  passGates?: boolean;
}

function routeToTarget(from: GroundPoint, target: [number, number], walkable: (x: number, z: number) => boolean): Array<[number, number]> {
  if (isSafeSegment(from, target, walkable)) return [target];
  const key = (point: GroundPoint) => Math.floor(point[0]) + ',' + Math.floor(point[1]);
  const start = key(from);
  const end = key(target);
  const queue = [start];
  const parents = new Map<string, string | null>([[start, null]]);
  for (let index = 0; index < queue.length && !parents.has(end); index += 1) {
    const current = queue[index];
    const [x, z] = current.split(',').map(Number);
    const point: GroundPoint = current === start ? from : [x + .5, z + .5];
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const next = [x + dx + .5, z + dz + .5] as [number, number];
      const nextKey = key(next);
      if (parents.has(nextKey) || !isSafeSegment(point, nextKey === end ? target : next, walkable)) continue;
      parents.set(nextKey, current);
      queue.push(nextKey);
    }
  }
  if (!parents.has(end)) return [];
  const reverse: Array<[number, number]> = [target];
  let current = parents.get(end);
  while (current && current !== start) {
    const [x, z] = current.split(',').map(Number);
    reverse.push([x + .5, z + .5]);
    current = parents.get(current);
  }
  const path = reverse.reverse();
  const smooth: Array<[number, number]> = [];
  let point = from;
  for (let index = 0; index < path.length;) {
    let last = index;
    while (last + 1 < path.length && isSafeSegment(point, path[last + 1], walkable)) last += 1;
    smooth.push(path[last]);
    point = path[last];
    index = last + 1;
  }
  return smooth;
}

/** Continuous diagonal shortcuts over a grid search, with a quarter-cell footprint. */
export function groundRoute(island: IslandState, from: GroundPoint, goal: GroundPoint, options: RouteOptions = {}): Array<[number, number]> {
  const walkable = (x: number, z: number) => {
    if (x < 0 || z < 0 || x >= island.gridSize || z >= island.gridSize) return false;
    const key = Math.floor(x) + ',' + Math.floor(z);
    const structure = island.structures[key];
    return (!structure || (options.passGates === true && isFenceGate(structure.type))) && !island.orchardPlots[key];
  };
  if (!isSafePosition(from, walkable)) return [];

  let targets: Array<[number, number]> = [[goal[0], goal[1]]];
  if (!isSafePosition(targets[0], walkable)) {
    targets = [];
    // Orchard work happens beside the plot. A wall by the closest side should
    // not hide a reachable working position on another side.
    for (const [dx, dz] of [[0, -.8], [.8, 0], [0, .8], [-.8, 0], [-.8, -.8], [.8, -.8], [.8, .8], [-.8, .8]]) {
      const point: [number, number] = [goal[0] + dx, goal[1] + dz];
      if (isSafePosition(point, walkable)) targets.push(point);
    }
  }

  let bestRoute: Array<[number, number]> = [];
  let bestDistance = Infinity;
  for (const target of targets) {
    const route = routeToTarget(from, target, walkable);
    if (!route.length) continue;
    let distance = 0;
    let previous = from;
    for (const point of route) {
      distance += Math.hypot(point[0] - previous[0], point[1] - previous[1]);
      previous = point;
    }
    if (distance < bestDistance) {
      bestRoute = route;
      bestDistance = distance;
    }
  }
  return bestRoute;
}
