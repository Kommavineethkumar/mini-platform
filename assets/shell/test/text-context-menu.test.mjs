// Unit tests for assets/shell/text-context-menu.js: which right-clicks get the system (WKWebView) menu.
//   node --test assets/shell/test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const { wantsSystemMenu, isEditable } = createRequire(import.meta.url)(path.join(here, '..', 'text-context-menu.js'));

const el = (tagName, extra = {}) => ({ nodeType: 1, tagName, ...extra });
const ev = (target, x = 5, y = 5) => ({ target, clientX: x, clientY: y });
const noSel = { isCollapsed: true, rangeCount: 0, toString: () => '' };
const selAt = (rect, text = 'word') => ({ isCollapsed: false, rangeCount: 1, toString: () => text, getRangeAt: () => ({ getClientRects: () => [rect] }) });

test('text-like inputs, textareas and contenteditable get the system menu', () => {
  for (const type of ['text', 'search', 'email', 'url', 'tel', 'password', 'number', undefined]) {
    assert.equal(wantsSystemMenu(ev(el('INPUT', { type })), noSel), true, `input ${type}`);
  }
  assert.equal(wantsSystemMenu(ev(el('TEXTAREA')), noSel), true);
  assert.equal(wantsSystemMenu(ev(el('DIV', { isContentEditable: true })), noSel), true);
});

test('a text node inside an editable resolves to its element', () => {
  const div = el('DIV', { isContentEditable: true });
  assert.equal(wantsSystemMenu(ev({ nodeType: 3, parentNode: div }), noSel), true);
});

test('chrome stays suppressed: buttons, rows, checkboxes, the background', () => {
  assert.equal(wantsSystemMenu(ev(el('BUTTON')), noSel), false);
  assert.equal(wantsSystemMenu(ev(el('DIV', { isContentEditable: false })), noSel), false);
  for (const type of ['checkbox', 'radio', 'button', 'range', 'file', 'submit', 'color']) assert.equal(wantsSystemMenu(ev(el('INPUT', { type })), noSel), false, type);
  assert.equal(wantsSystemMenu(ev(null), noSel), false);
  assert.equal(wantsSystemMenu({}, noSel), false);
});

test('selected text gets the menu only when the click lands on it', () => {
  const rect = { left: 0, right: 100, top: 0, bottom: 20 };
  const sel = selAt(rect);
  assert.equal(wantsSystemMenu(ev(el('P'), 50, 10), sel), true);
  assert.equal(wantsSystemMenu(ev(el('P'), 150, 10), sel), false, 'right of the selection');
  assert.equal(wantsSystemMenu(ev(el('P'), 50, 40), sel), false, 'below the selection');
  assert.equal(wantsSystemMenu(ev(el('P'), 50, 10), selAt(rect, '')), false, 'empty selection');
  assert.equal(wantsSystemMenu(ev(el('P'), 50, 10), { ...sel, isCollapsed: true }), false, 'collapsed selection');
  assert.equal(wantsSystemMenu(ev(el('P'), 50, 10), null), false, 'no selection API');
  assert.equal(wantsSystemMenu({ target: el('P') }, sel), false, 'a keyboard-opened menu has no point');
});

test('isEditable is false for nothing', () => {
  assert.equal(isEditable(null), false);
});
