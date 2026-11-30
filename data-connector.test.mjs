import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {DataConnector} from './data-connector.js';

const snapshot = JSON.parse(readFileSync(new URL('./live_campus_data.json', import.meta.url), 'utf8'));
const topology = JSON.parse(readFileSync(new URL('./physical-topology.json', import.meta.url), 'utf8'));
const facilities = ['supabase', 'oracle', 'google', 'telegram'].map(id =>
  topology.buildings.find(b => b.id === `bld:facility:${id}`));
const [database, oracle] = facilities;

function assertDisconnected(data) {
  assert.deepEqual(data.getSystems(), []);
  for (const b of facilities) {
    const view = data.getBuildingView(b);
    assert.equal(view.connected, false);
    assert.equal(view.system.label, 'Chưa kết nối');
    assert.equal(view.system.detail, null);
    assert.equal(view.system.lastCheck, null);
    assert.equal(data.getBuildingSummary(b).connected, false);
  }
  const db = data.getBuildingView(database);
  for (const k of ['source', 'updatedAt', 'latency', 'backup', 'backupOk']) assert.equal(db[k], null, k);
  assert.deepEqual(db.agents, []);
  assert.equal(data.getBuildingView(oracle).services[0].state.label, 'Chưa kết nối');
  assert.equal(data.getDailyBriefing().hermes.dbLatency, 'Chưa kết nối');
}

test('unavailable API leaves the campus snapshot usable without exposing its operational data', async t => {
  t.mock.method(globalThis, 'fetch', async url =>
    url === '/api/db' ? new Response('<!DOCTYPE html>') : Response.json({...snapshot, sample: false}));
  const data = new DataConnector();
  assertDisconnected(data);
  await data.load();
  assert.equal(data.getDataStatus().source, 'snapshot');
  assert.equal(data.getProjects().length, snapshot.projects.length);
  assertDisconnected(data);
});

test('sample payload cannot supply operational data even through the API', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({...snapshot, sample: true}));
  const data = new DataConnector();
  await data.load();
  assert.equal(data.getDataStatus().source, 'api');
  assertDisconnected(data);
});

test('invalid API data falls back to a valid campus snapshot', async t => {
  t.mock.method(globalThis, 'fetch', async url =>
    url === '/api/db' ? Response.json({projects: []}) : Response.json(snapshot));
  const data = new DataConnector();
  await data.load();
  assert.equal(data.getDataStatus().source, 'snapshot');
  assert.equal(data.getProjects().length, snapshot.projects.length);
  assertDisconnected(data);
});

test('a valid live API takes priority and cached metrics stop showing when refresh fails', async t => {
  let available = true;
  const fetch = t.mock.method(globalThis, 'fetch', async url =>
    available && url === '/api/db' ? Response.json({...snapshot, sample: false}) : new Response(null, {status: 503}));
  const data = new DataConnector();
  await data.load();
  assert.deepEqual(fetch.mock.calls.map(call => call.arguments[0]), ['/api/db']);
  const db = data.getBuildingView(database);
  assert.equal(db.connected, true);
  assert.equal(db.system.label, 'Đang chạy');
  assert.equal(db.latency, snapshot.dailyBriefing.hermes.dbLatency);
  assert.equal(db.backup, snapshot.dailyBriefing.hermes.backupStatus);
  assert.equal(db.updatedAt, snapshot.updatedAt);
  assert.equal(db.source, 'api');
  assert.equal(data.getBuildingSummary(database).status.label, 'Đang chạy');
  available = false;
  await data.load(true);
  assert.equal(data.getDataStatus().state, 'failed');
  assert.equal(data.getProjects().length, snapshot.projects.length);
  assertDisconnected(data);
});
