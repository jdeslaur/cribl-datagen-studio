import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  // The pack is served from an arbitrary base path inside the Cribl platform,
  // so index.html must reference assets relatively.
  base: './',
  plugins: [react()],
  build: {
    outDir: 'dist',
    // Corpus chunks are fetched at runtime, never inlined.
    assetsInlineLimit: 4096,
  },
})
