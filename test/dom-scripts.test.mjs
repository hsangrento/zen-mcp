import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import * as scripts from '../src/dom-scripts.mjs';

function makeEl(tag, props = {}) {
  const attrs = new Map(Object.entries(props.attrs || {}));
  const events = [];
  const el = {
    tagName: tag.toUpperCase(),
    type: props.type || '',
    id: props.id || '',
    name: props.name || '',
    value: props.value ?? '',
    placeholder: props.placeholder || '',
    href: props.href || '',
    innerText: props.text || '',
    textContent: props.text || '',
    disabled: Boolean(props.disabled),
    readOnly: Boolean(props.readOnly),
    required: Boolean(props.required),
    checked: Boolean(props.checked),
    isConnected: props.isConnected ?? true,
    isContentEditable: Boolean(props.contenteditable),
    options: props.options,
    shadowRoot: props.shadowRoot || null,
    nodeType: 1,
    parentElement: null,
    previousElementSibling: null,
    nextElementSibling: null,
    _events: events,
    getAttribute: (k) => attrs.get(k) ?? null,
    setAttribute: (k, v) => attrs.set(k, String(v)),
    hasAttribute: (k) => attrs.has(k),
    closest: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    getBoundingClientRect: () => props.rect || { left: 10, top: 20, right: 110, bottom: 50, width: 100, height: 30 },
    scrollIntoView: () => {},
    focus: () => {},
    click() {
      if (attrs.has('aria-checked')) {
        attrs.set('aria-checked', attrs.get('aria-checked') === 'true' ? 'false' : 'true');
      } else {
        this.checked = !this.checked;
      }
    },
    dispatchEvent: (ev) => events.push(ev.type),
  };
  return el;
}

test('all in-page DOM scripts compile cleanly as valid JS functions', () => {
  for (const [name, source] of Object.entries(scripts)) {
    const fn = vm.runInNewContext(`(${source})`);
    assert.equal(typeof fn, 'function', `${name} must compile to a function`);
  }
});

test('SNAPSHOT_SCRIPT builds WeakRef registry, traverses open Shadow DOM, and rejects stale refs', () => {
  const hiddenInput = makeEl('input', { type: 'hidden', name: '_csrf', value: 'secret' });
  const offscreenBtn = makeEl('button', { text: 'Footer', rect: { left: 10, top: 2000, right: 110, bottom: 2040, width: 100, height: 40 } });
  const emailInput = makeEl('input', { type: 'email', id: 'radix-:r1:', placeholder: 'you@test.dev', required: true });
  const submitBtn = makeEl('button', { text: 'Submit' });
  const shadowBtn = makeEl('button', { text: 'Shadow Action' });
  const hostEl = makeEl('div', {
    shadowRoot: {
      querySelectorAll: (q) => (q === '*' ? [] : [shadowBtn]),
    },
  });

  const sandbox = {
    window: { innerWidth: 1280, innerHeight: 800 },
    location: { href: 'https://test.local/signup' },
    CSS: { escape: (s) => s.replace(/([:.])/g, '\\$1') },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
    document: {
      title: 'Signup',
      documentElement: { clientWidth: 1280, clientHeight: 800 },
      querySelector: (s) => (s === '#radix-\\:r1\\:' ? emailInput : null),
      querySelectorAll: (s) => {
        if (s === '#radix-\\:r1\\:') return [emailInput];
        if (s === '*') return [hostEl];
        return [hiddenInput, offscreenBtn, emailInput, submitBtn];
      },
    },
    WeakRef,
    Map,
    Set,
    Array,
    String,
    Boolean,
    Object,
  };

  const snapFn = vm.runInNewContext(`(${scripts.SNAPSHOT_SCRIPT})`, sandbox);
  const res = snapFn('interactive', null, true, 50, true, true);

  assert.equal(res.count, 3);
  assert.equal(res.elements[0].ref, 'e1');
  assert.equal(res.elements[0].selector, '#radix-\\:r1\\:');
  assert.equal(res.elements[1].text, 'Submit');
  assert.equal(res.elements[2].text, 'Shadow Action');

  const clickFn = vm.runInNewContext(`(${scripts.CLICK_PREP_SCRIPT})`, sandbox);
  const clickOk = clickFn('e3', null, false);
  assert.equal(clickOk.ok, true);
  assert.equal(clickOk.mode, 'pointer');

  shadowBtn.isConnected = false;
  const stale = clickFn('e3', null, false);
  assert.match(stale.error, /Stale or unknown ref/);
});

test('FILL_SCRIPT, SELECT_OPTION_SCRIPT, and CHECK_SCRIPT handle inputs, contenteditable, selects, and aria-checked', () => {
  const editor = makeEl('div', { contenteditable: true });
  const select = makeEl('select', {
    options: [
      { value: 'us', textContent: 'United States' },
      { value: 'tr', textContent: 'Turkey' },
    ],
  });
  const ariaSwitch = makeEl('div', { attrs: { role: 'switch', 'aria-checked': 'false' } });

  const store = new Map([
    ['e1', new WeakRef(editor)],
    ['e2', new WeakRef(select)],
    ['e3', new WeakRef(ariaSwitch)],
  ]);

  const sandbox = {
    window: {
      __zenRefs: store,
      getSelection: () => ({ removeAllRanges: () => {}, addRange: () => {} }),
    },
    document: {
      createRange: () => ({ selectNodeContents: () => {} }),
      execCommand: () => false,
    },
    HTMLInputElement: { prototype: {} },
    HTMLTextAreaElement: { prototype: {} },
    Event: class { constructor(type) { this.type = type; } },
    InputEvent: class { constructor(type) { this.type = type; } },
    KeyboardEvent: class { constructor(type) { this.type = type; } },
    Array,
    String,
    Boolean,
    Object,
  };

  const fillFn = vm.runInNewContext(`(${scripts.FILL_SCRIPT})`, sandbox);
  const fillRes = fillFn('e1', null, 'Hello Zen');
  assert.equal(fillRes.ok, true);
  assert.equal(fillRes.editable, true);
  assert.equal(editor.textContent, 'Hello Zen');
  assert.deepEqual(editor._events, ['input', 'change']);

  const selectFn = vm.runInNewContext(`(${scripts.SELECT_OPTION_SCRIPT})`, sandbox);
  const selRes = selectFn('e2', null, 'turk');
  assert.equal(selRes.ok, true);
  assert.equal(selRes.selected, 'tr');

  const checkFn = vm.runInNewContext(`(${scripts.CHECK_SCRIPT})`, sandbox);
  const checkRes = checkFn('e3', null, true);
  assert.equal(checkRes.ok, true);
  assert.equal(checkRes.checked, true);
});

test('SNAPSHOT_SCRIPT keeps visible elements even under aria-hidden SPA root and PAGE_TEXT_SCRIPT uses live innerText', () => {
  const visibleBtn = makeEl('button', { text: 'Apply Now' });
  visibleBtn.closest = (q) => (q === '[aria-hidden="true"]' ? { tagName: 'DIV' } : null);

  const sandbox = {
    window: { innerWidth: 1280, innerHeight: 800 },
    location: { href: 'https://spa.example.com/' },
    CSS: { escape: (s) => s },
    getComputedStyle: () => ({ display: 'flex', visibility: 'visible', opacity: '1' }),
    document: {
      title: 'SPA Page',
      documentElement: { clientWidth: 1280, clientHeight: 800 },
      body: { innerText: 'Visible body only' },
      querySelector: () => null,
      querySelectorAll: (q) => (q === '*' ? [] : [visibleBtn]),
    },
    WeakRef,
    Map,
    Set,
    Array,
    String,
    Boolean,
    Object,
  };

  const snapFn = vm.runInNewContext(`(${scripts.SNAPSHOT_SCRIPT})`, sandbox);
  const snapRes = snapFn('interactive', null, true, 50, false, false);
  assert.equal(snapRes.count, 1);
  assert.equal(snapRes.elements[0].text, 'Apply Now');

  const textFn = vm.runInNewContext(`(${scripts.PAGE_TEXT_SCRIPT})`, sandbox);
  const textRes = textFn(null, true);
  assert.equal(textRes.text, 'Visible body only');
});

test('SNAPSHOT_SCRIPT and FORM_FIELDS_SCRIPT safely escape special label[for] IDs and dedup form refs', () => {
  const weirdInput = makeEl('input', { type: 'text', id: 'foo\\bar"baz', name: 'weird' });
  const ariaDisabledBtn = makeEl('button', { text: 'Locked', attrs: { 'aria-disabled': 'true' } });
  const labelEl = { textContent: 'Weird Label' };
  const seenSelectors = [];

  const sandbox = {
    window: { innerWidth: 1280, innerHeight: 800 },
    location: { href: 'https://test.local/form' },
    CSS: { escape: (s) => s.replace(/([\\"])/g, '\\$1') },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
    document: {
      title: 'Form',
      documentElement: { clientWidth: 1280, clientHeight: 800 },
      querySelector: (s) => {
        seenSelectors.push(s);
        if (s === 'label[for="foo\\\\bar\\"baz"]') return labelEl;
        return null;
      },
      querySelectorAll: () => [weirdInput, ariaDisabledBtn],
    },
    WeakRef,
    Map,
    Set,
    Array,
    String,
    Boolean,
    Number,
    Object,
    parseInt,
  };

  const snapFn = vm.runInNewContext(`(${scripts.SNAPSHOT_SCRIPT})`, sandbox);
  const snapRes = snapFn('interactive', null, true, 50, false, false);
  assert.equal(snapRes.elements[0].label, 'Weird Label');
  assert.equal(snapRes.elements[1].disabled, true);

  const clickFn = vm.runInNewContext(`(${scripts.CLICK_PREP_SCRIPT})`, sandbox);
  const clickDisabled = clickFn('e2', null, false);
  assert.match(clickDisabled.error, /disabled/i);

  sandbox.document.querySelectorAll = () => [weirdInput];
  const formFn = vm.runInNewContext(`(${scripts.FORM_FIELDS_SCRIPT})`, sandbox);
  const first = formFn(false, false, 15);
  const second = formFn(false, false, 15);
  assert.equal(first[0].ref, 'e1');
  assert.equal(second[0].ref, 'e1');
  assert.equal(sandbox.window.__zenRefs.size, 2);
  assert.ok(seenSelectors.some((s) => s.includes('foo\\\\bar\\"baz')));
});
