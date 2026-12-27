import { defineConfig } from 'vite'

export default defineConfig({
  server: {
    proxy: {
      '/api/health': {
        target: process.env.API_TARGET || 'http://127.0.0.1:8085',
        rewrite: () => '/actuator/health/readiness'
      },
      '/api': process.env.API_TARGET || 'http://127.0.0.1:8085'
    }
  }
})
