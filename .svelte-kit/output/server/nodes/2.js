

export const index = 2;
let component_cache;
export const component = async () => component_cache ??= (await import('../entries/pages/_page.svelte.js')).default;
export const universal = {
  "prerender": true,
  "ssr": false
};
export const universal_id = "src/routes/+page.ts";
export const imports = ["_app/immutable/nodes/2.Bv00TE4g.js","_app/immutable/chunks/fgfnr2VH.js","_app/immutable/chunks/CE6Gn370.js","_app/immutable/chunks/C8Ty8H6n.js","_app/immutable/chunks/KvWxeWF_.js","_app/immutable/chunks/BVVZjq--.js","_app/immutable/chunks/lBr5eacP.js","_app/immutable/chunks/CPZI9F0D.js"];
export const stylesheets = ["_app/immutable/assets/2.D7-pc1S3.css"];
export const fonts = [];
