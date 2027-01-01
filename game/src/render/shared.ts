/**
 * TSL uniforms shared by everything in render/ (sky, ocean, particles, post). One set per page: the Environment writes
 * them every frame, the other parts only read them, so the ocean and the smoke are lit by the same sun without wiring.
 */
import * as THREE from 'three/webgpu';
import { mrt, uniform, vec4 } from 'three/tsl';
import type { EnvUniforms } from '../core/types';

export const U = {
  /** Towards the sun by day, the moon by night (what the directional light does). */
  sunDir: uniform(new THREE.Vector3(0.3, 0.8, 0.3).normalize()),
  /** Linear light colour times intensity of that light. */
  sunColor: uniform(new THREE.Color(3, 2.9, 2.7)),
  /** Sky light from above (linear, already scaled), for particles, rain and water body colour. */
  ambient: uniform(new THREE.Color(0.35, 0.45, 0.6)),
  fogColor: uniform(new THREE.Color(0.6, 0.7, 0.8)),
  /** 1 / visibility distance (m): 0.00015 clear .. 0.01 thick fog. */
  fogDensity: uniform(0.0002),
  /** 0 dry .. 1 soaked (rain). Surfaces can darken and shine with it. */
  wetness: uniform(0),
  /** Unit vector the wind blows towards (x, z). */
  windDir: uniform(new THREE.Vector2(0.8, 0.6).normalize()),
  windSpeed: uniform(8),
  /** Seconds, game time (stops while paused). */
  time: uniform(0),
  storm: uniform(0),
  /** 0..1 lightning flash brightness right now. */
  lightning: uniform(0),
  /** 0 night .. 1 noon. */
  daylight: uniform(1),
  /** 1 while the camera is under the water surface. */
  underwater: uniform(0),
  /** The camera's far plane: fog is forced to 1 there so the edge of the world melts into the sky. */
  viewDistance: uniform(4000),
};

export const envUniforms: EnvUniforms = {
  sunDir: U.sunDir,
  sunColor: U.sunColor,
  fogColor: U.fogColor,
  wetness: U.wetness,
  windDir: U.windDir,
  windSpeed: U.windSpeed,
  time: U.time,
};

/** The sky-lit environment map (PMREM), once the Environment has made one. Ocean reflections and fog colour read it. */
export const shared: { envMap: THREE.Texture | null; envListeners: ((t: THREE.Texture) => void)[] } = {
  envMap: null,
  envListeners: [],
};

/**
 * For see-through effects (smoke, sparks, rain, bolts): leave the post pipeline's normal target alone (alpha 0 blends
 * to no change), so ambient occlusion does not see the quads as solid rectangles.
 */
export const keepGBuffer = () => mrt({ normal: vec4(0) });
