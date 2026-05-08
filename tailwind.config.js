/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/**/*.{html,js,svelte,ts}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        'primary': '#55d7ed',
        'primary-container': '#005f6b',
        'primary-fixed': '#9eefff',
        'primary-fixed-dim': '#55d7ed',
        'on-primary': '#00363e',
        'on-primary-fixed': '#001f24',
        'on-primary-fixed-variant': '#004e59',
        'on-primary-container': '#5bdcf2',
        'secondary': '#bbc8d0',
        'secondary-container': '#3c494f',
        'secondary-fixed': '#d7e4ec',
        'secondary-fixed-dim': '#bbc8d0',
        'on-secondary': '#263238',
        'on-secondary-container': '#aab7bf',
        'on-secondary-fixed': '#111d23',
        'on-secondary-fixed-variant': '#3c494f',
        'tertiary': '#d4bbff',
        'tertiary-container': '#663fa9',
        'tertiary-fixed': '#ebdcff',
        'tertiary-fixed-dim': '#d4bbff',
        'on-tertiary': '#3f0f81',
        'on-tertiary-container': '#d8c1ff',
        'on-tertiary-fixed': '#260058',
        'on-tertiary-fixed-variant': '#572e99',
        'surface': '#121416',
        'surface-dim': '#121416',
        'surface-bright': '#38393c',
        'surface-container-lowest': '#0c0e10',
        'surface-container-low': '#1a1c1e',
        'surface-container': '#1e2022',
        'surface-container-high': '#282a2c',
        'surface-container-highest': '#333537',
        'surface-variant': '#333537',
        'surface-tint': '#55d7ed',
        'on-surface': '#e2e2e5',
        'on-surface-variant': '#bec8c9',
        'on-background': '#e2e2e5',
        'background': '#121416',
        'outline': '#889393',
        'outline-variant': '#3f4949',
        'error': '#ffb4ab',
        'error-container': '#93000a',
        'on-error': '#690005',
        'on-error-container': '#ffdad6',
        'inverse-surface': '#e2e2e5',
        'inverse-on-surface': '#2f3133',
        'inverse-primary': '#006876'
      },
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
