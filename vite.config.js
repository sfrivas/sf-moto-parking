import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode, command }) => {
  const { VITE_SEARCH_PROVIDER: provider = 'local', VITE_GOOGLE_MAPS_API_KEY: key } = loadEnv(
    mode,
    process.cwd(),
  )
  if (!['local', 'photon', 'google'].includes(provider)) {
    throw new Error('VITE_SEARCH_PROVIDER must be local, photon or google')
  }
  if (command === 'build' && provider === 'google' && !key?.trim()) {
    throw new Error('Google search requires VITE_GOOGLE_MAPS_API_KEY')
  }
  return {
    define: {
      'import.meta.env.VITE_GOOGLE_MAPS_API_KEY': JSON.stringify(
        provider === 'google' ? key?.trim() || '' : '',
      ),
    },
  }
})
