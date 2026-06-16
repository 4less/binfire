import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

/** @type {import('@sveltejs/kit').Config} */
const config = {
  preprocess: vitePreprocess(),
  kit: {
    adapter: adapter({
      pages: 'build',
      assets: 'build',
      fallback: 'index.html',
      precompress: false,
      strict: false
    }),
    paths: {
      // Set by the GitHub Pages workflow to '/<repo>' for project-page hosting.
      // Empty locally (and for user/custom-domain sites).
      base: process.env.BASE_PATH ?? ''
    }
  }
};

export default config;
