import type { IslandState } from '../types/game';

export function getEnclosedCells(island: Pick<IslandState, 'gridSize' | 'structures'>): string[] {
  const { gridSize, structures } = island;
  const fences = new Set(Object.entries(structures)
    .filter(([, value]) => value.type === 'fence' || value.type === 'fence_gate')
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
