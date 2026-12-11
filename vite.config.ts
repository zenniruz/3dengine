import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const server = { host: '0.0.0.0', allowedHosts: ['.e2b.app'] }

export default defineConfig({
  plugins: [react()],
  base: './',
  server,
  preview: server,
  worker: { format: 'es' },
  build: {
    license: { fileName: 'third-party-notices.txt' },
    rolldownOptions: {
      output: {
        // Keep the math, rendering and UI runtimes cacheable across app releases.
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            { name: 'three-core', test: /three\.core\.js$/ },
            { name: 'three-webgl', test: /three\.module\.js$/ },
            { name: 'react', test: /node_modules[\\/](?:react|react-dom|scheduler)[\\/]/ },
          ],
        },
      },
    },
  },
})
