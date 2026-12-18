import type { IslandState } from '../types/game';

type FenceLayout = Pick<IslandState, 'gridSize' | 'structures'>;
type FenceGate = 'fence_gate' | 'deco_golden_gate';

export function isFenceGate(type?: string): type is FenceGate {
  return type === 'fence_gate' || type === 'deco_golden_gate';
}

export function isFenceBoundary(type?: string): type is 'fence' | FenceGate {
  return type === 'fence' || isFenceGate(type);
}

export function canReplaceFence(next: string, current?: string): current is 'fence' | 'fence_gate' {
  return (isFenceGate(next) && current === 'fence') || (next === 'deco_golden_gate' && current === 'fence_gate');
}

export function getEnclosedCells(island: FenceLayout): string[] {
  const { gridSize, structures } = island;
  const fences = new Set(Object.entries(structures)
    .filter(([, value]) => isFenceBoundary(value.type))
    .map(([key]) => key));
  const outside = new Set<string>();
  const queue: Array<[number, number]> = [];
  const add = (x: number, z: number) => {
    const key = `${x},${z}`;
    if (x < 0 || z < 0 || x >= gridSize || z >= gridSize || fences.has(key) || outside.has(key)) return;
    outside.add(key); queue.push([x, z]);
  };
  for (let i = 0; i < gridSize; i += 1) { add(i, 0); add(i, gridSize - 1); add(0, i); add(gridSize - 1, i); }
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const [x, z] = queue[cursor];
    add(x + 1, z); add(x - 1, z); add(x, z + 1); add(x, z - 1);
  }
  const enclosed: string[] = [];
  for (let x = 0; x < gridSize; x += 1) for (let z = 0; z < gridSize; z += 1) {
    const key = `${x},${z}`;
    if (!fences.has(key) && !outside.has(key)) enclosed.push(key);
  }
  return enclosed;
}

/** Only spread from gate edges through enclosed cells. A shared gate can serve both pens. */
export function getGoldenEnclosedCells(island: FenceLayout): string[] {
  const queue = Object.keys(island.structures).filter(key => island.structures[key].type === 'deco_golden_gate');
  if (!queue.length) return [];
  const enclosed = getEnclosedCells(island);
  const remaining = new Set(enclosed);
  const visit = (x: number, z: number) => {
    const key = `${x},${z}`;
    if (remaining.delete(key)) queue.push(key);
  };
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const [x, z] = queue[cursor].split(',').map(Number);
    visit(x + 1, z); visit(x - 1, z); visit(x, z + 1); visit(x, z - 1);
  }
  return enclosed.filter(key => !remaining.has(key));
}
