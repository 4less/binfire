export const manifest = (() => {
function __memo(fn) {
	let value;
	return () => value ??= (value = fn());
}

return {
	appDir: "_app",
	appPath: "_app",
	assets: new Set([".nojekyll","coi-serviceworker.js","favicon.png"]),
	mimeTypes: {".js":"text/javascript",".png":"image/png"},
	_: {
		client: {start:"_app/immutable/entry/start.BuwG5nEN.js",app:"_app/immutable/entry/app.B953Oyp3.js",imports:["_app/immutable/entry/start.BuwG5nEN.js","_app/immutable/chunks/BYEEJgt1.js","_app/immutable/chunks/D6zPQbuQ.js","_app/immutable/chunks/S-bjRZEA.js","_app/immutable/entry/app.B953Oyp3.js","_app/immutable/chunks/CAWazqIB.js","_app/immutable/chunks/D6zPQbuQ.js","_app/immutable/chunks/eFruoLJ5.js","_app/immutable/chunks/B4w6VXUT.js","_app/immutable/chunks/DZxbUrfG.js","_app/immutable/chunks/S-bjRZEA.js"],stylesheets:[],fonts:[],uses_env_dynamic_public:false},
		nodes: [
			__memo(() => import('./nodes/0.js')),
			__memo(() => import('./nodes/1.js')),
			__memo(() => import('./nodes/2.js'))
		],
		remotes: {
			
		},
		routes: [
			{
				id: "/",
				pattern: /^\/$/,
				params: [],
				page: { layouts: [0,], errors: [1,], leaf: 2 },
				endpoint: null
			}
		],
		prerendered_routes: new Set([]),
		matchers: async () => {
			
			return {  };
		},
		server_assets: {}
	}
}
})();
