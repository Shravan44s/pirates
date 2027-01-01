/** PLACEHOLDER (to be replaced by the audio work): silent AudioAPI. */
import type { AudioAPI } from './types';

export class Audio implements AudioAPI {
  unlocked = false;
  play() { return null; }
  music() {}
  setAmbience() {}
}
