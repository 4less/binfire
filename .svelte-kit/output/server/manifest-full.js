export const manifest = (() => {
function __memo(fn) {
	let value;
	return () => value ??= (value = fn());
}

return {
	appDir: "_app",
	appPath: "binfire/_app",
	assets: new Set([".nojekyll","coi-serviceworker.js","favicon.png"]),
	mimeTypes: {".js":"text/javascript",".png":"image/png"},
	_: {
		client: {start:"_app/immutable/entry/start.BLyClWKo.js",app:"_app/immutable/entry/app.WJ1ZnyXk.js",imports:["_app/immutable/entry/start.BLyClWKo.js","_app/immutable/chunks/p9d4Delu.js","_app/immutable/chunks/7Wi2VJvs.js","_app/immutable/chunks/_t17UtnB.js","_app/immutable/entry/app.WJ1ZnyXk.js","_app/immutable/chunks/CN0bCZeK.js","_app/immutable/chunks/7Wi2VJvs.js","_app/immutable/chunks/pWqFgNL2.js","_app/immutable/chunks/CuP7TCnx.js","_app/immutable/chunks/D0BGwyRl.js","_app/immutable/chunks/_t17UtnB.js"],stylesheets:[],fonts:[],uses_env_dynamic_public:false},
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
