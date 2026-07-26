import type { Config } from 'tailwindcss';

export default {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}', './lib/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Lumen's brand tokens. These are the same names the Growth Contract
        // declares in brand_constraints, so a generated tree can only reference
        // colours the brand already owns.
        lumen: {
          bg: '#fbfaf8',
          ink: '#1c1a17',
          muted: '#6b6559',
          line: '#e5e0d8',
          brand: '#8a5a2b',
          brandDark: '#6d461f',
          accent: '#2f6f4f',
        },
      },
      fontFamily: {
        display: ['Georgia', 'serif'],
      },
    },
  },
  plugins: [],
} satisfies Config;
