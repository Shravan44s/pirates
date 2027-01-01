import { ISLANDS } from '@game/story/data';
import type { TreasureMapData } from './TreasureParchment';
import { coastline } from './mapGeo';

/** A treasure map of Gull's Rest, for the website and the mock HUD (the game sends its own). */
export function sampleTreasureMap(found = false): TreasureMapData {
  const isl = ISLANDS[0];
  return {
    island: isl.name,
    title: 'The Marigold’s Pay Chest',
    clue: 'From the broken mast walk toward the twin palms. Where Skull Rock throws its shadow at noon, dig.',
    landmarks: [
      { name: 'The broken mast', x: isl.x - 120, z: isl.z - 70 },
      { name: 'Twin palms', x: isl.x + 30, z: isl.z + 95 },
      { name: 'Skull Rock', x: isl.x + 110, z: isl.z - 20 },
      { name: 'Old watchtower', x: isl.x - 60, z: isl.z + 150 },
    ],
    x: isl.x + 60, z: isl.z + 35, radius: 42,
    outline: coastline(isl, 36).map(([x, z]) => ({ x: isl.x + x, z: isl.z + z })),
    found,
  };
}
