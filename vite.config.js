import { createHash } from 'node:crypto';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Include only the entry's own assets, plus the worker MapLibre loads at runtime.
// A changed shell must also change the SW script so installed PWAs update.
function pwaBuildAssets() {
  return {
    name: 'bundang-pwa-build-assets',
    apply: 'build',
    async writeBundle({ dir }, bundle) {
      for (const [entry, prefix, icon] of [['index', '', 'app'], ['admin', 'admin-', 'admin']]) {
        const worker = `${prefix}sw.js`;
        await copyFile(resolve(dir, `${prefix}manifest.json`), resolve(dir, `${prefix}manifest.webmanifest`));
        const html = await readFile(resolve(dir, `${entry}.html`), 'utf8');
        const assets = new Set(Array.from(html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g), m => m[1]));
        // Traverse this entry's own lazy imports, including their styles for offline use.
        const seen = new Set();
        function include(name) {
          const chunk = bundle[name];
          if (!chunk || seen.has(name)) return;
          seen.add(name);
          assets.add('/' + name);
          if (chunk.type !== 'chunk') return;
          for (const file of chunk.viteMetadata?.importedCss ?? []) assets.add('/' + file);
          for (const next of [...chunk.imports, ...chunk.dynamicImports]) include(next);
        }
        for (const path of assets) include(path.slice(1));
        if (entry === 'index') {
          for (const path of Object.keys(bundle)) {
            if (path.endsWith('.mjs')) assets.add(`/${path}`);
          }
        }
        const paths = JSON.stringify([...assets].sort());
        const hash = createHash('sha256').update(html).update(paths);
        for (const path of [`${prefix}manifest.webmanifest`, `icons/${icon}-icon.svg`,
          `icons/${icon}-icon-192.png`, `icons/${icon}-icon-512.png`]) {
          hash.update(await readFile(resolve(dir, path)));
        }
        const script = await readFile(resolve(__dirname, 'public', worker), 'utf8');
        const revision = hash.update(script).digest('hex').slice(0, 16);
        await writeFile(resolve(dir, worker),
          `const BUILD_ASSETS = ${paths};\nconst BUILD_REVISION = '${revision}';\n${script}`);
      }
    },
  };
}

function adminMpaRewritePlugin() {
  const rewriteAdmin = (req, _res, next) => {
    const rawUrl = req.url || '';
    const pathname = rawUrl.split('?')[0];
    if (pathname === '/admin' || pathname.startsWith('/admin/')) {
      const query = rawUrl.includes('?') ? rawUrl.slice(rawUrl.indexOf('?')) : '';
      req.url = `/admin.html${query}`;
    }
    next();
  };
  return {
    name: 'bundang-admin-mpa-rewrite',
    async configureServer(server) {
      if (server.config.mode === 'chat-local') {
        const { installLocalChat } = await import('./server/localChat.js');
        installLocalChat(server);
      }
      server.middlewares.use(rewriteAdmin);
    },
    configurePreviewServer(server) {
      server.middlewares.use(rewriteAdmin);
    },
  };
}

export default defineConfig({
  // Only the public API origin is configurable in client builds.
  envPrefix: 'VITE_API_BASE_URL',
  plugins: [react(), tailwindcss(), adminMpaRewritePlugin(), pwaBuildAssets()],
  build: {
    rolldownOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        admin: resolve(__dirname, 'admin.html'),
      },
    },
  },
});
