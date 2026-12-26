import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const { VITE_SEARCH_PROVIDER: provider = 'local' } = loadEnv(mode, process.cwd())
  if (!['local', 'photon'].includes(provider)) {
    throw new Error('VITE_SEARCH_PROVIDER must be local or photon')
  }
  return {}
})
