import assert from 'node:assert/strict';
import test from 'node:test';
import {BuildingPanels} from './building-panels.js';

test('workstation picks focus the exact agent even outside the building roster', t => {
  globalThis.document = {};
  globalThis.CSS = {escape: id => id};
  t.after(() => { delete globalThis.document; delete globalThis.CSS; });

  const view = {
    type: 'hq', id: 'bld:facility:hq', title: 'HQ', connected: true,
    allMissions: {open: [], done: []}, projects: [],
    agents: [{id: 'assigned', name: 'HQ Agent'}],
    aiAgents: [{id: 'picked', name: 'Desk Agent', role: 'Production', task: 'Review', loadPct: 50, active: true}]
  };
  const left = {}, right = {};
  let flashed;
  const root = {
    querySelector(selector) {
      const key = selector.match(/\[data-focus="([^"]+)"\]/)?.[1];
      if (![left, right].some(el => el.innerHTML?.includes(`data-focus="${key}"`))) return null;
      return {matches: () => false, scrollIntoView() {}, classList: {remove() {}, add() { flashed = key; }}};
    }
  };
  const panel = Object.assign(Object.create(BuildingPanels.prototype), {
    data: {getBuildingView: () => view}, frame: {root}, currentFloor: 1,
    storeys: {contains: () => false}, building: {id: view.id}, state: {}, left, right,
    setOpen() {}
  });

  panel.render();
  assert.doesNotMatch(left.innerHTML, /Desk Agent/);
  panel.focus({section: 'agent', id: 'picked'});
  assert.equal(flashed, 'agent:picked');
  assert.match(left.innerHTML, /data-focus="agent:picked"[^]*Desk Agent[^]*Production · Review/);
  assert.match(left.innerHTML, /Đang làm việc tại đây[^]*HQ Agent/);

  view.aiAgents = [];
  panel.render();
  panel.focus({section: 'agent', id: 'picked'});
  assert.equal(flashed, 'agent:picked');
  assert.match(left.innerHTML, /data-focus="agent:picked">Chưa có thông tin chi tiết/);
  assert.doesNotMatch(left.innerHTML, /Desk Agent/);

  panel.setStoreys([0, 1], 0);
  assert.doesNotMatch(left.innerHTML, /Chưa có thông tin chi tiết/);
  panel.focus({section: 'agent', id: 'assigned'});
  assert.equal(flashed, 'agent:assigned');
  assert.doesNotMatch(left.innerHTML, /Agent tại bàn làm việc/);
});
