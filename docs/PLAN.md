# Pirates: The Drowned Crown — design and status

## The game

The Gilded Reach is a chain of islands where old pirate kings buried their hoards. Admiral Edric Hale's Iron Armada has come to
take the islands and their gold. You are a marooned quartermaster (you choose the look) with a leaky sloop, three loyal hands
and a torn piece of a map to the greatest hoard of all: the Drowned Crown. Build a crew and a fleet, dig up the islands, break
the Armada's hold island by island, and reach the Crown before Hale.

- **Act I, Marooned:** learn to sail, fight and dig; first upgrade; first crew.
- **Act II, War for the Reach:** the Armada arrives. Raid convoys, break blockades, besiege Fort Sovereign. Isolde Ravenscar,
  a rival pirate queen, becomes an uneasy ally.
- **Act III, The Drowned Crown:** storm season. Assemble the map, win the final fleet battle, make the last dig in the eye of
  the storm.

Core loop: hideout -> pick an operation -> sail (wind, weather, encounters) -> sea battle -> row ashore -> follow the map ->
dig -> fight -> carry loot back -> sail home (often chased) -> sell and upgrade -> repeat. Sailing hides island streaming.

## Islands (`game/src/story/data.ts`)

Gull's Rest (tropical, start) · Blackwater Cove (port, hideout: shipyard, tavern, vault) · Smuggler's Key (mangrove, fog) ·
Ashfall (volcano) · Fort Sovereign (the Armada fortress) · Bonewater Shoals (reef of wrecks) · Emerald Crest (jungle ruins) ·
Storm's Eye (cliffs in an endless hurricane).

## At sea

Wind direction and strength, three sail settings, rudder, momentum; waves roll and pitch the ship. Spyglass. Tap the map to
set a course. Day and night; clear, fog, rain, storm. Broadsides aimed with an arc preview; ammo: round (hull), chain
(sails), grape (crew), fire. Damage by zone: leaks and listing, masts fall, fire spreads. Board a beaten ship to capture its
cargo. Enemy captains keep their broadside on you, cross your stern, flee, or surrender.

## On land

Third-person: sprint, jump, roll, swim. Carrying a chest slows you and blocks weapons. Map clues based on landmarks and a
cursed compass that warms near buried loot. Hold to dig; the ground opens, dirt flies, the chest comes up with a cinematic
reveal. Cutlass light/heavy combos, block and riposte, dodge roll, flintlock (one shot, slow reload), powder bombs.
Enemies: navy marines and officers, rival pirates.

## Operations

Treasure Hunt · Convoy Raid · Blockade Run · Fort Siege · Boarding Action · Rescue · Bounty · Defend the Cove · Storm Salvage.

## Progression

Gold to spend; jewels and diamonds for rare upgrades. Ships: Sloop, Brigantine, Frigate, Galleon, Man-o'-War. Upgrade
tracks: hull, sails, cannons, crew, cutlass, flintlock, captain vitality; ammo types. Notoriety raises the Armada's response.

## Status

- [x] Foundation: engine (WebGPU + WebGL2 fallback), loop, input, quality tiers, physics, bench + screenshot tool, site shell
- [ ] Sea & sky: ocean, time of day, weather, post-processing, particles
- [ ] Ships: models, sailing, cannons, damage, enemy AI
- [ ] Islands: terrain, vegetation, props, forts, dig sites
- [ ] Characters: pirates, animation, on-foot control, digging, melee, pistol, land enemies
- [ ] Interface: site, HUD, menus, touch, fullscreen, PWA; backend: Supabase schema, RLS, economy functions
- [ ] Audio: sea, wind, cannons, swords, music
- [ ] Game flow: modes, operations, economy, saving, story beats
