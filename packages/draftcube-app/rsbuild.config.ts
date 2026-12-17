import path from 'node:path';
import { defineConfig } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';

export default defineConfig({
  plugins: [pluginReact()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src')
    }
  },
  html: {
    template: './public/index.html'
  },
  output: {
    distPath: {
      root: 'build'
    },
    polyfill: 'usage',
    assetPrefix: process.env.PUBLIC_URL || '/'
  }
});
