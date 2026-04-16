/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx,ts,tsx}'],
  theme: {
    extend: {
      colors: {
        vocals: '#E8576A',
        drums:  '#F5A623',
        bass:   '#4A90E2',
        other:  '#5AC8C8',
      },
    },
  },
  plugins: [],
}
