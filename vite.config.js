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
  'physical-topology.default-roads.json',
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
      // Cache immutable vendored libraries (three.webgpu.js, three.core.js, turf.min.js) in browser memory during dev reloads
      server.middlewares.use((req, res, next) => {
        const pathname = req.url?.split('?', 1)[0] || '';
        if (pathname.startsWith('/vendor/') || pathname.startsWith('/assets/')) {
          res.setHeader('Cache-Control', 'public, max-age=3600');
        }
        next();
      });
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

function saveRoadTopology() {
  async function readJsonBody(req) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }
  function applyRoadPayload(topology, payload) {
    const cd = topology?.expansion?.clientDistricts;
    if (!cd) return false;
    if (Array.isArray(payload?.accessRoads) && Array.isArray(cd.accessRoads)) {
      const byId = new Map(payload.accessRoads.map(r => [r?.id, r]));
      for (const road of cd.accessRoads) {
        const incoming = byId.get(road.id);
        if (!incoming || !Array.isArray(incoming.points) || incoming.points.length < 2) continue;
        const pts = incoming.points.map(p => Array.isArray(p) && p.length >= 2 ? p.slice(0, 3).map(Number) : null);
        if (pts.some(p => !p || p.some(v => !Number.isFinite(v)))) continue;
        road.points = pts;
        if (Array.isArray(incoming.bridges)) road.bridges = incoming.bridges;
        if (Number.isFinite(Number(incoming.width))) road.width = Number(incoming.width);
      }
    }
    if (Array.isArray(payload?.districtRoads) && Array.isArray(cd.slots)) {
      const byId = new Map(payload.districtRoads.map(d => [d?.id, d]));
      for (const slot of cd.slots) {
        const incoming = byId.get(slot.id);
        if (!incoming || !Array.isArray(incoming.points) || incoming.points.length < 2) continue;
        const pts = incoming.points.map(p => Array.isArray(p) && p.length >= 2 ? [Number(p[0]), Number(p[1])] : null);
        if (pts.some(p => !p || !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) continue;
        slot.road = slot.road || {};
        slot.road.points = pts;
        if (Array.isArray(incoming.gateXZ) && incoming.gateXZ.length >= 2 &&
            Number.isFinite(Number(incoming.gateXZ[0])) && Number.isFinite(Number(incoming.gateXZ[1]))) {
          slot.gateXZ = [Number(incoming.gateXZ[0]), Number(incoming.gateXZ[1])];
        }
      }
    }
    return true;
  }
  return {
    name: 'save-road-topology',
    configureServer(server) {
      server.middlewares.use('/api/save-roads', async (req, res) => {
        if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }).end(); return; }
        let payload;
        try { payload = await readJsonBody(req); } catch { res.writeHead(400).end(); return; }
        try {
          const topoPath = resolve(server.config.root, 'physical-topology.json');
          const topology = JSON.parse(await readFile(topoPath, 'utf8'));
          if (!applyRoadPayload(topology, payload)) { res.writeHead(400).end(); return; }
          await writeFile(topoPath, JSON.stringify(topology, null, 2) + '\n');
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true }));
        } catch (error) {
          server.config.logger.error(`Could not save road topology: ${error.message}`);
          res.writeHead(500, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: error.message }));
        }
      });
      server.middlewares.use('/api/reset-roads-default', async (req, res) => {
        if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }).end(); return; }
        try {
          const topoPath = resolve(server.config.root, 'physical-topology.json');
          const defaultPath = resolve(server.config.root, 'physical-topology.default-roads.json');
          const [topology, defaults] = await Promise.all([
            readFile(topoPath, 'utf8').then(JSON.parse),
            readFile(defaultPath, 'utf8').then(JSON.parse)
          ]);
          applyRoadPayload(topology, defaults);
          await writeFile(topoPath, JSON.stringify(topology, null, 2) + '\n');
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true }));
        } catch (error) {
          server.config.logger.error(`Could not reset road topology to default: ${error.message}`);
          res.writeHead(500, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: error.message }));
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
    alias: [
      { find: 'three/webgpu', replacement: fileURLToPath(new URL('./vendor/three.webgpu.js', import.meta.url)) },
      { find: 'three/tsl', replacement: fileURLToPath(new URL('./vendor/three.tsl.js', import.meta.url)) },
      { find: /^three$/, replacement: fileURLToPath(new URL('./vendor/three.webgpu.js', import.meta.url)) },
      { find: '@dgreenheck/ez-tree', replacement: fileURLToPath(new URL('./vendor/ez-tree.es.js', import.meta.url)) }
    ]
  },
  plugins: [copyRuntimeAssets(), saveBuildingConfig(), saveRoadTopology(), serveCampusSnapshot()]
});
