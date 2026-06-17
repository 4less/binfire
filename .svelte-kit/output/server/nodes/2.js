

export const index = 2;
let component_cache;
export const component = async () => component_cache ??= (await import('../entries/pages/_page.svelte.js')).default;
export const universal = {
  "prerender": true,
  "ssr": false
};
export const universal_id = "src/routes/+page.ts";
export const imports = ["_app/immutable/nodes/2.D_iT5clw.js","_app/immutable/chunks/C7e3h1wt.js","_app/immutable/chunks/Q1iTnjZ1.js","_app/immutable/chunks/BdJ6SY1V.js","_app/immutable/chunks/KOesSEqb.js","_app/immutable/chunks/BfVMPXTZ.js","_app/immutable/chunks/BY1PABcM.js"];
export const stylesheets = ["_app/immutable/assets/2.CxpwPWWI.css"];
export const fonts = [];
