import { Children, Fragment, isValidElement, memo, useMemo, type ReactNode } from 'react';
import * as THREE from 'three';
import { BATCH_DEPTH_MATERIAL, BATCH_DISTANCE_MATERIAL, GeometryBatchBuilder, createBatchedMaterial, type GeometryPart } from './batchedGeometry';

interface Props { cacheKey: string; children: ReactNode; basic?: boolean }
interface Batch { geometry: THREE.BufferGeometry; material: THREE.Material; castShadow: boolean; key: string }
const cache = new Map<string, Batch[]>();
const constructors = THREE as unknown as Record<string, new (...args: any[]) => THREE.BufferGeometry>;

/** Compile the static JSX template once per model; colors/emission are vertex attributes. */
function compile(children: ReactNode, basic: boolean): Batch[] {
  const builder = new GeometryBatchBuilder();
  const maps = new Map<string, THREE.Texture | undefined>();
  const visit = (nodes: ReactNode, parent: THREE.Matrix4) => Children.forEach(nodes, node => {
    if (!isValidElement(node)) return;
    const props = node.props as Record<string, any>;
    if (node.type === Fragment) { visit(props.children, parent); return; }
    if (typeof node.type === 'function') { visit((node.type as (props: any) => ReactNode)(props), parent); return; }
    const matrix = new THREE.Matrix4().compose(
      props.position?.isVector3 ? props.position : new THREE.Vector3(...(props.position ?? [0, 0, 0])),
      props.quaternion ?? new THREE.Quaternion().setFromEuler(new THREE.Euler(...(props.rotation ?? [0, 0, 0]))),
      new THREE.Vector3(...(Array.isArray(props.scale) ? props.scale : [props.scale ?? 1, props.scale ?? 1, props.scale ?? 1])));
    matrix.premultiply(parent);
    if (node.type !== 'mesh') { visit(props.children, matrix); return; }
    let geometry: THREE.BufferGeometry | undefined = props.geometry?.clone();
    let surface: Record<string, any> = {};
    Children.forEach(props.children, child => {
      if (!isValidElement(child) || typeof child.type !== 'string') return;
      const p = child.props as Record<string, any>;
      if (child.type.endsWith('Geometry')) {
        const name = child.type[0].toUpperCase() + child.type.slice(1);
        geometry = new constructors[name](...(p.args ?? []));
      } else if (child.type.endsWith('Material')) surface = p;
    });
    if (!geometry) return;
    geometry.applyMatrix4(matrix);
    const map = surface.map as THREE.Texture | undefined;
    const key = map?.uuid ?? 'solid'; maps.set(key, map);
    const part: GeometryPart = { name: props.name ?? 'part', geometry, color: surface.color,
      emissive: surface.emissive, emissiveIntensity: surface.emissiveIntensity,
      roughness: surface.roughness, metalness: surface.metalness, textured: !!map, castShadow: !!props.castShadow };
    builder.add(key, part);
  });
  visit(children, new THREE.Matrix4());
  return builder.build().map(batch => ({ ...batch, material: basic
    ? new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: THREE.DoubleSide })
    : createBatchedMaterial(maps.get(batch.key)) }));
}

export const StaticGeometry = memo(function StaticGeometry({ cacheKey, children, basic = false }: Props) {
  const batches = useMemo(() => {
    let existing = cache.get(cacheKey);
    if (!existing) { existing = compile(children, basic); cache.set(cacheKey, existing); }
    return existing;
  }, [cacheKey, basic]);
  return <group name={'static-batches-' + cacheKey} dispose={null}>
    {batches.map((batch, i) => <mesh key={batch.key} name={cacheKey + '-batch-' + i}
      geometry={batch.geometry} material={batch.material} castShadow={batch.castShadow} receiveShadow
      customDepthMaterial={BATCH_DEPTH_MATERIAL} customDistanceMaterial={BATCH_DISTANCE_MATERIAL}
      userData={{ merged: true, parts: batch.geometry.userData.parts }} />)}
  </group>;
});
