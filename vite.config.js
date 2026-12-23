import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { cpSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export default defineConfig(({ mode }) => {
  const web = mode === 'web'
  return {
    base: web ? '/research-desk/' : '/',
    resolve: {
      alias: web
        ? [
            {
              find: /^\.\/runtime\.js$/,
              replacement: fileURLToPath(new URL('./web/runtime.js', import.meta.url)),
            },
          ]
        : [],
    },
    worker: { format: 'es' },
    plugins: [
      react(),
      web && {
        name: 'browser-resources',
        transformIndexHtml() {
          return [
            {
              tag: 'meta',
              attrs: {
                'http-equiv': 'Content-Security-Policy',
                content:
                  "default-src 'self'; connect-src 'self' blob: data:; font-src 'self' data: blob:; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; base-uri 'none'; form-action 'self'",
              },
              injectTo: 'head-prepend',
            },
          ]
        },
        writeBundle({ dir }) {
          for (const folder of ['cmaps', 'standard_fonts', 'wasm']) {
            cpSync('node_modules/pdfjs-dist/' + folder, dir + '/pdf/' + folder, { recursive: true })
          }
        },
      },
    ],
    build: { outDir: web ? 'dist-web' : 'dist', chunkSizeWarningLimit: 1500 },
  }
})
