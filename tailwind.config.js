/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    /*
     * `sm` is pinned to 600px (Tailwind's default is 640px) because the spec
     * switches the bottom nav to a left rail at exactly 600px. Every view uses
     * `sm:` for that switch, so overriding the breakpoint keeps them consistent.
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
        /* Surfaces */
        base: '#121313',
        card: '#1C1E1D',
        elevated: '#222424',
        keypad: '#2A3032',
        hud: '#212C2B',
        subtle: '#2B2E2D',

        /* Brand */
        brand: {
          DEFAULT: '#22C55E',
          lime: '#22C55E',
          'lime-bright': '#74E384',
        },

        /* Ink used on top of brand-lime */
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
          streak: '#F97316',
          xp: '#F59E0B',
          pi: '#34D399',
          error: '#EF4444',
        },

        /* Text */
        text: {
          primary: '#FFFFFF',
          secondary: '#8B949E',
          tertiary: '#5C6669',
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
        /* iOS home-indicator safe area; `pb-safe` keeps the bottom nav clear. */
        safe: 'env(safe-area-inset-bottom, 0px)',
      },
      minHeight: {
        /* Touch-target floor from the platform guidance. */
        touch: '48px',
      },
      minWidth: {
        touch: '48px',
      },
    },
  },
  plugins: [
    /**
     * `pb-safe` / `mb-safe` — pad by the device safe-area inset so content is
     * never hidden behind the iOS home indicator or Android gesture bar.
     */
    function safeAreaPlugin({ addUtilities }) {
      addUtilities({
        '.pb-safe': { 'padding-bottom': 'env(safe-area-inset-bottom, 0px)' },
        '.pt-safe': { 'padding-top': 'env(safe-area-inset-top, 0px)' },
        '.pl-safe': { 'padding-left': 'env(safe-area-inset-left, 0px)' },
        '.pr-safe': { 'padding-right': 'env(safe-area-inset-right, 0px)' },
        '.mb-safe': { 'margin-bottom': 'env(safe-area-inset-bottom, 0px)' },
      });
    },
  ],
};