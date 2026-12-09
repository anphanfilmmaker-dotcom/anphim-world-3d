import { defineConfig } from 'vite';
import { cpSync, existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const runtimeAssets = [
  'assets',
  'models',
  'vendor',
  'buildings_config',
  'campus-palette.json',
  'physical-topology.json',
  'operational-graph.json',
  'system-graph.json',
  'live_campus_data.json',
  'catalog-146.json',
  'catalog-extra.json',
  'assets-manifest.json',
  'masterplan.json',
  'TERRAIN_INTEGRATION.md',
  'GROUND_PLANE_CHANGES.md'
];

function copyRuntimeAssets() {
  let outDir;
  return {
    name: 'copy-runtime-assets',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      for (const p of runtimeAssets) {
        const srcPath = resolve(root, p);
        if (existsSync(srcPath)) {
          cpSync(srcPath, resolve(outDir, p), {
            recursive: true,
            filter: s => !s.endsWith('models\\packs') && !s.endsWith('models/packs')
          });
        }
      }
    }
  };
}

function serveCampusSnapshot() {
  return {
    name: 'serve-campus-snapshot',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.url?.split('?', 1)[0] !== '/api/db') return next();
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.writeHead(405, { Allow: 'GET, HEAD' }).end();
          return;
        }

        const headers = {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
          'X-Anphim-Dev-Snapshot': '1'
        };
        try {
          const snapshot = await readFile(resolve(server.config.root, 'live_campus_data.json'));
          res.writeHead(200, headers).end(req.method === 'HEAD' ? undefined : snapshot);
        } catch (error) {
          server.config.logger.error(`Could not read campus snapshot: ${error.message}`);
          res.writeHead(500, headers).end(JSON.stringify({ error: 'Could not read campus snapshot' }));
        }
      });
    }
  };
}

function saveBuildingConfig() {
  const buildingTypes = new Set(['hq', 'telegram', 'bank', 'vault', 'hermes', 'database', 'oracle']);
  return {
    name: 'save-building-config',
    configureServer(server) {
      server.middlewares.use('/api/save-building-config', async (req, res) => {
        if (req.method !== 'POST') {
          res.writeHead(405, { Allow: 'POST' }).end();
          return;
        }
        if (req.headers['content-type'] !== 'application/json') {
          res.writeHead(415).end();
          return;
        }

        let payload;
        try {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          res.writeHead(400).end();
          return;
        }
        const { buildingType, data } = payload ?? {};
        if (!buildingTypes.has(buildingType) || data?.buildingType !== buildingType || data.version !== 3) {
          res.writeHead(400).end();
          return;
        }

        try {
          await writeFile(resolve(server.config.root, 'buildings_config', `${buildingType}.json`), JSON.stringify(data, null, 2) + '\n');
          res.writeHead(204).end();
        } catch (error) {
          server.config.logger.error(`Could not save Building Studio config: ${error.message}`);
          res.writeHead(500).end();
        }
      });
    }
  };
}

export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    assetsDir: '_vite',
    rollupOptions: {
      input: [
        'index.html',
        'building-studio.html',
        'model-gallery.html',
        'animation-studio.html',
        'review.html'
      ].map(page => resolve(root, page))
    }
  },
  resolve: {
    alias: {
      three: fileURLToPath(new URL('./vendor/three.module.js', import.meta.url))
    }
  },
  plugins: [copyRuntimeAssets(), saveBuildingConfig(), serveCampusSnapshot()]
});
