import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const pagesBasePath = process.env.VITE_BASE_PATH

// https://vite.dev/config/
export default defineConfig({
  // GitHub Actions provides this from `configure-pages`; locally the app stays at `/`.
  base: pagesBasePath ? `${pagesBasePath.replace(/\/+$/, '')}/` : '/',
  plugins: [react()],
})
