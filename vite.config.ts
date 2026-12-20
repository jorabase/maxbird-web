import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    target: 'es2020',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('hls.js')) return 'vendor-hls'
            if (id.includes('pdfjs-dist')) return 'vendor-pdf'
            if (id.includes('dexie')) return 'vendor-db'
            if (id.includes('lucide-react')) return 'vendor-icons'
            if (id.includes('@tanstack/react-query') || id.includes('zustand')) return 'vendor-state'
          }
        },
      },
    },
  },
})
