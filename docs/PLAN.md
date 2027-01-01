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
- [x] Sea & sky: Gerstner ocean with shallows and wakes, day-night sky, weather, CSM shadows, post pipeline, pooled VFX
- [x] Ships: five procedural classes, sailing physics, broadsides, damage and sinking, surrender and boarding, naval AI
- [x] Islands: eight biomes, streamed terrain, vegetation, Blackwater town, Fort Sovereign, landmarks, dig sites
- [x] Characters: retargeted pirates and marines, animation layers, on-foot control, digging, cutlass/pistol/bomb, land AI
- [x] Interface: landing site, HUD, menus, touch, fullscreen, PWA
- [x] Backend: Pirates schemas in the shared Shift-back Supabase project, RPC-only economy, 52 tests (not yet applied to the live project)
- [x] Audio: 41-sound catalog, ambience, streamed music moods (all CC0 or synthesised)
- [x] Game flow: title, sea, ashore, port, 10 story operations + contracts, economy through cloud.ts, saving, weather, music

Live: https://pirates-umber.vercel.app (Vercel, bom1). Guest progress saves in the browser until Supabase is connected.

### Next
- Apply the migrations to the Shift-back project; set NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY / SITE_URL on Vercel; add the site to the Auth redirect list.
- Boarding fight on deck (today boarding resolves at once), ramming damage, smarter naval tactics.
- Sunset lighting on shaded ground is too dark; tune ambient and exposure at golden hour.
- Test on real phones (only headless Chrome on an M2 so far); a real shovelling animation; gamepad menu navigation.
