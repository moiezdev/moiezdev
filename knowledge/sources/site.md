---
source: How moiez.dev itself is built (from the repo's MOTION.md and code)
---

# This website: moiez.dev

## The hero animation (the "nano forge")

The animation at the top of the moiez.dev home page is the nano forge, which Moieez designed and coded himself. A few thousand small metal cubes (2,648 on desktop, 1,178 on phones), linked by thin hairlines, keep flying apart and re-assembling into new 3D shapes: a cube, a torus knot, a Möbius loop, a ringed planet whose ring debris breaks out of the globe, and a living liquid-metal blob. Once the cubes land, a slime spreads over the shape from two random spots, with tendrils, and fuses it into a smooth solid. Then the solid breaks back into cubes for the next shape.
It reacts to you: scrolling turns the shape and blows it apart into debris as you leave the hero, and scrolling back rebuilds it. Hovering peels part of the solid back into glowing loose cubes.
It's real 3D on a single WebGL2 canvas written from scratch, with no 3D library: one instanced cube mesh with the whole morph running in the vertex shader. It loads after the page is shown, pauses when off screen, has a gentle version for reduced motion, and keeps a static glow when WebGL2 isn't available.

## How the site is built

React and Vite single-page app, prerendered to static HTML so every page shows content before JavaScript loads, deployed on Vercel. Light and dark themes, English and Arabic (right-to-left) versions, smooth page transitions with the View Transitions API, and an animated architecture explainer. The chat assistant, Forge, runs on Vercel serverless functions as a RAG agent over his CV, LinkedIn, GitHub and site data.
