YOUR DOMAIN: D, PREMIUM VISUALS (Fable)
Lead: Fable 5.2 (claude-fable-5-2), high effort. Directory: packages/app/src/delegation/fx/ only.

This is the one domain where the lead writes its own code. These visuals are the showpiece and must not be handed to Haiku. Fable may still hand plain boilerplate (exports, types, prop plumbing) to Haiku workers.
Implement the three pieces in contracts.ts:
(Export them all from packages/app/src/delegation/fx/index.ts: export { LiquidMetalFrame, createCloud, createFloodWater }. Plain three.js 0.170 (already installed), ShaderMaterial / InstancedBufferGeometry, no extra npm deps. The handles must match the types in contracts.ts exactly, including baseHeight and radius on CloudHandle. Scale: one world unit = one metre; clouds sit at ~120-180 m altitude above a ~1 km city, cloud radius roughly 25 m at load 0 up to ~60 m at load 1; the camera can be ~500 m away in top view, so particles must read at that distance.)

1. createCloud: very misty, fluffy, soft clouds. Not cartoon puffballs, not hard-edged spheres.
   • Build each cloud from a few hundred to ~1500 soft billboarded particles, instanced with a single shared material. Use a noise-based soft sprite with depth-faded edges, layered over a few seeded lobes so every cloud has its own shape. Light it with a cheap fake from the sun direction (brighter tops, darker bellies) and a soft rim when backlit.
   • Optionally add a light raymarched noise volume for the core if the frame budget allows.
   • setLoad grows the particle spread, raises the density and darkens the base toward a heavy rain-cloud grey. setActive adds slow internal churn.
   • MOUSE DISPERSAL, the key interaction: disturb() pushes particles near the pointer's path outward along the path normal plus the pointer velocity, with falloff, like a plane cutting through a cloud. This leaves a visible tunnel or trail of thinned mist. Each particle then springs back to its rest position over about 1.5 to 3 seconds, with curl-noise drift so the cloud re-forms organically instead of snapping back.
   • Do this on the GPU: keep rest positions and offsets in an instance attribute or a small ping-pong texture, so hundreds of particles per cloud stay cheap.
   • Rain is emitted by Domain C. Expose the cloud's base height and radius on the handle so C can place the rain.

2. createFloodWater, based on the "pond water effects" reference:
   • A water surface with shaded depth (darker over deeper spots), bright foam where it meets building walls and the ground, gentle ripples, and ring ripples from addRipple (raindrop hits). Give it a slightly dithered, pixel-crisp stylization so it matches the reference's look in 3D.
   • setLevel animates the height smoothly.
   • setGloom shifts the water toward murky dark green-grey and kills the specular highlights.
   (Foam against walls: use the scene depth texture if cheap, otherwise a procedural edge band near the bounds plus noise; don't block on it.)

3. LiquidMetalFrame (Solid component), based on the "liquid metal" reference: a pale rounded composer with thin chrome rims that catch small iridescent highlights, a raised circular "+" button with a chrome ring, soft shadows, and a faint construction grid behind it. The highlights on the chrome edge must move: they slide around the rim slowly over time and react to the pointer, so the chrome seems to reflect moving water.
   (CSS + a conic-gradient/ SVG or small canvas approach is fine; it must take {children, intensity?} and render children inside the pale composer area. Width ~ min(720px, 92vw).)

Your single check: a scratch route that renders one cloud, the flood water and the frame with sliders for load, rain, level and gloom. Sweep the mouse through the cloud once to confirm the trail forms and heals. Typecheck, commit, and report.
(Scratch page = component fx/FxLab.tsx exported from fx/; do NOT edit the app router (Domain B owns it) — the delegator wires a /fx-lab route at integration. You are headless with no browser: "sweep the mouse" means reason carefully through the disturb/heal math and make sure the shaders compile — compile them in a quick Node/Bun script is not possible without WebGL, so review GLSL carefully for type errors (float/int literals, vec sizes, precision). Typecheck from packages/app and filter to fx/. Commit only packages/app/src/delegation/fx/.)
