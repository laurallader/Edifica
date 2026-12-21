import { defineConfig } from 'vite';
import { resolve } from 'node:path';
export default defineConfig({
  // Fora do Vite, o HTML abre o endereço local mesmo por file:// ou Live Server.
  // No desenvolvimento e no build, carregamos o módulo real no lugar do atalho.
  plugins: [{
    name: 'edifica-entry',
    transformIndexHtml: {
      order: 'pre',
      handler: html => html.replace('<script src="./scripts/abrir-local.js"></script>', '<script type="module" src="./app.js"></script>')
    }
  }],
  server: { port: 5173, strictPort: true },
  build: {
    rollupOptions: {
      input: Object.fromEntries(['index', 'materiais', 'diario', 'calculos', 'levantamentos', 'ia'].map(name => [name, resolve(import.meta.dirname, `${name}.html`)]))
    }
  }
});
