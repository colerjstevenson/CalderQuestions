import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { Agent } from 'node:https'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), 'CALDER_')
  const data = process.env.CALDER_DATA_DIR || env.CALDER_DATA_DIR
    || resolve(homedir(), 'CalderQuestionsData')
  const https = command === 'serve' && !process.env.VITEST ? {
    cert: readFileSync(resolve(data, 'https', 'server.pem')),
    key: readFileSync(resolve(data, 'https', 'server.key')),
  } : undefined
  return {
    plugins: [react()],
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
