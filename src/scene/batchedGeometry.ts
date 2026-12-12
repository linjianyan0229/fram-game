import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type Vec3 = [number, number, number];
export interface GeometryPart {
  name: string;
  geometry: THREE.BufferGeometry;
  at?: Vec3;
  rotation?: Vec3;
  quaternion?: THREE.Quaternion;
  scale?: Vec3;
  color?: THREE.ColorRepresentation;
  emissive?: THREE.ColorRepresentation;
  emissiveIntensity?: number;
  roughness?: number;
  metalness?: number;
  textured?: boolean;
  castShadow?: boolean;
}
export interface GeometryBatch {
  key: string;
  geometry: THREE.BufferGeometry;
  castShadow: boolean;
}

/** Owns its input geometries. Bake local transforms before merging without material groups. */
export function mergeGeometryParts(parts: GeometryPart[]): THREE.BufferGeometry {
  const geometries: THREE.BufferGeometry[] = [];
  const ranges: Array<{ name: string; firstFace: number; faceCount: number; castShadow: boolean }> = [];
  let firstFace = 0;
  for (const part of parts) {
    const source = part.geometry;
    const geometry = source.index ? source.toNonIndexed() : source;
    if (source !== geometry) source.dispose();
    geometry.clearGroups();
    const quaternion = part.quaternion ?? new THREE.Quaternion().setFromEuler(new THREE.Euler(...(part.rotation ?? [0, 0, 0])));
    geometry.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...(part.at ?? [0, 0, 0])), quaternion, new THREE.Vector3(...(part.scale ?? [1, 1, 1]))));
    if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
    const count = geometry.getAttribute('position').count;
    if (!geometry.getAttribute('uv')) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
    const color = new THREE.Color(part.color ?? '#ffffff');
    const emission = new THREE.Color(part.emissive ?? '#000000').multiplyScalar(part.emissiveIntensity ?? 1);
    const colors = new Float32Array(count * 3);
    const emissions = new Float32Array(count * 3);
    const surfaces = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      color.toArray(colors, i * 3);
      emission.toArray(emissions, i * 3);
      surfaces.set([part.textured === false ? 0 : 1, part.roughness ?? 0.92, part.metalness ?? 0, part.castShadow ? 1 : 0], i * 4);
    }
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setAttribute('batchEmission', new THREE.Float32BufferAttribute(emissions, 3));
    geometry.setAttribute('batchSurface', new THREE.Float32BufferAttribute(surfaces, 4));
    ranges.push({ name: part.name, firstFace, faceCount: count / 3, castShadow: !!part.castShadow });
    firstFace += count / 3;
    geometries.push(geometry);
  }
  const merged = mergeGeometries(geometries, false);
  for (const geometry of geometries) geometry.dispose();
  if (!merged) throw new Error('Incompatible static geometry attributes');
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  merged.userData.parts = ranges;
  return merged;
}

export class GeometryBatchBuilder {
  private readonly parts = new Map<string, GeometryPart[]>();

  add(key: string, part: GeometryPart) {
    const parts = this.parts.get(key) ?? [];
    parts.push(part);
    this.parts.set(key, parts);
  }

  build(): GeometryBatch[] {
    return Array.from(this.parts, ([key, parts]) => ({ key, castShadow: parts.some(part => part.castShadow), geometry: mergeGeometryParts(parts) }));
  }
}

/** Vertex attributes retain each original part's tint, emission and surface finish. */
export function createBatchedMaterial(map?: THREE.Texture) {
  const material = new THREE.MeshStandardMaterial({ map: map ?? null, vertexColors: true, roughness: 1, side: THREE.DoubleSide });
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute vec4 batchSurface;\nattribute vec3 batchEmission;\nvarying vec4 vBatchSurface;\nvarying vec3 vBatchEmission;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvBatchSurface = batchSurface;\nvBatchEmission = batchEmission;');
    shader.fragmentShader = 'varying vec4 vBatchSurface;\nvarying vec3 vBatchEmission;\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <map_fragment>', '#ifdef USE_MAP\ndiffuseColor *= mix(vec4(1.0), texture2D(map, vMapUv), vBatchSurface.x);\n#endif')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = vBatchSurface.y;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vBatchSurface.z;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance = vBatchEmission;');
  };
  material.customProgramCacheKey = () => 'static-batch-surfaces-v1';
  return material;
}

// Keep detail vertices out of the shadow rasterizer without splitting color batches.
function maskDetailShadows(material: THREE.MeshDepthMaterial | THREE.MeshDistanceMaterial) {
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute vec4 batchSurface;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nif (batchSurface.w < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);');
  };
  material.customProgramCacheKey = () => 'static-batch-main-shadows-v1';
  return material;
}
export const BATCH_DEPTH_MATERIAL = maskDetailShadows(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide }));
export const BATCH_DISTANCE_MATERIAL = maskDetailShadows(new THREE.MeshDistanceMaterial({ side: THREE.DoubleSide }));

export function equalTuple3(a: readonly number[], b: readonly number[]) {
  return Object.is(a[0], b[0]) && Object.is(a[1], b[1]) && Object.is(a[2], b[2]);
}
