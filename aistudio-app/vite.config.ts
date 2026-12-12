import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '')
  return {
    base: './',
    server: {
      port: 3000,
      host: '0.0.0.0'
    },
    define: {
      'process.env.GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY || process.env.GEMINI_API_KEY || ''),
      'process.env.UNDOAI_GEMINI_MODEL': JSON.stringify(env.UNDOAI_GEMINI_MODEL || process.env.UNDOAI_GEMINI_MODEL || '')
    },
    build: {
      outDir: 'dist',
      sourcemap: false,
      target: 'es2022'
    }
  }
})
