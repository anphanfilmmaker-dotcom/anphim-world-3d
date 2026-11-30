import assert from 'node:assert/strict';
import test from 'node:test';
import {CockpitFrame} from './cockpit-frame.js';

test('Settings shifts above the Campus button when space runs out and realigns when resized', () => {
  const anchorTop = 450;
  let placeTop = 656;
  let shortcuts = {left: 400, right: 690, top: 330};
  const controls = {
    style: {},
    offsetHeight: 175,
    getBoundingClientRect: () => ({left: 81, right: 311}),
    parentElement: {
      classList: {contains: name => name === 'cf-open'},
      getBoundingClientRect: () => ({top: anchorTop})
    }
  };
  const frame = Object.create(CockpitFrame.prototype);
  frame.slot = {
    controls,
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
});
