

export const index = 2;
let component_cache;
export const component = async () => component_cache ??= (await import('../entries/pages/_page.svelte.js')).default;
export const universal = {
  "prerender": true,
  "ssr": false
};
export const universal_id = "src/routes/+page.ts";
export const imports = ["_app/immutable/nodes/2.CMXtWf6J.js","_app/immutable/chunks/DZxbUrfG.js","_app/immutable/chunks/D6zPQbuQ.js","_app/immutable/chunks/S-bjRZEA.js","_app/immutable/chunks/B4w6VXUT.js","_app/immutable/chunks/CAWazqIB.js","_app/immutable/chunks/eFruoLJ5.js","_app/immutable/chunks/V8aUlqlg.js"];
export const stylesheets = ["_app/immutable/assets/2.SdNq9moV.css"];
export const fonts = [];
