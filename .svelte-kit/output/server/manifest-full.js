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
		client: {start:"_app/immutable/entry/start.CUJX63n3.js",app:"_app/immutable/entry/app.D1Enj5GD.js",imports:["_app/immutable/entry/start.CUJX63n3.js","_app/immutable/chunks/BUShp-zj.js","_app/immutable/chunks/CE6Gn370.js","_app/immutable/chunks/C8Ty8H6n.js","_app/immutable/entry/app.D1Enj5GD.js","_app/immutable/chunks/BVVZjq--.js","_app/immutable/chunks/CE6Gn370.js","_app/immutable/chunks/lBr5eacP.js","_app/immutable/chunks/KvWxeWF_.js","_app/immutable/chunks/fgfnr2VH.js","_app/immutable/chunks/C8Ty8H6n.js"],stylesheets:[],fonts:[],uses_env_dynamic_public:false},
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
