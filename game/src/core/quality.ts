import type { Quality, QualityTier } from './types';

export const TIERS: Record<QualityTier, Quality> = {
  low: {
    tier: 'low', maxPixelRatio: 1, shadowMapSize: 1024, shadowCascades: 1, shadowDistance: 60, density: 0.35,
    viewDistance: 1600, oceanDetail: 0.5, maxParticles: 1500,
    post: { bloom: true, ao: false, ssr: false, aa: 'fxaa', dof: false, godrays: false },
  },
  medium: {
    tier: 'medium', maxPixelRatio: 1.5, shadowMapSize: 2048, shadowCascades: 2, shadowDistance: 110, density: 0.6,
    viewDistance: 2600, oceanDetail: 0.8, maxParticles: 3500,
    post: { bloom: true, ao: false, ssr: false, aa: 'fxaa', dof: false, godrays: false },
  },
  high: {
    tier: 'high', maxPixelRatio: 2, shadowMapSize: 2048, shadowCascades: 3, shadowDistance: 180, density: 1,
    viewDistance: 4000, oceanDetail: 1, maxParticles: 7000,
    post: { bloom: true, ao: true, ssr: false, aa: 'traa', dof: true, godrays: true },
  },
  ultra: {
    tier: 'ultra', maxPixelRatio: 2, shadowMapSize: 4096, shadowCascades: 4, shadowDistance: 260, density: 1,
    viewDistance: 5000, oceanDetail: 1.5, maxParticles: 12000,
    post: { bloom: true, ao: true, ssr: true, aa: 'traa', dof: true, godrays: true },
  },
};

export const isTouchDevice = () => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

/** First guess before any frame is drawn; the engine's adaptive scaler corrects it within seconds. */
export function guessTier(webgpu: boolean): QualityTier {
  if (typeof window === 'undefined') return 'medium';
  const phone = isTouchDevice() && Math.min(screen.width, screen.height) < 820;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  if (phone) return webgpu && mem >= 6 ? 'medium' : 'low';
  if (isTouchDevice()) return 'medium'; // tablets
  return mem >= 8 ? 'high' : 'medium';
}

export function qualityFromUrl(): QualityTier | null {
  if (typeof location === 'undefined') return null;
  const q = new URLSearchParams(location.search).get('q');
  return q === 'low' || q === 'medium' || q === 'high' || q === 'ultra' ? q : null;
}
