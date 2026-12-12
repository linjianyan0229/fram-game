import { Vector3 } from "three";

export const FOOT_DUST = Array.from({ length: 48 }, () => ({
  position: new Vector3(), startedAt: -1000, size: 0, color: "#c7b58b", dx: 0, dz: 0,
}));
let cursor = 0;
export function emitFootDust(position: Vector3, size: number, color: string) {
  const particle = FOOT_DUST[cursor++ % FOOT_DUST.length];
  particle.position.copy(position); particle.startedAt = performance.now();
  particle.size = size * .035; particle.color = color;
  particle.dx = (Math.random() - .5) * .18; particle.dz = (Math.random() - .5) * .18;
}
