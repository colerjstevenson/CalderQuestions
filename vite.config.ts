import react from '@vitejs/plugin-react'
import { existsSync, readFileSync } from 'node:fs'
import { Agent } from 'node:https'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), 'CALDER_')
  const isStatic = mode === 'static'
  if (isStatic && !existsSync(resolve('static-data', 'library.json'))) {
    throw new Error('Export the collection first: uv run python server\\manage.py export_static --confirm-public')
  }
  const data = process.env.CALDER_DATA_DIR || env.CALDER_DATA_DIR
    || resolve(homedir(), 'CalderQuestionsData')
  const https = command === 'serve' && !isStatic && !process.env.VITEST ? {
    cert: readFileSync(resolve(data, 'https', 'server.pem')),
    key: readFileSync(resolve(data, 'https', 'server.key')),
  } : undefined
  return {
    base: isStatic ? './' : '/',
    publicDir: isStatic ? 'static-data' : 'public',
    build: { outDir: isStatic ? 'dist-static' : 'dist' },
    plugins: [react(), ...(isStatic ? [{
      name: 'static-entry',
      transformIndexHtml: {
        order: 'pre' as const,
        handler: (html: string) => html.replace('/src/main.tsx', '/src/static-main.tsx')
          .replace('Your private, local question and answer library.', 'A read-only question and answer collection.')
          .replace(/^\s*<link rel="icon"[^>]*\/>/m, ''),
      },
    }] : [])],
    server: {
      host: '127.0.0.1',
      strictPort: true,
      https,
      proxy: https ? {
        '/api': {
          target: 'https://127.0.0.1:8443',
          changeOrigin: false,
          agent: new Agent({ ca: readFileSync(resolve(data, 'https', 'rootCA.cer')) }),
        },
      } : undefined,
    },
  }
})
