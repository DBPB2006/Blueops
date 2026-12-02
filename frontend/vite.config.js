import { defineConfig } from 'vite'
import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    tailwindcss(),
    react(),
    babel({ presets: [reactCompilerPreset()] })
  ],
  optimizeDeps: {
    include: ['@blueops/schema', '@blueops/graph', '@blueops/validator', 'zod'],
  },
  build: {
    commonjsOptions: {
      include: [/shared\//, /node_modules/],
      transformMixedEsModules: true,
    },
  },
})
