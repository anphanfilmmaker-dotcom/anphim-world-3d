import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build, createServer as createViteServer } from 'vite';

test('production build emits each tool page linked from the campus', async t => {
  const outDir = await mkdtemp(join(tmpdir(), 'anphim-build-'));
  t.after(() => rm(outDir, { recursive: true, force: true }));
  await build({ build: { outDir }, logLevel: 'error' });

  const readPage = name => readFile(join(outDir, name), 'utf8');
  const campus = await readPage('index.html');
  for (const [page, title] of [
    ['building-studio.html', /ARCHITECTURE STUDIO & BUILDING TUNER/],
    ['tree-studio.html', /XƯỞNG CÂY CỐI 3D/],
    ['amenity-studio.html', /XƯỞNG TIỆN ÍCH 3D/],
    ['animation-studio.html', /Animation Studio/],
    ['review.html', /Art Review/]
  ]) {
    const href = campus.match(new RegExp(`href="(?:\\./)?(${page.replace('.', '\\.')})"`));
    assert.ok(href, `Campus links to ${page}`);
    const html = await readPage(href[1]);
    assert.match(html.match(/<title>(.*?)<\/title>/)?.[1] ?? '', title);
  }
  for (const asset of ['catalog-extra.json', 'TERRAIN_INTEGRATION.md', 'GROUND_PLANE_CHANGES.md']) {
    await access(join(outDir, asset));
  }

  const studio = await readPage('building-studio.html');
  for (const [name, html] of [['Campus', campus], ['Building Studio', studio]]) {
    const icon = html.match(/<link rel="icon" type="image\/svg\+xml" href="([^"]+)"/)?.[1];
    assert.ok(icon, `${name} declares an SVG favicon`);
    const svg = icon.startsWith('data:image/svg+xml,')
      ? decodeURIComponent(icon.slice('data:image/svg+xml,'.length))
      : await readPage(icon);
    assert.match(svg, /^<svg\b/);
  }
  assert.match(studio, /id="btn-save-studio" disabled/);
  assert.match(studio, /KHÔNG THỂ LƯU TRÊN BẢN TĨNH/);
  const script = studio.match(/<script type="module"[^>]*src="([^"]+)"/)?.[1];
  assert.ok(script, 'Building Studio has a bundled module');
  assert.doesNotMatch(await readPage(script), /\/api\/save-building-config/);
});

test('Campus toolbar opens the camera presets and real view modes', async () => {
  const campus = await readFile(new URL('./index.html', import.meta.url), 'utf8');
  const toolbar = campus.match(/<nav id="clean-top-nav"[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? '';
  assert.match(toolbar, /<button[^>]+popovertarget="camera-tools"/);
  const controls = campus.match(/<section id="camera-tools"[^>]*\bpopover\b[^>]*>([\s\S]*?)<\/section>/)?.[1] ?? '';
  assert.match(controls, /id="camera-presets"/);
  assert.deepEqual([...controls.matchAll(/data-mode="([^"]+)"/g)].map(match => match[1]), ['world', 'operations', 'system']);
});

test('Campus dock Save tooltip explains browser auto-save', async () => {
  const campus = await readFile(new URL('./index.html', import.meta.url), 'utf8');
  assert.match(campus, /<button\b[^>]*\bid="dock-btn-save"[^>]*\btitle="Save Studio now \[Ctrl\+S\] \(Auto-saves in this browser\)"/);
});

test('Vite dev saves Building Studio configs to their building JSON files', async t => {
  const root = await mkdtemp(join(tmpdir(), 'anphim-studio-'));
  await mkdir(join(root, 'buildings_config'));
  const vite = await createViteServer({
    root,
    configFile: fileURLToPath(new URL('./vite.config.js', import.meta.url)),
    logLevel: 'error',
    server: { middlewareMode: true, hmr: false }
  });
  const http = createHttpServer(vite.middlewares);
  t.after(async () => {
    await new Promise(resolve => http.close(resolve));
    await vite.close();
    await rm(root, { recursive: true, force: true });
  });
  await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  const save = data => fetch(`http://127.0.0.1:${http.address().port}/api/save-building-config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ buildingType: data.buildingType, data })
  });

  const data = { buildingType: 'hq', version: 3, colors: { glassColor: '#38bdf8' } };
  assert.equal((await save(data)).status, 204);
  assert.deepEqual(JSON.parse(await readFile(join(root, 'buildings_config', 'hq.json'), 'utf8')), data);
  assert.equal((await save({ ...data, buildingType: '../hq' })).status, 400);
});

test('Vite dev serves the sample campus snapshot as JSON at /api/db', async t => {
  const vite = await createViteServer({
    logLevel: 'error',
    server: { middlewareMode: true, hmr: false }
  });
  const http = createHttpServer(vite.middlewares);
  t.after(async () => {
    await new Promise(resolve => http.close(resolve));
    await vite.close();
  });
  await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${http.address().port}/api/db`;

  const response = await fetch(url);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^application\/json\b/);
  assert.equal(response.headers.get('X-Anphim-Dev-Snapshot'), '1');
  const snapshot = JSON.parse(await readFile(new URL('./live_campus_data.json', import.meta.url), 'utf8'));
  assert.equal(snapshot.sample, true);
  assert.deepEqual(await response.json(), snapshot);

  const head = await fetch(`${url}?t=1`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.match(head.headers.get('content-type'), /^application\/json\b/);
  assert.equal(await head.text(), '');

  const post = await fetch(url, { method: 'POST' });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('allow'), 'GET, HEAD');
});
