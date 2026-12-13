import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';
import { downloadPagePlugin } from './scripts/download-page-plugin.mjs';

export default defineConfig(({ mode }) => {
  const isNativeBuild = mode === 'app' || process.env.VITE_APP_NATIVE === '1';
  return {
    plugins: isNativeBuild ? [vue()] : [vue(), downloadPagePlugin()],
    define: isNativeBuild
      ? {
          'import.meta.env.VITE_APP_NATIVE': JSON.stringify('1'),
        }
      : {},
    server: {
      // Matches PUBLIC_BASE_URL in .env.example, so dispatch and confirmation links open here.
      port: 5180,
      strictPort: true,
      proxy: { '/api': 'http://127.0.0.1:3020' },
    },
    build: {
      // Isolated output directory for Capacitor (`app/capacitor.config.ts` -> `../web/dist-app`),
      // leaving `web/dist` untouched for production web Docker builds.
      outDir: isNativeBuild ? 'dist-app' : 'dist',
      // WeChat's in-app browser is Chromium/WebKit based; keep the output conservative.
      target: ['es2019', 'safari13'],
    },
  };
});
