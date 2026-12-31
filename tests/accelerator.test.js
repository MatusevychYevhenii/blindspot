const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isValidAccelerator, acceleratorFromEvent, acceleratorLabel } = require('../lib/accelerator');
const { DEFAULTS } = require('../config');

const press = (code, mods = '') => acceleratorFromEvent({ code, ctrlKey: mods.includes('c'), altKey: mods.includes('a'), shiftKey: mods.includes('s') });

test('натиснуте перетворюється на назву для Electron незалежно від розкладки', () => {
  assert.equal(press('KeyB', 'ca'), 'Control+Alt+B');
  assert.equal(press('Digit5', 'cs'), 'Control+Shift+5');
  assert.equal(press('Numpad5', 'cas'), 'Control+Alt+Shift+num5');
  assert.equal(press('PageUp', 'as'), 'Alt+Shift+PageUp');
  assert.equal(press('F13'), 'F13');
  assert.equal(press('Slash', 'ca'), null);
});

test('приймаємо лише те, що не зламає звичайні клавіші', () => {
  for (const ok of [DEFAULTS.hotkeySettingsKey, 'Control+Alt+B', 'Alt+Shift+PageUp', 'Control+F12', 'F13', 'Control+Alt+Shift+num5']) assert.equal(isValidAccelerator(ok), true, ok);
  for (const bad of ['Control+C', 'Shift+A', 'A', 'F5', 'F12', 'Shift+F5', 'Alt+F4', 'Alt+Control+B', 'Control+Control+B', 'Control+Alt', 'Control+Alt+Б', 'Super+Alt+B', 'Control+Alt+F25', '', null, 5]) {
    assert.equal(isValidAccelerator(bad), false, String(bad));
  }
});

test('підпис для людини', () => {
  assert.equal(acceleratorLabel('Control+Alt+num5'), 'Ctrl+Alt+Num 5');
});
