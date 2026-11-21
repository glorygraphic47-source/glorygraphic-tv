import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import legacy from '@vitejs/plugin-legacy';
import { transform as lightningTransform } from 'lightningcss';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss, { type Root } from 'postcss';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const projectRoot = fileURLToPath(new URL('.', import.meta.url));

function stripPseudoWrapper(selector: string, fnName: ':where' | ':is'): string {
  let out = selector;
  let guard = 0;
  while (out.includes(`${fnName}(`) && guard++ < 40) {
    const idx = out.indexOf(`${fnName}(`);
    const start = idx + fnName.length + 1;
    let depth = 1;
    let i = start;
    while (i < out.length && depth > 0) {
      if (out[i] === '(') depth += 1;
      else if (out[i] === ')') depth -= 1;
      i += 1;
    }
    if (depth !== 0) break;
    const inner = out.slice(start, i - 1);
    out = out.slice(0, idx) + inner + out.slice(i);
  }
  return out;
}

function parseHexToRgb(hex: string): [number, number, number, number] | null {
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(clean)) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
      1,
    ];
  }
  if (/^[0-9a-f]{6}$/i.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
      1,
    ];
  }
  if (/^[0-9a-f]{8}$/i.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
      parseInt(clean.slice(6, 8), 16) / 255,
    ];
  }
  return null;
}

function parseRgbToTuple(raw: string): [number, number, number, number] | null {
  const m = raw.trim().match(/^rgba?\(\s*([0-9.]+)[,\s]+([0-9.]+)[,\s]+([0-9.]+)(?:\s*[,/]\s*([0-9.%]+))?\s*\)$/i);
  if (!m) return null;
  let alpha = 1;
  if (m[4]) {
    alpha = m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
  }
  return [Number(m[1]), Number(m[2]), Number(m[3]), Number.isFinite(alpha) ? alpha : 1];
}

function resolveColorVarsInMix(value: string, varMap: Map<string, string>): string {
  if (!value.includes('color-mix(')) return value;

  return value.replace(
    /color-mix\(\s*in\s+(?:oklab|oklch|lab|srgb|hsl)\s*,\s*([^,)]+?)\s+([0-9.]+)%\s*,\s*transparent\s*\)/gi,
    (full, colorToken: string, pctStr: string) => {
      let resolvedColor = colorToken.trim();
      const varMatch = resolvedColor.match(/^var\(\s*(--[a-z0-9-]+)\s*\)$/i);
      if (varMatch) {
        const mapped = varMap.get(varMatch[1]);
        if (mapped) resolvedColor = mapped;
      }

      const pct = Math.max(0, Math.min(100, parseFloat(pctStr))) / 100;
      const hexTuple = resolvedColor.startsWith('#') ? parseHexToRgb(resolvedColor) : null;
      const rgbTuple = hexTuple ?? parseRgbToTuple(resolvedColor);
      if (rgbTuple) {
        const [r, g, b, baseA] = rgbTuple;
        const finalA = Math.round(baseA * pct * 1000) / 1000;
        return `rgba(${r}, ${g}, ${b}, ${finalA})`;
      }

      if (resolvedColor.toLowerCase() === 'currentcolor') {
        return 'currentColor';
      }

      return full;
    }
  );
}

function transformCssForSmartTv(css: string, filename: string, minify: boolean): string {
  const root: Root = postcss.parse(css);

  // Collect custom color tokens declared in :root / :host (e.g. --color-white: #fff)
  const colorVarMap = new Map<string, string>();
  root.walkDecls((decl) => {
    if (decl.prop.startsWith('--color-') && !decl.value.includes('var(')) {
      colorVarMap.set(decl.prop, decl.value.trim());
    }
  });

  // 1. Remove @property rules and unwrap @layer & redundant modern @supports blocks
  root.walkAtRules((atRule) => {
    if (atRule.name === 'property') {
      atRule.remove();
      return;
    }

    if (atRule.name === 'layer') {
      if (!atRule.nodes || atRule.nodes.length === 0) {
        atRule.remove();
      } else {
        atRule.replaceWith(atRule.nodes);
      }
      return;
    }

    if (atRule.name === 'supports') {
      const p = atRule.params;
      // Tailwind's baseline --tw-* default initializer block: unwrap unconditionally
      if (p.includes('-webkit-hyphens:none') || p.includes('margin-trim:block')) {
        if (atRule.nodes && atRule.nodes.length > 0) {
          atRule.replaceWith(atRule.nodes);
        } else {
          atRule.remove();
        }
        return;
      }
      // Redundant progressive enhancements on top of fallbacks already emitted above
      if (p.includes('color-mix') || p.includes('display-p3') || p.includes('color:lab(')) {
        atRule.remove();
        return;
      }
    }
  });

  // Re-check any nested @layer inside remaining at-rules
  root.walkAtRules('layer', (atRule) => {
    if (!atRule.nodes || atRule.nodes.length === 0) {
      atRule.remove();
    } else {
      atRule.replaceWith(atRule.nodes);
    }
  });

  // 2. Clean modern selectors (:where / :is) & declarations (calc(infinity * 1px), color-mix)
  root.walkRules((rule) => {
    if (rule.selector.includes(':where(') || rule.selector.includes(':is(')) {
      let nextSel = stripPseudoWrapper(rule.selector, ':where');
      nextSel = stripPseudoWrapper(nextSel, ':is');
      rule.selector = nextSel;
    }
  });

  root.walkDecls((decl) => {
    let val = decl.value;
    if (val.includes('infinity')) {
      val = val.replace(/calc\(\s*infinity\s*\*\s*1px\s*\)/gi, '9999px');
    }
    if (val.includes('color-mix(')) {
      val = resolveColorVarsInMix(val, colorVarMap);
      // Drop fallback-impossible dynamic color-mix declarations so older engines don't drop adjacent rules
      if (val.includes('color-mix(')) {
        decl.remove();
        return;
      }
    }
    decl.value = val;
  });

  const postCssOutput = root.toString();

  // 3. Downlevel colors (#rrggbbaa -> rgba, space rgb -> rgba), inset, logical properties, and vendor prefixes
  try {
    const result = lightningTransform({
      filename,
      code: Buffer.from(postCssOutput),
      minify,
      targets: {
        chrome: 58 << 16,
        opera: 45 << 16,
        safari: 11 << 16,
      },
      errorRecovery: true,
    });
    return Buffer.from(result.code).toString('utf-8');
  } catch {
    return postCssOutput;
  }
}

function smartTvCssCompatPlugin(): Plugin {
  let isBuild = false;

  return {
    name: 'smart-tv-css-compat',
    configResolved(config) {
      isBuild = config.command === 'build';
    },
    transform(code, id) {
      if (isBuild) return null;
      const cleanId = id.split('?')[0];
      if (!cleanId.endsWith('.css')) return null;
      if (code.includes('__vite__css') || code.includes('__vite__updateStyle')) return null;
      if (
        !code.includes('@layer') &&
        !code.includes('color-mix(') &&
        !code.includes(':where(') &&
        !code.includes('@property')
      ) {
        return null;
      }
      return {
        code: transformCssForSmartTv(code, cleanId, false),
        map: null,
      };
    },
    generateBundle(_options, bundle) {
      for (const [fileName, chunk] of Object.entries(bundle)) {
        if (fileName.endsWith('.css') && chunk.type === 'asset' && typeof chunk.source === 'string') {
          chunk.source = transformCssForSmartTv(chunk.source, fileName, true);
        }
      }
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),

      tailwindcss(),

      smartTvCssCompatPlugin(),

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
      cssTarget: ['chrome58', 'safari11'],
    },

    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
