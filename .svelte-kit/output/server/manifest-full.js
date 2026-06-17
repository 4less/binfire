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
		client: {start:"_app/immutable/entry/start._6tRn4S2.js",app:"_app/immutable/entry/app.VYCiCLQV.js",imports:["_app/immutable/entry/start._6tRn4S2.js","_app/immutable/chunks/BTx2hUF6.js","_app/immutable/chunks/Q1iTnjZ1.js","_app/immutable/chunks/BdJ6SY1V.js","_app/immutable/entry/app.VYCiCLQV.js","_app/immutable/chunks/BfVMPXTZ.js","_app/immutable/chunks/Q1iTnjZ1.js","_app/immutable/chunks/BY1PABcM.js","_app/immutable/chunks/KOesSEqb.js","_app/immutable/chunks/C7e3h1wt.js","_app/immutable/chunks/BdJ6SY1V.js"],stylesheets:[],fonts:[],uses_env_dynamic_public:false},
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
