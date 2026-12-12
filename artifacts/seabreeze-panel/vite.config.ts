import path from 'path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

import runtimeErrorOverlay from '@replit/vite-plugin-runtime-error-modal';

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
const outDir = path.resolve(import.meta.dirname, localBuilt ? 'dist/local-built' : 'dist/public');

export default defineConfig({
  base: basePath,
  plugins: [
    react(),
    tailwindcss(),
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
    dedupe: ['react', 'react-dom'],
  },
  root: path.resolve(import.meta.dirname),
  // Pre-bundle every runtime dependency up front so the dev server never
  // discovers one mid-session (that triggers a re-optimize + full reload,
  // which users experience as the page freezing for a few seconds).
  optimizeDeps: {
    include: [
      'react',
      'react-dom',
      'react-dom/client',
      'react/jsx-runtime',
      'wouter',
      '@tanstack/react-query',
      'lucide-react',
      'date-fns',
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
      '@radix-ui/react-progress',
      '@radix-ui/react-switch',
      '@radix-ui/react-toast',
      '@radix-ui/react-tooltip',
    ],
  },
  build: {
    outDir,
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'wouter', '@tanstack/react-query'],
          icons: ['lucide-react'],
          forms: ['react-hook-form', '@hookform/resolvers/zod', 'zod'],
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
    // Transform the whole app graph as soon as the server starts instead of
    // on the first browser request, so the first page load is not waiting on
    // compilation.
    warmup: {
      clientFiles: ['./src/main.tsx', './src/pages/*.tsx', './src/components/sb/*.tsx'],
    },
  },
  preview: {
    port,
    host: '0.0.0.0',
    allowedHosts: true,
  },
});
