import { PCFShadowMap, PCFSoftShadowMap } from 'three';
import type { ShadowMapType } from 'three';

export type RenderQualityTier = 'low' | 'balanced' | 'high';

export interface RenderQualitySettings {
  dpr: [number, number];
  antialias: boolean;
  shadowMapType: ShadowMapType;
  shadowMapSize: number;
  oceanSegments: number;
  grassClumps: number;
  dynamicLights: boolean;
}

export const RENDER_QUALITY: Record<RenderQualityTier, RenderQualitySettings> = {
  low: {
    dpr: [1, 1], antialias: false, shadowMapType: PCFShadowMap, shadowMapSize: 512,
    oceanSegments: 48, grassClumps: 24, dynamicLights: false,
  },
  balanced: {
    dpr: [1, 1.5], antialias: true, shadowMapType: PCFShadowMap, shadowMapSize: 1024,
    oceanSegments: 64, grassClumps: 56, dynamicLights: false,
  },
  high: {
    dpr: [1, 2], antialias: true, shadowMapType: PCFSoftShadowMap, shadowMapSize: 2048,
    oceanSegments: 96, grassClumps: 80, dynamicLights: true,
  },
};
