import { createServer } from 'node:net'
import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

// pi 是纯 TS 包，随主进程打包（不走 node_modules 外置）
const PI_PACKAGES = ['@earendil-works/pi-agent-core', '@earendil-works/pi-ai', '@earendil-works/pi-schema', '@earendil-works/pi-mcp']

const profileChat = process.env.PILOT_PROFILE_CHAT === '1'

async function rendererPort(): Promise<number> {
  // Keep the dev origin stable unless Windows has reserved the port for system use.
  return new Promise((resolvePort, reject) => {
    const probe = createServer()
    probe.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EACCES' || error.code === 'EADDRINUSE') resolvePort(0)
      else reject(error)
    })
    probe.listen(4173, 'localhost', () => probe.close(() => resolvePort(4173)))
  })
}

export default defineConfig(async ({ command }) => ({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: PI_PACKAGES })],
    resolve: {
      alias: { '@shared': resolve('src/shared') },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: { '@shared': resolve('src/shared') },
    },
  },
  renderer: {
    define: { PILOT_CHAT_PROFILING: JSON.stringify(profileChat) },
    server: command === 'serve' && process.platform === 'win32' ? { port: await rendererPort() } : undefined,
    resolve: {
      alias: {
        ...(profileChat ? { 'react-dom/client': 'react-dom/profiling' } : {}),
        '@renderer': resolve('src/renderer/src'),
        '@shared': resolve('src/shared'),
      },
    },
    plugins: [react(), tailwindcss()],
  },
}))
