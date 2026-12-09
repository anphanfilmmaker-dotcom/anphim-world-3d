import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { build } from 'vite';

test('production build emits each tool page linked from the campus', async t => {
  const outDir = await mkdtemp(join(tmpdir(), 'anphim-build-'));
  t.after(() => rm(outDir, { recursive: true, force: true }));
  await build({ build: { outDir }, logLevel: 'error' });

  const readPage = name => readFile(join(outDir, name), 'utf8');
  const campus = await readPage('index.html');
  for (const [page, title] of [
    ['building-studio.html', /ARCHITECTURE STUDIO & BUILDING TUNER/],
    ['model-gallery.html', /3D ASSET STUDIO & SHOWROOM/],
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
});
