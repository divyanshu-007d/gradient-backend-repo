import type { Config } from 'tailwindcss';

export default {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}', './lib/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: {
          950: '#0a0a0b',
          900: '#111113',
          800: '#1a1a1d',
          700: '#26262b',
          600: '#3a3a42',
          400: '#8a8a96',
          200: '#d4d4dc',
        },
        // Tier colours are semantic, not decorative: the registry is a safety
        // surface and it should read as one.
        tier: {
          frozen: '#e5484d',
          protected: '#f5a524',
          free: '#30a46c',
        },
      },
      fontFamily: {
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
    },
  },
  plugins: [],
} satisfies Config;
