/**
 * PLACEHOLDER (to be replaced by the sea & sky work): a fixed sun, a hemisphere light and the TSL sky.
 * Implements EnvironmentAPI so everything else can be built against it now.
 */
import * as THREE from 'three/webgpu';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import type { EnvironmentAPI, Tickable, Weather } from '../core/types';

export class Environment implements EnvironmentAPI, Tickable {
  timeOfDay = 10;
  timeScale = 0;
  weather: Weather = 'clear';
  readonly windDir = new THREE.Vector2(0.8, 0.6).normalize();
  windSpeed = 8;
  readonly sunDir = new THREE.Vector3();
  daylight = 1;
  storminess = 0;
  readonly sun = new THREE.DirectionalLight(0xfff1dc, 3);
  readonly hemi = new THREE.HemisphereLight(0xbcd8ff, 0x3a4a3f, 0.9);
  readonly sky = new SkyMesh();

  constructor(scene: THREE.Scene) {
    this.sky.scale.setScalar(10000);
    scene.add(this.sky, this.sun, this.sun.target, this.hemi);
    this.sun.castShadow = true;
    this.setTimeOfDay(this.timeOfDay);
  }

  setTimeOfDay(h: number) {
    this.timeOfDay = ((h % 24) + 24) % 24;
    const a = ((this.timeOfDay - 6) / 12) * Math.PI; // 0 at sunrise, PI at sunset
    this.sunDir.set(Math.cos(a) * 0.8, Math.sin(a), 0.45).normalize();
    this.daylight = Math.max(0, Math.sin(a));
    this.sky.sunPosition.value.copy(this.sunDir);
    this.sun.position.copy(this.sunDir).multiplyScalar(200);
  }

  setWeather(w: Weather) {
    this.weather = w;
    this.storminess = w === 'storm' ? 1 : w === 'rain' ? 0.5 : 0;
  }

  update(dt: number) {
    if (this.timeScale) this.setTimeOfDay(this.timeOfDay + dt * this.timeScale);
  }
}
