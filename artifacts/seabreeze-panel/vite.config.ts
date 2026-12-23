import path from 'path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

import runtimeErrorOverlay from '@replit/vite-plugin-runtime-error-modal';

import { compressAssets } from './sw/compress';
import { languagePreload } from './sw/language-preload';
import { serviceWorker } from './sw/plugin';

const rawPort = process.env.PORT;

if (!rawPort) {
  throw new Error(
    'PORT environment variable is required but was not provided.',
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const basePath = process.env.BASE_PATH;

if (!basePath) {
  throw new Error(
    'BASE_PATH environment variable is required but was not provided.',
  );
}

// The local trial keeps a separate output directory and does not install a new service worker.
const localBuilt = process.env.VITE_SEABREEZE_LOCAL_BUILT === '1';
// Start the existing session GET in parallel with the core UI in both
// release builds. The request is claimed once or discarded by early-session.
const earlySession = localBuilt || process.env.VITE_SEABREEZE_EARLY_SESSION === '1' ||
  (process.env.NODE_ENV === 'production' && process.env.VITE_SEABREEZE_EARLY_SESSION !== '0');
const outDir = path.resolve(import.meta.dirname, localBuilt ? 'dist/local-built' : 'dist/public');

export default defineConfig({
  base: basePath,
  define: { 'import.meta.env.VITE_SEABREEZE_EARLY_SESSION': JSON.stringify(earlySession ? '1' : '0') },
  plugins: [
    react(),
    tailwindcss(),
    languagePreload(),
    compressAssets(outDir),
    ...(localBuilt ? [] : [runtimeErrorOverlay()]),
    // Existing production builds keep their service worker; the local trial does not install one.
    ...(localBuilt ? [] : [serviceWorker({
      outDir,
      template: path.resolve(import.meta.dirname, 'sw/sw.template.js'),
      artifactDir: path.resolve(import.meta.dirname),
    })]),
    ...(process.env.NODE_ENV !== 'production' &&
    process.env.REPL_ID !== undefined
      ? [
          await import('@replit/vite-plugin-cartographer').then((m) =>
            m.cartographer({
              root: path.resolve(import.meta.dirname, '..'),
            }),
          ),
          await import('@replit/vite-plugin-dev-banner').then((m) =>
            m.devBanner(),
          ),
        ]
      : []),
  ],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      '@assets': path.resolve(
        import.meta.dirname,
        '..',
        '..',
        'attached_assets',
      ),
    },
    dedupe: ['react', 'react-dom', '@tanstack/react-query'],
  },
  root: path.resolve(import.meta.dirname),
  // Pre-bundle every runtime dependency up front so the dev server never
  // discovers one mid-session (that triggers a re-optimize + full reload,
  // which users experience as the page freezing for a few seconds).
  optimizeDeps: {
    // Serve the scanned dependencies while Vite finishes crawling page imports.
    holdUntilCrawlEnd: false,
    include: [
      'react',
      'react-dom',
      'react-dom/client',
      'react/jsx-runtime',
      'wouter',
      '@tanstack/react-query',
      'lucide-react',
      'date-fns',
      'react-day-picker',
      'date-fns/locale/az',
      'date-fns/locale/ru',
      'zod',
      'react-hook-form',
      '@hookform/resolvers/zod',
      'class-variance-authority',
      'clsx',
      'tailwind-merge',
      '@radix-ui/react-slot',
      '@radix-ui/react-dialog',
      '@radix-ui/react-dropdown-menu',
      '@radix-ui/react-label',
      '@radix-ui/react-popover',
      '@radix-ui/react-progress',
      '@radix-ui/react-switch',
      '@radix-ui/react-toast',
      '@radix-ui/react-tooltip',
    ],
  },
  build: {
    outDir,
    emptyOutDir: true,
    // The compression plugin already writes both encodings. Avoid another
    // gzip pass just to print per-file sizes in the local launcher.
    reportCompressedSize: !localBuilt,
    rollupOptions: {
      output: {
        manualChunks: {
          ...(earlySession ? {
            'early-session': [path.resolve(import.meta.dirname, 'src/lib/early-session.ts')],
          } : {}),
          react: ['react', 'react-dom', 'react-dom/client', 'wouter', '@tanstack/react-query'],
          // Stable dictionaries can be cached independently of screen changes.
          'lang-az': [path.resolve(import.meta.dirname, 'src/i18n/az.ts')],
          'lang-ru': [path.resolve(import.meta.dirname, 'src/i18n/ru/index.ts')],
          icons: ['lucide-react'],
          // Only the record editor needs the schema validator. Keep it off the login path.
          forms: ['react-hook-form'],
        },
      },
    },
  },
  server: {
    port,
    strictPort: true,
    host: '0.0.0.0',
    allowedHosts: true,
    // Local run only (outside Replit): forward /api to the API server. On Replit the platform router does this, so the variable is unset.
    proxy: process.env.API_PROXY_TARGET
      ? { [`${basePath.replace(/\/$/, '')}/api`]: { target: process.env.API_PROXY_TARGET, changeOrigin: false } }
      : undefined,
    fs: {
      strict: true,
    },
    // Prepare common entry points in all departments. Rarely used forms and
    // admin pages can be transformed on intent when the link is focused.
    warmup: {
      clientFiles: [
        './src/main.tsx', './src/App.tsx', './src/pages/{login,departments,home,records,record-new}.tsx',
        './src/{anbar,dasinma,neqliyyat}/app.tsx',
        './src/dasinma/pages/{dashboard,receipts,shifts}.tsx',
        './src/neqliyyat/pages/{dashboard,machines,orders}.tsx',
        './src/anbar/pages/{cargo,requests}.tsx',
      ],
    },
  },
  preview: {
    port,
    host: '0.0.0.0',
    allowedHosts: true,
  },
});
