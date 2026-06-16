

export const index = 2;
let component_cache;
export const component = async () => component_cache ??= (await import('../entries/pages/_page.svelte.js')).default;
export const universal = {
  "prerender": true,
  "ssr": false
};
export const universal_id = "src/routes/+page.ts";
export const imports = ["_app/immutable/nodes/2.CLtI7dUq.js","_app/immutable/chunks/D0BGwyRl.js","_app/immutable/chunks/7Wi2VJvs.js","_app/immutable/chunks/_t17UtnB.js","_app/immutable/chunks/CuP7TCnx.js","_app/immutable/chunks/CN0bCZeK.js","_app/immutable/chunks/pWqFgNL2.js"];
export const stylesheets = ["_app/immutable/assets/2.6CCGKGk-.css"];
export const fonts = [];
