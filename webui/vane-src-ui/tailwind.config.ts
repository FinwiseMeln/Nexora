import type { Config } from 'tailwindcss';

const themeDark = {
  50: '#131311',
  100: '#1C1C1A',
  200: '#2A2A28',
  300: '#393937',
};

const themeLight = {
  50: '#FFFFFF',
  100: '#F6F3EF',
  200: '#E5E2DE',
  300: '#DCDAD6',
};

const config: Config = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  darkMode: 'class',
  theme: {
    extend: {
      borderColor: {
        light: themeLight,
        dark: themeDark,
      },
      colors: {
        dark: {
          primary: themeDark[50],
          secondary: themeDark[100],
          ...themeDark,
        },
        light: {
          primary: '#FCF9F5',
          secondary: themeLight[100],
          ...themeLight,
        },
        vane: {
          primary: 'var(--vane-primary)',
          'on-primary': 'var(--vane-on-primary)',
          'primary-container': 'var(--vane-primary-container)',
          'on-primary-container': 'var(--vane-on-primary-container)',
          'primary-tint': 'var(--vane-primary-tint)',
          'on-primary-tint': 'var(--vane-on-primary-tint)',
          secondary: 'var(--vane-secondary)',
          'on-secondary': 'var(--vane-on-secondary)',
          'secondary-container': 'var(--vane-secondary-container)',
          'on-secondary-container': 'var(--vane-on-secondary-container)',
          tertiary: 'var(--vane-tertiary)',
          'on-tertiary': 'var(--vane-on-tertiary)',
          'tertiary-container': 'var(--vane-tertiary-container)',
          'on-tertiary-container': 'var(--vane-on-tertiary-container)',
          error: 'var(--vane-error)',
          'on-error': 'var(--vane-on-error)',
          'error-container': 'var(--vane-error-container)',
          'on-error-container': 'var(--vane-on-error-container)',
          success: 'var(--vane-success)',
          warning: 'var(--vane-warning)',
          background: 'var(--vane-background)',
          surface: 'var(--vane-surface)',
          'surface-dim': 'var(--vane-surface-dim)',
          'surface-bright': 'var(--vane-surface-bright)',
          'surface-container-lowest': 'var(--vane-surface-container-lowest)',
          'surface-container-low': 'var(--vane-surface-container-low)',
          'surface-container': 'var(--vane-surface-container)',
          'surface-container-high': 'var(--vane-surface-container-high)',
          'surface-container-highest': 'var(--vane-surface-container-highest)',
          'on-surface': 'var(--vane-on-surface)',
          'on-surface-muted': 'var(--vane-on-surface-muted)',
          'surface-variant': 'var(--vane-surface-variant)',
          'on-surface-variant': 'var(--vane-on-surface-variant)',
          outline: 'var(--vane-outline)',
          'outline-variant': 'var(--vane-outline-variant)',
          'inverse-surface': 'var(--vane-inverse-surface)',
          'inverse-on-surface': 'var(--vane-inverse-on-surface)',
        },
      },
      fontFamily: {
        display: ['"Onest"', '"Inter"', 'system-ui', 'sans-serif'],
        headline: ['"Onest"', '"Inter"', 'system-ui', 'sans-serif'],
        title: ['"Inter"', 'system-ui', 'sans-serif'],
        body: ['"Inter"', 'system-ui', 'sans-serif'],
        label: ['"Inter"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      boxShadow: {
        omnibox: '0 8px 30px rgba(28, 28, 26, 0.05)',
        'omnibox-dark': '0 10px 34px rgba(0, 0, 0, 0.32)',
      },
      transitionDuration: {
        'state-change': '120ms',
        'surface-enter': '220ms',
        'surface-exit': '150ms',
      },
      transitionTimingFunction: {
        'state-change': 'ease-out',
        'surface-enter': 'cubic-bezier(0.2, 0, 0, 1)',
        'surface-exit': 'cubic-bezier(0.3, 0, 1, 1)',
      },
    },
  },
  plugins: [
    require('@tailwindcss/typography'),
    require('@headlessui/tailwindcss')({ prefix: 'headless' }),
  ],
};

export default config;
