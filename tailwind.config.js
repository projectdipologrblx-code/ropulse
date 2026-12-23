/** @type {import('tailwindcss').Config} */
export default {
  content: ['./public/**/*.html', './src/**/*.js'],
  theme: {
    extend: {
      colors: {
        rp: {
          bg: '#090C10', card: '#11151C', raised: '#151B24', border: '#1E242E',
          cyan: '#00D8FF', green: '#10B981', rose: '#FB7185', muted: '#8491A3', text: '#F3F6FA'
        }
      },
      fontFamily: { sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'], mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'] },
      animation: { 'delta-up': 'deltaUp 850ms ease-out', 'delta-down': 'deltaDown 850ms ease-out', 'fade-in': 'fadeIn 180ms ease-out' },
      keyframes: {
        deltaUp: { '0%': { backgroundColor: 'rgba(16,185,129,.22)' }, '100%': { backgroundColor: 'transparent' } },
        deltaDown: { '0%': { backgroundColor: 'rgba(251,113,133,.20)' }, '100%': { backgroundColor: 'transparent' } },
        fadeIn: { from: { opacity: '0', transform: 'translateY(5px)' }, to: { opacity: '1', transform: 'translateY(0)' } }
      }
    }
  },
  plugins: []
};
