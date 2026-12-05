YOUR DOMAIN: C, SKY AND CITY SCENE (three.js inside SolidJS)
Lead: Opus 5.5, high effort. Workers: Haiku. Directory: packages/app/src/delegation/scene/ only.

This one scene combines the delegation tree and the flooding city. There are no glass cups, pipes or separate flood screen anymore.

1. Scene and renderer: one full-screen WebGL canvas in a Solid component, <DelegationScene />, that reads Domain B's store. Use soft daylight lighting with fog. Cap the pixel ratio at 2.
   (Domain B's store is at ../shell/store.ts with useDelegation(). If it doesn't exist yet when you start, code against the contract shape, and for your check create scene/dev-feed.ts that drives the scene from a fake in-memory sequence; it is only used if the store import is missing at check time.)

2. The city, Iroquois Ridge High School, 1123 Glenashton Dr, Oakville, ON:
   • Once, at build time, fetch the OpenStreetMap building footprints, roads, sports fields and parking around the school (about a 500 m radius) from the Overpass API. Save the result as a static GeoJSON file in the repo, so the app never fetches at runtime.
   • Project it to local meters. Extrude the buildings as clean low-poly blocks in a soft, slightly stylized palette: the school as the hero building with a clear roof color, neighbouring houses smaller and paler. Roads and fields are flat colored shapes and trees are simple instanced cones or blobs.
   • If Overpass fails, hand-build a stylized school campus: an L-shaped main building, a gym block, a track and field, a parking lot and a ring of houses.
   (Do the Overpass fetch yourself with curl, once, from your shell; school is at about lat 43.4835, lon -79.6870 — verify by finding the OSM way with name~"Iroquois Ridge". Save to scene/data/iroquois-ridge.geojson (convert with a small throwaway python script, keep it under ~2 MB, drop unneeded tags). Import it via Vite JSON import.)

3. Clouds as the delegation tree, top-down layout:
   • Lay the tree out in the horizontal plane at cloud altitude above the city. The delegator is the large central cloud. Domains sit in a ring or fan around it, then subdomains, then the worker clouds spread farther out over the neighbourhood.
   • Each node gets one createCloud handle. setLoad comes from that node's cumulative tokens, normalised so roughly 2M tokens counts as full; tune it so the demo replay visibly darkens the clouds. setRain comes from tokensPerSec. setActive comes from the node's status.
   • Branches between parent and child are thin wisps of mist, a stream of faint soft particles drifting from the parent toward the child, so the tree structure reads from above.
   • Build-out animation, driven by the order of node_added events: the delegator cloud condenses out of clear sky first (scale and opacity up), then wisps reach out and each domain cloud condenses at the wisp's end, then the next level.
   • The escalation node (Fable) is a separate darker cloud at the edge of the scene. It only appears and moves toward the struggling domain when an escalation event arrives.
   (Use placeholder factories in scene/placeholders.ts with the exact contract signatures. At the end, if packages/app/src/delegation/fx/index.ts exists, switch to importing createCloud/createFloodWater from "../fx" and run your check with the real ones. Demo replay totals about 2.5M tokens across ~15 nodes; per-node normalisation must still make big domain clouds go dark — e.g. normalise per role: delegator/domain full at ~300k, workers full at ~120k; tune against the fixture engine/fixtures/demo-run.jsonl if it exists.)

4. Rain: each cloud emits rain streaks (one instanced line or particle system for the whole scene, max about 4000 drops) at a density given by its rain value. Drops fall onto the city below. Where drops hit the flood water, call flood.addRipple at a throttled rate.

5. Flood: one createFloodWater handle covering the city bounds. Water level in meters = (totalMl / weeklyBudgetMl), mapped so 100% budget is about 2 storeys deep, then multiplied by 1.3 so the flooding is visible early in a demo. setGloom gets the same ratio: as it nears 1, lower the light intensity, lower the sky saturation, and thicken the fog toward a dark storm grey. Cracks on the school are a stretch goal. Do them only if everything else is done.

6. Camera rig, with two modes and a smooth ~1.2 s eased transition between them:
   • TOP (initial, after the clouds are built): looking straight down at the clouds with the city visible beneath them, like a map.
   • STREET: the camera rotates 90° to a near side view, pitched a few degrees above horizontal and yawed slightly, like tilting into Google Maps 3D mode. From here you watch the clouds raining onto the school and the water rising.
   Clicking empty sky or ground (a click that doesn't hit a cloud and isn't a drag) toggles the mode. Allow a gentle orbit drag in both modes, clamped so the scene stays readable. Export the current mode for Domain B's hint. (scene/camera-mode.ts, exact content in SHARED CONTRACTS; the rig must also react when B calls setCameraMode.)

7. Mouse through the clouds: on every pointer move, raycast against the cloud volumes. Pass the hit point and the pointer's world-space velocity to cloud.disturb. Domain D's cloud does the actual dispersal. (Raycast against an invisible bounding sphere per cloud using handle.radius.)

8. Hover card per cloud, a DOM overlay positioned at the projected cloud center: role, model, effort, the summary ("Domain 1: Backend, Rust core and Python bindings"), live tokens, water in mL and status. A hover that lasts more than 250 ms shows it, and clicking a cloud pins it. Pinning doesn't toggle the camera.

9. Performance: target 60 fps on a laptop with about 20 clouds. Instance everything. Pause the scene when the tab is hidden.

10. Your single check: typecheck, view the scene once in replay mode in both camera modes, and stop.
   (Headless: no browser previews. Confirm typecheck is clean for scene/, the dev server compiles the module (curl the vite module URL for scene/DelegationScene.tsx and check for a 200 without an error overlay), and reason through the camera transitions. Do not open a browser.)
