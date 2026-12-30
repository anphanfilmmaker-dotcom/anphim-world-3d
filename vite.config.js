import { defineConfig } from 'vite';
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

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
  'manifest.json',
  'masterplan.json',
  'TERRAIN_INTEGRATION.md',
  'GROUND_PLANE_CHANGES.md'
];

function copyRuntimeAssets() {
  let outDir;
  const shouldCopyAsset = (src) => {
    const norm = src.replace(/\\/g, '/');
    if (norm.endsWith('/models/packs')) return false;
    if (norm.endsWith('/models/kit/tree_1_a.glb')) return false;
    if (norm.endsWith('/assets/hiker_hunyuan2mv.glb')) return false;
    if (norm.endsWith('/buildings_config/oracle_broken_backup.json')) return false;
    // Skip legacy .jpg files in assets/ whenever a compressed .webp sibling already exists
    if (norm.includes('/assets/') && norm.endsWith('.jpg') && existsSync(src.slice(0, -4) + '.webp')) {
      return false;
    }
    // Vite already bundles vendor JS modules into dist/_vite/vendor-*.js;
    // keep only runtime non-bundled scripts & WASM decoders (turf.min.js + vendor/draco/*) in dist/vendor/
    if (norm.includes('/vendor/')) {
      if (norm.endsWith('/vendor')) return true;
      if (norm.endsWith('/vendor/turf.min.js')) return true;
      if (norm.endsWith('/vendor/draco') || norm.includes('/vendor/draco/')) return true;
      return false;
    }
    return true;
  };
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
            filter: shouldCopyAsset
          });
        }
      }
      // Pack all buildings_config/*.json into ONE single buildings_config_bundle.json so production/mobile
      // loads 1 cached HTTP request instead of ~40 uncached requests (-1.5s to -4s on GitHub Pages / 4G!)
      try {
        const cfgDir = resolve(root, 'buildings_config');
        if (existsSync(cfgDir)) {
          const bundle = {};
          for (const fname of readdirSync(cfgDir)) {
            if (!fname.endsWith('.json') || /backup/i.test(fname)) continue;
            try {
              bundle[fname.slice(0, -5)] = JSON.parse(readFileSync(resolve(cfgDir, fname), 'utf8'));
            } catch {}
          }
          writeFileSync(resolve(outDir, 'buildings_config_bundle.json'), JSON.stringify(bundle));
        }
      } catch {}
    }
  };
}

function serveCampusSnapshot() {
  const vendorDir = resolve(root, 'vendor');
  const vendorMemCache = new Map();
  const rewriteVendorSpecifiers = (src) => src.replace(
    /(\b(?:from|import)\s*['"])(three\/webgpu|three\/tsl|three|@dgreenheck\/ez-tree|@supabase\/supabase-js)(['"])/g,
    (_, pre, spec, post) => {
      if (spec === 'three' || spec === 'three/webgpu') return `${pre}/vendor/three.webgpu.js${post}`;
      if (spec === 'three/tsl') return `${pre}/vendor/three.tsl.js${post}`;
      if (spec === '@dgreenheck/ez-tree') return `${pre}/vendor/ez-tree.es.js${post}`;
      if (spec === '@supabase/supabase-js') return `${pre}/vendor/supabase-js.module.js${post}`;
      return `${pre}${spec}${post}`;
    }
  );

  return {
    name: 'serve-campus-snapshot',
    configureServer(server) {
      // Fast-path RAM-cached gzip middleware for immutable /vendor/**/*.js:
      // Bypasses Vite dev AST + 20MB inline base64 sourcemap bloat on three.webgpu.js (12MB->520KB, 4s->3ms!).
      server.middlewares.use(async (req, res, next) => {
        const pathname = req.url?.split('?', 1)[0] || '';
        if (pathname.startsWith('/vendor/') && pathname.endsWith('.js')) {
          const abs = normalize(resolve(root, pathname.slice(1)));
          if (abs.startsWith(vendorDir) && existsSync(abs)) {
            try {
              let entry = vendorMemCache.get(abs);
              if (!entry) {
                const rawText = await readFile(abs, 'utf8');
                // Only rewrite ESM bare specifiers on files that aren't huge pre-built UMD/minified scripts
                const outText = (pathname.endsWith('three.core.js') || pathname.endsWith('three.nodes.js') || pathname.endsWith('turf.min.js') || pathname.endsWith('draco_decoder.js') || pathname.endsWith('supabase-js.module.js'))
                  ? rawText
                  : rewriteVendorSpecifiers(rawText);
                const rawBuf = Buffer.from(outText, 'utf8');
                entry = { raw: rawBuf, gz: gzipSync(rawBuf, { level: 6 }) };
                vendorMemCache.set(abs, entry);
              }
              const acceptsGzip = /\bgzip\b/i.test(req.headers['accept-encoding'] || '');
              res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
              res.setHeader('Cache-Control', 'public, max-age=86400');
              if (acceptsGzip) {
                res.setHeader('Content-Encoding', 'gzip');
                res.setHeader('Content-Length', entry.gz.length);
                res.end(req.method === 'HEAD' ? undefined : entry.gz);
              } else {
                res.setHeader('Content-Length', entry.raw.length);
                res.end(req.method === 'HEAD' ? undefined : entry.raw);
              }
              return;
            } catch {
              // Fall through to Vite default handler on error
            }
          }
        }
        if (pathname.startsWith('/vendor/') || pathname.startsWith('/assets/') || pathname.startsWith('/models/')) {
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
  const buildingTypes = new Set([
    'hq', 'telegram', 'bank', 'vault', 'hermes', 'database', 'oracle', 'documents', 'drive', 'google', 'ai', 'trees',
    'd_cottage_stone', 'd_cottage_barn', 'd_cottage_villa',
    'd_snow_chalet', 'd_snow_villa',
    'd_film_stage', 'd_film_loft',
    'd_beach_villa', 'd_beach_bungalow',
    'd_canyon_adobe', 'd_canyon_studio',
    'a_lamp_boulevard', 'a_lamp_park', 'a_lamp_bollard', 'a_lantern_stone', 'a_traffic_light',
    'a_bench_park', 'a_planter_court', 'a_planter_walk', 'a_gate_pillar', 'a_sign_reserve',
    'a_windmill', 'a_koi_pond', 'a_hq_fountain', 'a_hillside_villa', 'a_hillside_snow',
    'a_lagoon_club', 'a_beach_resort', 'a_flower_hill', 'a_alpine_lodge', 'a_rock_arch', 'a_lookout',
    'a_car_sedan', 'a_car_sedan_sports', 'a_car_suv', 'a_car_suv_luxury',
    'a_car_hatchback_sports', 'a_car_taxi', 'a_car_delivery', 'a_car_van'
  ]);
  return {
    name: 'save-building-config',
    configureServer(server) {
      server.middlewares.use('/api/save-building-config', async (req, res) => {
        if (req.method !== 'POST') {
          res.writeHead(405, { Allow: 'POST' }).end();
          return;
        }
        if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) {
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
        const validVersion = buildingType === 'trees' ? data?.version === 1 : data?.version === 3;
        const isAllowedType = buildingTypes.has(buildingType) || /^a_(?:car|bike|moto|veh)_[a-z0-9_]+$/.test(String(buildingType || ''));
        if (!isAllowedType || data?.buildingType !== buildingType || !validVersion) {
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
  const MAX_BODY_BYTES = 4 * 1024 * 1024;
  async function readJsonBody(req) {
    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) throw new Error('Payload too large');
      chunks.push(chunk);
    }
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
      server.middlewares.use('/api/save-masterplan', async (req, res) => {
        if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }).end(); return; }
        let payload;
        try { payload = await readJsonBody(req); } catch { res.writeHead(400).end(); return; }
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          res.writeHead(400).end();
          return;
        }
        try {
          const mpPath = resolve(server.config.root, 'masterplan.json');
          try {
            const existing = JSON.parse(await readFile(mpPath, 'utf8'));
            const existingRev = Number(existing?.terrainResetRevision || 0);
            const incomingRev = Number(payload?.terrainResetRevision || 0);
            if (existingRev > 0 && incomingRev < existingRev) {
              res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: false, staleRevision: true, existingRev }));
              return;
            }
          } catch {}
          await writeFile(mpPath, JSON.stringify(payload, null, 2) + '\n');
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true }));
        } catch (error) {
          server.config.logger.error(`Could not save masterplan: ${error.message}`);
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
        'tree-studio.html',
        'amenity-studio.html',
        'animation-studio.html',
        'review.html'
      ].map(page => resolve(root, page)),
      output: {
        manualChunks(id) {
          const norm = id.replace(/\\/g, '/');
          if (norm.includes('/vendor/three.webgpu.js') || norm.includes('/vendor/three.core.js') || norm.includes('/vendor/three.nodes.js') || norm.includes('/vendor/three.tsl.js')) {
            return 'vendor-three';
          }
          if (norm.includes('/vendor/ez-tree.es.js') || norm.includes('@dgreenheck/ez-tree')) {
            return 'vendor-ez-tree';
          }
          if (norm.includes('/vendor/supabase-js') || norm.includes('@supabase/supabase-js')) {
            return 'vendor-supabase';
          }
          if (norm.includes('/vendor/')) {
            return 'vendor-addons';
          }
        }
      }
    }
  },
  resolve: {
    alias: [
      { find: 'three/webgpu', replacement: fileURLToPath(new URL('./vendor/three.webgpu.js', import.meta.url)) },
      { find: 'three/tsl', replacement: fileURLToPath(new URL('./vendor/three.tsl.js', import.meta.url)) },
      { find: /^three$/, replacement: fileURLToPath(new URL('./vendor/three.webgpu.js', import.meta.url)) },
      { find: '@dgreenheck/ez-tree', replacement: fileURLToPath(new URL('./vendor/ez-tree.es.js', import.meta.url)) },
      { find: '@supabase/supabase-js', replacement: fileURLToPath(new URL('./vendor/supabase-js.module.js', import.meta.url)) }
    ]
  },
  plugins: [copyRuntimeAssets(), saveBuildingConfig(), saveRoadTopology(), serveCampusSnapshot()]
});
