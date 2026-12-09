import assert from 'node:assert/strict';
import test from 'node:test';
import {CockpitFrame} from './cockpit-frame.js';

for (const menu of ['place', 'projects']) {
  test(`A cockpit refresh updates the ${menu} menu without dismissing it or resetting its scroll`, () => {
    const menuSlot = (name, open) => {
      const slot = {
        list: makeList(open, open ? 64 : 0),
        set innerHTML(html) {
          this.html = html;
          this.list = html.includes(`data-menu="${name}"`) ? makeList(false, 0) : null;
        },
        querySelector(selector) {
          return selector.includes('.cf-open') && !this.list?.open ? null : this.list;
        }
      };
      return slot;
    };
    function makeList(open, scrollTop) {
      const list = {open, scrollTop};
      list.parentElement = {classList: {add: name => { if (name === 'cf-open') list.open = true; }}};
      return list;
    }
    const frame = Object.create(CockpitFrame.prototype);
    frame.slot = {place: menuSlot('place', menu === 'place'), jump: menuSlot('projects', menu === 'projects')};
    frame.buildings = [{id: 'project', kind: 'project', projectId: '1'}];
    frame.byId = new Map();
    frame.getDistricts = () => [{id: 'district', client: {name: 'New district label'}, projects: 1, lots: 4}];
    frame.data = {
      getMissionCounts: () => new Map(),
      getProject: () => ({name: 'Project', status: 'Cần revise'}),
      getProjectClient: () => null,
      getClients: () => [],
      getWorkspacePage: () => null
    };
    for (const name of ['DataState', 'Resources', 'Dock', 'DayNight', 'Sound', 'Controls', 'Missions', 'Building', 'Agents', 'Rail', 'Results']) {
      frame['render' + name] = () => {};
    }

    frame.render();
    const active = menu === 'place' ? frame.slot.place : frame.slot.jump;
    const inactive = menu === 'place' ? frame.slot.jump : frame.slot.place;
    assert.match(frame.slot.place.html, /New district label/);
    assert.match(frame.slot.jump.html, /Cần revise/);
    assert.equal(active.list.open, true);
    assert.equal(active.list.scrollTop, 64);
    assert.equal(inactive.list.open, false);
  });
}

test('Settings shifts above the Campus button when space runs out and realigns when resized', () => {
  const anchorTop = 450;
  let placeTop = 656;
  let shortcuts = {left: 400, right: 690, top: 330};
  const controls = {
    style: {},
    get offsetHeight() { return Math.min(175, parseFloat(this.style.maxHeight)); },
    getBoundingClientRect: () => ({left: 81, right: 311}),
    parentElement: {
      classList: {contains: name => name === 'cf-open'},
      getBoundingClientRect: () => ({top: anchorTop})
    }
  };
  const frame = Object.create(CockpitFrame.prototype);
  frame.slot = {
    controls,
    top: {getBoundingClientRect: () => ({bottom: 66})},
    place: {getBoundingClientRect: () => ({top: placeTop})},
    jump: {getBoundingClientRect: () => shortcuts}
  };

  frame.layoutSettings();
  assert.equal(controls.style.top, '0px');

  placeTop = 526;
  frame.layoutSettings();
  assert.equal(controls.style.top, '-111px');
  assert.ok(anchorTop + parseFloat(controls.style.top) + controls.offsetHeight < placeTop);

  placeTop = 836;
  frame.layoutSettings();
  assert.equal(controls.style.top, '0px');

  placeTop = 396;
  shortcuts = {left: 96, right: 386, top: 330};
  frame.layoutSettings();
  assert.equal(anchorTop + parseFloat(controls.style.top) + controls.offsetHeight, shortcuts.top - 12);

  placeTop = 356;
  shortcuts = {...shortcuts, top: 290};
  frame.builderToolbar = {getBoundingClientRect: () => ({left: 6, right: 394, bottom: 138})};
  frame.layoutSettings();
  assert.equal(anchorTop + parseFloat(controls.style.top), 150);
  assert.equal(controls.style.maxHeight, '128px');
  assert.equal(anchorTop + parseFloat(controls.style.top) + controls.offsetHeight, shortcuts.top - 12);
});

for (const [open, save] of [
  ['openNewClientModal', 'onCreateClient'],
  ['openNewProjectModal', 'onCreateProject']
]) {
  test(`${open} keeps the form open on save failure and closes only after a successful retry`, async t => {
    const frame = Object.create(CockpitFrame.prototype);
    const alert = {textContent: ''};
    const button = {disabled: false};
    const form = {
      addEventListener() {},
      querySelector: () => alert,
      querySelectorAll: () => [button]
    };
    const classes = new Set();
    const modal = {
      innerHTML: '',
      classList: {add: name => classes.add(name), remove: name => classes.delete(name)},
      querySelector: selector => selector === 'form' ? form : null
    };
    frame.slot = {newModal: modal, tip: {classList: {remove() {}}}};
    const formDataDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'FormData');
    Object.defineProperty(globalThis, 'FormData', {
      configurable: true,
      value: function() { return new Map([['name', 'New record']]); }
    });
    t.after(() => Object.defineProperty(globalThis, 'FormData', formDataDescriptor));
    let rejectSave;
    const saveRecord = t.mock.fn(() => new Promise((_, reject) => { rejectSave = reject; }));
    frame[save] = saveRecord;
    frame[open]({lotNumber: 1, slotLabel: 'A'});
    assert.match(modal.innerHTML, /role="alert"/);

    const event = {preventDefault() {}};
    const saving = form.onsubmit(event);
    await form.onsubmit(event);
    frame.closeNewProjectModal();
    assert.equal(saveRecord.mock.callCount(), 1);
    assert.ok(classes.has('cf-open'));
    assert.equal(button.disabled, true);
    assert.equal(alert.textContent, '');

    rejectSave(new Error('Write denied'));
    await saving;
    assert.ok(classes.has('cf-open'));
    assert.equal(alert.textContent, 'Không thể lưu. Vui lòng thử lại.');
    assert.equal(button.disabled, false);

    frame[save] = async info => { assert.equal(info.name, 'New record'); };
    await form.onsubmit(event);
    assert.equal(alert.textContent, '');
    assert.ok(!classes.has('cf-open'));
  });
}
