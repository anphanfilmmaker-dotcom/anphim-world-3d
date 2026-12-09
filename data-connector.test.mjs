import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {DataConnector, supabase} from './data-connector.js';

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

test('a sample API response is a fallback for live Supabase data in the browser', async t => {
  globalThis.window = {};
  t.after(() => { delete globalThis.window; });
  const fetch = t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, '/api/db');
    return Response.json(snapshot);
  });
  const live = {...snapshot, sample: false};
  t.mock.method(DataConnector.prototype, '_loadFromSupabase', async function () {
    if (this === fallback) throw new Error('Unavailable');
    return live;
  });
  const data = new DataConnector();
  const fallback = new DataConnector();
  const realtime = t.mock.method(data, '_ensureRealtime', () => {});

  assert.deepEqual(await data.load(), live);
  assert.equal(data.getDataStatus().source, 'api');
  assert.equal(realtime.mock.callCount(), 1);
  assert.deepEqual(await fallback.load(), snapshot);
  assert.equal(fallback.getDataStatus().source, 'snapshot');
  assertDisconnected(fallback);
  assert.deepEqual(fetch.mock.calls.map(call => call.arguments[0]), ['/api/db', '/api/db']);
});

test('a tagged Vite snapshot without a sample flag never replaces live Supabase data', async t => {
  globalThis.window = {};
  t.after(() => { delete globalThis.window; });
  const localExport = {...snapshot};
  delete localExport.sample;
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, '/api/db');
    return Response.json(localExport, {headers: {'X-Anphim-Dev-Snapshot': '1'}});
  });
  const live = {...snapshot, sample: false, updatedAt: new Date().toISOString()};
  let supabaseAvailable = true;
  t.mock.method(DataConnector.prototype, '_loadFromSupabase', async () => {
    if (!supabaseAvailable) throw new Error('Unavailable');
    return live;
  });
  const data = new DataConnector();
  const realtime = t.mock.method(data, '_ensureRealtime', () => {});

  assert.deepEqual(await data.load(), live);
  assert.equal(data.getDataStatus().source, 'api');
  assert.equal(realtime.mock.callCount(), 1);

  supabaseAvailable = false;
  assert.deepEqual(await data.load(true), live);
  assert.equal(data.getDataStatus().state, 'failed');

  const fallback = new DataConnector();
  assert.deepEqual(await fallback.load(), localExport);
  assert.equal(fallback.getDataStatus().source, 'snapshot');
  assertDisconnected(fallback);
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

test('an older refresh cannot roll back newer campus data', async t => {
  const response = name => Response.json({
    ...snapshot, sample: false,
    projects: [{...snapshot.projects[0], name}, ...snapshot.projects.slice(1)]
  });
  const older = Promise.withResolvers();
  const newer = Promise.withResolvers();
  const responses = [response('Initial'), older.promise, newer.promise];
  t.mock.method(globalThis, 'fetch', async () => responses.shift());

  const data = new DataConnector();
  const projectNames = [];
  data.subscribe(() => projectNames.push(data.getProjects()[0].name));
  await data.load();
  assert.equal(data.getProjects()[0].name, 'Initial');

  const olderLoad = data.load(true);
  const newerLoad = data.load(true);
  newer.resolve(response('Newer'));
  await newerLoad;
  assert.equal(data.getProjects()[0].name, 'Newer');

  older.resolve(response('Older'));
  await olderLoad;
  assert.equal(data.getProjects()[0].name, 'Newer');
  assert.deepEqual(projectNames, ['Initial', 'Newer']);
});

test('failed refresh retains real campus projects and dashboard links when a snapshot is available', async t => {
  const live = {
    ...snapshot, sample: false,
    workspace: {...snapshot.workspace, baseUrl: 'https://live.example.test'},
    projects: [{...snapshot.projects[0], name: 'Live project'}, ...snapshot.projects.slice(1)]
  };
  let api = () => Response.json(live);
  t.mock.method(globalThis, 'fetch', async url => url === '/api/db' ? api() : Response.json(snapshot));
  const data = new DataConnector();
  await data.load();
  const link = data.getWorkspacePage('overview').url;
  assert.match(link, /^https:\/\/live\.example\.test/);

  for (const [respond, state] of [
    [() => new Response(null, {status: 503}), 'failed'],
    [() => Response.json({projects: []}), 'invalid'],
    [() => Response.json(snapshot), 'failed']
  ]) {
    api = respond;
    await data.load(true);
    assert.equal(data.getDataStatus().state, state);
    assert.equal(data.getDataStatus().source, 'api');
    assert.equal(data.getProjects()[0].name, 'Live project');
    assert.equal(data.getWorkspacePage('overview').url, link);
    assertDisconnected(data);
  }
});

for (const [table, method, add, get, info] of [
  ['clients', 'insert', 'addClient', 'getClient', {name: 'New customer', slotId: 'reserve-1'}],
  ['projects', 'insert', 'addProject', 'getProject', {name: 'New project', clientName: 'AN PHIM', lot: 1}]
]) {
  test(`new ${table} are published only after Supabase confirms the save`, async t => {
    const data = new DataConnector();
    data._store(snapshot, 'api');
    let notifications = 0;
    data.subscribe(() => notifications++);
    let row;
    let write;
    t.mock.method(supabase, 'from', requestedTable => {
      assert.equal(requestedTable, table);
      return {[method]: record => {
        row = record;
        return write();
      }};
    });

    write = async () => ({error: {message: 'Write denied'}});
    await assert.rejects(data[add](info), /Write denied/);
    assert.equal(data[get](row.id), null);
    assert.equal(data.cache, snapshot);
    assert.equal(notifications, 0);

    write = async () => { throw new TypeError('Network unavailable'); };
    await assert.rejects(data[add](info), /Network unavailable/);
    assert.equal(data[get](row.id), null);
    assert.equal(data.cache, snapshot);
    assert.equal(notifications, 0);

    let confirmSave;
    write = () => new Promise(resolve => { confirmSave = resolve; });
    const saving = data[add](info);
    assert.equal(data[get](row.id), null);
    assert.equal(notifications, 0);
    confirmSave({error: null});
    const saved = await saving;
    assert.deepEqual(data[get](row.id), saved);
    assert.equal(notifications, 1);
  });
}

test('projects stay in the selected Elan Media district after a Supabase reload', async t => {
  const legacy = {...snapshot.projects[0], client: 'ÉLAN MEDIA'};
  const rows = {
    clients: ['elan-media', 'elan-media-2'].map((id, i) => ({
      id, name: 'Elan Media', notes: `[campus:{"slotId":"reserve-${i + 1}"}]`
    })),
    projects: [],
    incomes: [],
    documents: []
  };
  t.mock.method(globalThis, 'fetch', async () => Response.json({...snapshot, projects: [legacy]}));
  t.mock.method(supabase, 'from', table => ({
    select: async () => ({data: rows[table], error: null}),
    insert: async row => {
      assert.equal(table, 'projects');
      rows.projects.push(row);
      return {error: null};
    }
  }));

  const data = new DataConnector();
  data._store(await data._loadFromSupabase(), 'api');
  const project = await data.addProject({
    name: 'New Elan Media project', clientId: 'elan-media-2', clientName: 'Elan Media', lot: 3
  });
  assert.equal(project.clientId, 'elan-media-2');

  const fresh = new DataConnector();
  fresh._store(await fresh._loadFromSupabase(), 'api');
  for (const connector of [data, fresh]) {
    const placed = connector.getClientProjects('elan-media-2');
    assert.deepEqual(placed.map(p => p.id), [project.id]);
    assert.equal(placed[0].clientId, 'elan-media-2');
    assert.equal(placed[0].client, 'Elan Media');
    assert.equal(placed[0].lot, 3);
    assert.deepEqual(placed[0].paperwork, project.paperwork);
    assert.deepEqual(connector.getClientProjects('elan-media').map(p => p.id), [legacy.id]);
  }
});

test('projects remain assigned when a saved client replaces an inferred district', async t => {
  const clientName = 'Inferred Client';
  const legacy = {...snapshot.projects[0], client: clientName};
  const data = new DataConnector();
  data._store({...snapshot, projects: [legacy]}, 'api');
  t.mock.method(supabase, 'from', () => ({insert: async () => ({error: null})}));

  const clientId = data.getClient(clientName).id;
  const project = await data.addProject({name: 'Saved project', clientId, clientName, lot: 3});
  const projectIds = [legacy.id, project.id];
  assert.deepEqual(data.getClientProjects(clientId).map(p => p.id), projectIds);

  const client = await data.addClient({name: clientName, slotId: 'reserve-1'});
  assert.notEqual(client.id, clientId);
  assert.ok(!data.getClients().some(c => c.id === clientId));
  assert.deepEqual(data.getClientProjects(client.id).map(p => p.id), projectIds);
});

test('a new client named after an alias does not replace the existing alias match', async t => {
  const data = new DataConnector();
  data._store(snapshot, 'api');
  t.mock.method(supabase, 'from', () => ({insert: async () => ({error: null})}));

  const added = await data.addClient({name: 'Winterland87', slotId: 'district:E2'});
  assert.equal(data.getClient(added.id)?.id, added.id);
  assert.equal(data.getClient('Winterland87')?.id, 'k87k');
});

test('concurrent client creations with the same normalized name keep both districts', {timeout: 3000}, async t => {
  const attempts = [];
  const records = new Map();
  let start;
  const bothWritesStarted = new Promise(resolve => { start = resolve; });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === '/api/db') return Response.json(snapshot);
    assert.equal(new URL(url).pathname, '/rest/v1/clients');
    assert.equal(options.method, 'POST');
    assert.doesNotMatch(new Headers(options.headers).get('prefer') || '', /resolution=/);
    const row = JSON.parse(options.body);
    attempts.push(row.id);
    const duplicate = records.has(row.id);
    if (!duplicate) records.set(row.id, row);
    if (attempts.length === 2) start();
    await bothWritesStarted;
    if (duplicate) return Response.json({code: '23505', message: 'Duplicate ID'}, {status: 409});
    return new Response(null, {status: 201});
  });

  const tabs = [new DataConnector(), new DataConnector()];
  await Promise.all(tabs.map(tab => tab.load()));
  const clients = [
    {name: 'Élan Media', slotId: 'district:E2', landscape: 'pine-forest'},
    {name: 'Elan Media', slotId: 'district:S3', landscape: 'flower-hills'}
  ];
  const [first, second] = await Promise.all(clients.map((info, i) => tabs[i].addClient(info)));

  assert.deepEqual(attempts.slice(0, 2), ['elan-media', 'elan-media']);
  assert.notEqual(first.id, second.id);
  assert.equal(attempts.length, 3);
  assert.equal(records.size, 2);
  for (const [i, {id}] of [first, second].entries()) {
    const {name, slotId, landscape} = clients[i];
    assert.deepEqual(records.get(id), {id, name, notes: `[campus:${JSON.stringify({slotId, landscape})}]`});
    assert.deepEqual(tabs[i].getClient(id), {id, name, aliases: [], kind: 'client', slotId, landscape});
  }

  const reloaded = new DataConnector();
  reloaded._store({...snapshot, clients: [...snapshot.clients, first, second]}, 'api');
  assert.deepEqual(reloaded.getClient('Élan Media'), first);
  assert.deepEqual(reloaded.getClient(' Elan Media '), second);
  assert.deepEqual(reloaded.getProjectClient({client: 'Elan Media'}), second);
});

test('concurrent project creations from the same snapshot insert distinct projects', {timeout: 3000}, async t => {
  const writes = [];
  const records = new Map();
  let finishWrites;
  const bothWritesStarted = new Promise(resolve => { finishWrites = resolve; });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === '/api/db') return Response.json(snapshot);
    const endpoint = new URL(url);
    assert.equal(endpoint.pathname, '/rest/v1/projects');
    const row = JSON.parse(options.body);
    writes.push({row, method: options.method, prefer: new Headers(options.headers).get('prefer')});
    const duplicate = records.has(row.id);
    if (!duplicate) records.set(row.id, row);
    if (writes.length === 2) finishWrites();
    await bothWritesStarted;
    if (duplicate) return Response.json({code: '23505', message: 'Duplicate ID'}, {status: 409});
    return new Response(null, {status: 201});
  });

  const firstTab = new DataConnector();
  const secondTab = new DataConnector();
  await Promise.all([firstTab.load(), secondTab.load()]);
  const [first, second] = await Promise.all([
    firstTab.addProject({name: 'New project A', clientName: 'VISTA X', lot: 11}),
    secondTab.addProject({name: 'New project B', clientName: 'VISTA X', lot: 12})
  ]);

  assert.notEqual(first.id, second.id);
  for (const [project, tab] of [[first, firstTab], [second, secondTab]]) {
    assert.match(project.id, /^proj_\d+$/);
    const projectNumber = Number(project.id.slice('proj_'.length));
    assert.ok(Number.isSafeInteger(projectNumber));
    assert.equal(tab.getProject(String(projectNumber)), project);
    assert.equal(records.get(project.id)?.name, project.name);
    assert.equal(records.get(project.id)?.notes, `[campus:${JSON.stringify({lot: project.lot, paperwork: project.paperwork})}]`);
  }
  assert.equal(records.size, 2);
  for (const {method, prefer} of writes) {
    assert.equal(method, 'POST');
    assert.doesNotMatch(prefer || '', /resolution=/);
  }
});

test('new project paperwork and the missing-project count survive a Supabase reload', async t => {
  globalThis.window = {};
  t.after(() => { delete globalThis.window; });
  const channel = {on: () => channel, subscribe: () => channel};
  t.mock.method(supabase, 'channel', () => channel);
  const records = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === '/api/db') return new Response(null, {status: 404});
    if (url.startsWith('./live_campus_data.json?')) return Response.json(snapshot);
    const endpoint = new URL(url);
    if (options.method === 'POST') {
      assert.equal(endpoint.pathname, '/rest/v1/projects');
      records.push(JSON.parse(options.body));
      return new Response(null, {status: 201});
    }
    assert.equal(options.method, 'GET');
    return Response.json(endpoint.pathname === '/rest/v1/projects' ? records : []);
  });

  const data = new DataConnector();
  await data.load();
  assert.equal(data.getDataStatus().source, 'api');
  const before = data.getDocumentBoard().missingCount;
  const project = await data.addProject({name: 'New project', clientName: 'VISTA X', lot: 11});
  assert.equal(data.getDocumentBoard().missingCount, before + 1);

  const reloaded = new DataConnector();
  await reloaded.load();
  assert.equal(reloaded.getDataStatus().source, 'api');
  assert.equal(reloaded.getProject(project.id)?.lot, project.lot);
  assert.deepEqual(reloaded.getProject(project.id)?.paperwork, project.paperwork);
  const board = reloaded.getDocumentBoard();
  assert.deepEqual(board.rows.find(row => row.project.id === project.id)?.slots, [true, false, false, false, false, false]);
  assert.equal(board.missingCount, before + 1);
});

function assertRunningCount(data, count) {
  const hq = data.getBuildingView({id: 'bld:facility:hq'});
  assert.equal(data.getKPI().activeProjectsCount, count);
  assert.equal(hq.projects.length, count);
  assert.equal(hq.runningKpi, null);
}

test('the Supabase and post-create KPIs count only running projects', async t => {
  const projects = ['Đang làm', 'Tạm dừng', 'Chờ feedback', 'Cần revise', 'Hoàn thành'].map((status, i) => ({
    id: `proj_${i + 1}`, status, duedate: '01/12/2026'
  }));
  t.mock.method(globalThis, 'fetch', async () => Response.json({...snapshot, projects: []}));
  t.mock.method(supabase, 'from', table => ({
    select: async () => ({data: table === 'projects' ? projects : []}),
    insert: async () => ({error: null})
  }));
  const data = new DataConnector();
  data._store(await data._loadFromSupabase(), 'api');
  assertRunningCount(data, 1);

  await data.addProject({name: 'Paused project', status: 'Tạm dừng'});
  assertRunningCount(data, 1);
  await data.addProject({name: 'Running project', status: 'Đang làm'});
  assertRunningCount(data, 2);
});

test('the snapshot KPI stays in sync after merging custom projects and creating a project', async t => {
  const [running, waiting] = snapshot.projects;
  const paused = {...running, id: 'proj_100', status: 'Tạm dừng'};
  const data = new DataConnector();
  t.mock.method(data, '_loadCustomProjects', () => [paused]);
  t.mock.method(supabase, 'from', () => ({insert: async () => ({error: null})}));
  data._store({...snapshot, projects: [running, waiting]}, 'snapshot');
  assert.ok(data.getProject(paused.id));
  assertRunningCount(data, 1);

  await data.addProject({name: 'Running project', status: 'Đang làm'});
  assertRunningCount(data, 2);
});
