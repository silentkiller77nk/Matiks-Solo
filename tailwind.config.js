/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    /*
     * `sm` is pinned to 600px (Tailwind's default is 640px) because existing
     * views switch layout classes at 600px.
     */
    screens: {
      sm: '600px',
      md: '768px',
      lg: '1024px',
      xl: '1280px',
      '2xl': '1536px',
    },
    extend: {
      colors: {
        /* Semantic High-Tech Dual Theme surfaces (CSS-variable backed) */
        base: 'var(--bg-base)',
        surface: 'var(--bg-surface)',
        'surface-2': 'var(--bg-surface-2)',
        card: 'var(--bg-surface)',
        elevated: 'var(--bg-surface-2)',
        keypad: 'var(--bg-surface-2)',
        hud: 'var(--bg-surface)',
        subtle: 'var(--border-subtle)',
        strong: 'var(--border-strong)',

        /* Theme-aware primary & secondary accents */
        accent: {
          DEFAULT: 'var(--accent-primary)',
          primary: 'var(--accent-primary)',
          bright: 'var(--accent-bright)',
          tint: 'var(--accent-tint)',
          secondary: 'var(--accent-secondary)',
        },
        'on-accent': 'var(--on-accent)',

        /* Legacy brand tokens preserved for existing views & contrast guard */
        brand: {
          DEFAULT: '#22C55E',
          lime: '#22C55E',
          'lime-bright': '#74E384',
        },

        /* Ink used on top of brand-lime (always near-black for WCAG AA) */
        ink: '#0A0A0A',

        /* Category accents */
        category: {
          mathematics: '#EAB308',
          memory: '#3B82F6',
          puzzle: '#EC4899',
          logic: '#8B5CF6',
          attention: '#06B6D4',
          speed: '#FB923C',
        },

        /* Status / economy */
        status: {
          success: 'var(--status-success)',
          error: 'var(--status-error)',
          warn: 'var(--status-warn)',
          streak: '#F97316',
          xp: '#F59E0B',
          pi: '#34D399',
        },

        /* Text (CSS-variable backed) */
        text: {
          primary: 'var(--text-primary)',
          secondary: 'var(--text-secondary)',
          tertiary: 'var(--text-muted)',
          muted: 'var(--text-muted)',
        },
      },
      fontFamily: {
        sans: ['var(--font-sans)'],
        mono: ['var(--font-mono)'],
      },
      fontVariantNumeric: {
        'tabular-nums': 'tabular-nums',
      },
      borderRadius: {
        card: '14px',
        key: '12px',
      },
      spacing: {
        hud: '56px',
        /* Home-indicator / gesture-bar safe area. */
        safe: 'env(safe-area-inset-bottom, 0px)',
      },
      minHeight: {
        /* Touch-target floor from the platform guidance. */
        touch: '48px',
      },
      minWidth: {
        touch: '48px',
      },
      transitionDuration: {
        fast: '120ms',
        micro: '150ms',
      },
    },
  },
  plugins: [
    /**
     * Safe-area inset utilities for Android gesture bar and notch cutouts.
     */
    function safeAreaPlugin({ addUtilities }) {
      addUtilities({
        '.pb-safe': { 'padding-bottom': 'env(safe-area-inset-bottom, 0px)' },
        '.pt-safe': { 'padding-top': 'env(safe-area-inset-top, 0px)' },
        '.px-safe': {
          'padding-left': 'env(safe-area-inset-left, 0px)',
          'padding-right': 'env(safe-area-inset-right, 0px)',
        },
        '.pl-safe': { 'padding-left': 'env(safe-area-inset-left, 0px)' },
        '.pr-safe': { 'padding-right': 'env(safe-area-inset-right, 0px)' },
        '.mb-safe': { 'margin-bottom': 'env(safe-area-inset-bottom, 0px)' },
      });
    },
  ],
};
