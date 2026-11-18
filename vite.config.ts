import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import legacy from '@vitejs/plugin-legacy';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const projectRoot = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig(() => {
  return {
    plugins: [
      react(),

      tailwindcss(),

      legacy({
        targets: ['chrome >= 58', 'safari >= 11', 'firefox >= 60', 'edge >= 79'],
        polyfills: true,
        renderLegacyChunks: true,
      }),

      VitePWA({
        registerType: 'autoUpdate',

        includeAssets: [
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
        ],

        manifest: {
          id: '/',
          name: 'GloryGraphic TV',
          short_name: 'GloryTV',
          description:
            'Chaînes TV du monde par pays et langue, chaînes sportives mondiales et matchs en direct.',
          theme_color: '#0A0E14',
          background_color: '#0A0E14',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          lang: 'fr',

          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },

        workbox: {
          cleanupOutdatedCaches: true,
          skipWaiting: true,
          clientsClaim: true,

          globPatterns: [
            '**/*.{js,css,html,ico,png,svg,woff,woff2}',
          ],

          globIgnores: ['**/assets/aistudio/**'],

          navigateFallbackDenylist: [/^\/api\//],

          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,

          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },

        devOptions: {
          enabled: false,
        },
      }),
    ],

    resolve: {
      alias: {
        '@': path.resolve(projectRoot, '.'),
      },
    },

    build: {
      target: ['es2015', 'chrome58', 'safari11'],
      cssTarget: ['chrome61', 'safari11'],
    },

    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
