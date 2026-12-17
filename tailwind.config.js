// Colours are CSS variables defined per theme (light / dark) in src/app.css.
const colors = Object.fromEntries([
  'primary', 'primary-container', 'on-primary', 'on-primary-container', 'secondary', 'tertiary',
  'tertiary-container', 'surface', 'surface-dim', 'surface-bright', 'surface-container-lowest',
  'surface-container-low', 'surface-container', 'surface-container-high',
  'surface-container-highest', 'surface-variant', 'on-surface', 'on-surface-variant', 'outline',
  'outline-variant', 'error', 'background', 'on-background', 'on-error'
].map(name => [name, `color-mix(in srgb, var(--md-sys-color-${name}) calc(<alpha-value> * 100%), transparent)`]));

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/**/*.{html,js,svelte,ts}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors,
      fontFamily: {
        'headline': ['Space Grotesk', 'sans-serif'],
        'body': ['Inter', 'sans-serif'],
        'label': ['Inter', 'sans-serif'],
        'mono': ['JetBrains Mono', 'monospace']
      },
      borderRadius: {
        'DEFAULT': '0.125rem',
        'lg': '0.25rem',
        'xl': '0.5rem',
        'full': '0.75rem'
      }
    }
  },
  plugins: []
};
