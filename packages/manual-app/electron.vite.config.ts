import { defineConfig } from 'electron-vite';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import UnoCSS from 'unocss/vite';
import unoConfig from '../../uno.config.ts';

// Run from the repo root, like Woody's own configuration. The program has a version of its own.
const { version } = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf-8')) as { version: string };
const OUT = resolve(__dirname, '../../out-manual');
const desktop = resolve(__dirname, '../desktop/src');
const renderer = resolve(__dirname, 'src/renderer');

const alias = {
  '@': desktop,
  '@common': resolve(desktop, 'common'),
  '@renderer': resolve(desktop, 'renderer'),
  '@process': resolve(desktop, 'process'),
  '@worker': resolve(desktop, 'process/worker'),
};

export default defineConfig(({ mode }) => {
  const isDevelopment = mode === 'development';
  const define = {
    'process.env.NODE_ENV': JSON.stringify(mode),
    'process.env.env': JSON.stringify(process.env.env),
    'process.env.SENTRY_DSN': JSON.stringify(''),
    'process.env.IS_DISCONTINUED_BUILD': JSON.stringify(false),
  };
  return {
    main: {
      // Everything the main process needs goes into one file: the package has no node_modules.
      resolve: {
        alias: { ...alias, '@xterm/headless': resolve(desktop, 'common/utils/shims/xterm-headless.ts') },
        extensions: ['.ts', '.tsx', '.js', '.json'],
      },
      build: {
        outDir: resolve(OUT, 'main'),
        externalizeDeps: false,
        sourcemap: isDevelopment,
        minify: !isDevelopment,
        reportCompressedSize: false,
        rollupOptions: { input: { index: resolve(__dirname, 'src/main/index.ts') } },
      },
      define,
    },
    preload: {
      resolve: { alias, extensions: ['.ts', '.tsx', '.js', '.json'] },
      build: {
        outDir: resolve(OUT, 'preload'),
        externalizeDeps: false,
        sourcemap: false,
        reportCompressedSize: false,
        rollupOptions: { input: { index: resolve(__dirname, 'src/preload.ts') } },
      },
    },
    renderer: {
      root: renderer,
      base: './',
      server: { port: 5273, hmr: { host: 'localhost' } },
      resolve: {
        alias,
        extensions: ['.ts', '.tsx', '.js', '.jsx', '.css'],
        dedupe: ['react', 'react-dom'],
      },
      plugins: [
        UnoCSS({
          ...unoConfig,
          content: {
            // The screens shared with Woody bring their own classes along.
            filesystem: [
              resolve(__dirname, 'src/renderer/**/*.tsx'),
              resolve(desktop, 'renderer/pages/team/Workbench/{DocStandards,DocsTab}/**/*.tsx'),
            ],
          },
        }),
      ],
      build: {
        outDir: resolve(OUT, 'renderer'),
        target: 'es2022',
        sourcemap: isDevelopment,
        minify: !isDevelopment,
        reportCompressedSize: false,
        chunkSizeWarningLimit: 4000,
        rollupOptions: { input: { index: resolve(renderer, 'index.html') } },
      },
      define: {
        ...define,
        'process.env.AIONUI_MULTI_INSTANCE': JSON.stringify(''),
        __APP_VERSION__: JSON.stringify(version),
        __IS_DISCONTINUED_BUILD__: JSON.stringify(false),
        global: 'globalThis',
      },
      optimizeDeps: { exclude: ['electron'] },
    },
  };
});
