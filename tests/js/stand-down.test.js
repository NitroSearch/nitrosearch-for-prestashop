/**
 * Copyright (c) WebDeviAnt Studios.
 *
 * This source file is subject to the Academic Free License 3.0 (AFL-3.0)
 * that is bundled with this package in the file LICENSE.
 * It is also available through the world-wide-web at
 * https://opensource.org/licenses/AFL-3.0
 */

/*
 * Runs views/js/stand-down.js against a minimal fake storefront.
 *
 *   node tests/js/stand-down.test.js
 *
 * WHY THIS EXISTS. The stand-down shipped in 1.0 for the classic theme and
 * nothing ever ran it. On Hummingbird, PrestaShop 9's default theme, it did
 * nothing at all. It armed on `#search_widget`, which Hummingbird does not
 * have, and it only knew how to destroy a jQuery autocomplete, which
 * Hummingbird does not use. So the theme kept POSTing every query to the
 * shop, and on a phone its list sat above ours. These tests pin both halves:
 * what is intercepted, and everything that must not be.
 */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'views', 'js', 'stand-down.js'), 'utf8');
const BASE = 'http://shop.test/en/';
const SUGGEST = 'http://shop.test/en/search';

// An element inside the given containers; closest() checks a selector list
// against them, so a stand-down that looks in the wrong place does not arm.
function el(containers) {
  return {
    closest(selector) {
      return selector.split(',').map((s) => s.trim()).some((s) => containers.includes(s)) ? {} : null;
    },
  };
}

function page({ hummingbird = true, jQuery = null } = {}) {
  const listeners = {};
  const timers = [];
  const network = [];
  const state = { host: null };
  const hidden = new Set();
  const results = { innerHTML: '<a href="/en/mug">theme result</a>' };
  const dropdown = { classList: { add: (c) => hidden.add(c), contains: (c) => hidden.has(c) } };
  // Relative on purpose: the theme passes this attribute to fetch verbatim.
  const widget = { getAttribute: (n) => (n === 'data-search-controller-url' ? '/en/search' : null) };

  const document = {
    querySelector(sel) {
      if (sel === '.nitrosearch-host') return state.host;
      if (sel === '.js-search-widget[data-search-controller-url]') return hummingbird ? widget : null;
      throw new Error('unexpected selector ' + sel);
    },
    querySelectorAll(sel) {
      if (sel === '.js-search-widget .js-search-results') return hummingbird ? [results] : [];
      if (sel === '.js-search-widget .js-search-dropdown') return hummingbird ? [dropdown] : [];
      throw new Error('unexpected selector ' + sel);
    },
    createElement(tag) {
      assert.equal(tag, 'a');
      let href = '';
      return {
        set href(v) { href = new URL(v, BASE).href; },
        get href() { return href; },
      };
    },
    addEventListener(type, fn) {
      (listeners[type] = listeners[type] || []).push(fn);
    },
  };
  const window = {
    fetch(resource, init) {
      network.push({ resource, init });
      return Promise.resolve('NETWORK');
    },
    Response,
    FormData,
    jQuery,
  };

  vm.runInNewContext(SRC, { window, document, setTimeout: (fn) => timers.push(fn) });

  return {
    window,
    network,
    results,
    dropdown,
    mount() { state.host = {}; },
    fire(type, target) { (listeners[type] || []).forEach((fn) => fn({ target })); },
    tick() { const due = timers.splice(0); due.forEach((fn) => fn()); return due.length; },
  };
}

function form(fields) {
  const f = new FormData();
  Object.keys(fields).forEach((k) => f.append(k, fields[k]));
  return f;
}
const themeAsk = () => ({ method: 'POST', body: form({ s: 'mug', resultsPerPage: '10' }) });

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('before our panel mounts, the theme suggestion request reaches the shop', async () => {
  const p = page();
  assert.equal(await p.window.fetch('/en/search', themeAsk()), 'NETWORK');
  assert.equal(p.network.length, 1);
});

test('once our panel is mounted, the theme suggestion request is answered with no products', async () => {
  const p = page();
  p.mount();
  const res = await p.window.fetch('/en/search', themeAsk());
  assert.deepEqual(await res.json(), { products: [] });
  assert.equal(p.network.length, 0, 'it must not reach the shop');
});

test('the match survives the URL arriving absolute, or as a URL object', async () => {
  const p = page();
  p.mount();
  await p.window.fetch(SUGGEST, themeAsk());
  await p.window.fetch(new URL(SUGGEST), themeAsk());
  assert.equal(p.network.length, 0);
});

test('once mounted, every other request still reaches the shop', async () => {
  const p = page();
  p.mount();
  const others = [
    [SUGGEST, undefined],
    [SUGGEST, { method: 'GET' }],
    [SUGGEST, { method: 'POST', body: form({ s: 'mug' }) }],
    [SUGGEST, { method: 'POST', body: JSON.stringify({ s: 'mug', resultsPerPage: 10 }) }],
    ['http://shop.test/en/cart', { method: 'POST', body: form({ action: 'update', resultsPerPage: '10' }) }],
    ['http://other.test/en/search', themeAsk()],
  ];
  for (const [resource, init] of others) {
    assert.equal(await p.window.fetch(resource, init), 'NETWORK', JSON.stringify(resource));
  }
  assert.equal(p.network.length, others.length);
});

test('a shop without Hummingbird markup is never intercepted', async () => {
  const p = page({ hummingbird: false });
  p.mount();
  assert.equal(await p.window.fetch(SUGGEST, themeAsk()), 'NETWORK');
});

test('a check that throws lets the request through', async () => {
  const p = page();
  p.mount();
  const hostile = { get method() { throw new Error('odd init'); } };
  assert.equal(await p.window.fetch(SUGGEST, hostile), 'NETWORK');
});

test('focusing the Hummingbird search box arms the stand-down: its list is emptied and hidden', () => {
  const p = page();
  p.fire('focusin', el(['.js-search-widget']));
  assert.equal(p.tick(), 1, 'it polls while our panel is not there yet');
  p.mount();
  p.tick();
  assert.equal(p.results.innerHTML, '');
  assert.ok(p.dropdown.classList.contains('d-none'));
});

test('if our panel never mounts, the theme is left alone and the poll stops', () => {
  const p = page();
  p.fire('focusin', el(['.js-search-widget']));
  let rounds = 0;
  while (p.tick() && rounds < 200) rounds++;
  assert.ok(rounds <= 51, `polled ${rounds} times`);
  assert.notEqual(p.results.innerHTML, '');
  assert.ok(!p.dropdown.classList.contains('d-none'));
});

test('focus elsewhere on the page does not arm it', () => {
  const p = page();
  p.fire('focusin', el(['.newsletter']));
  assert.equal(p.tick(), 0);
});

test('the classic theme still gets its jQuery autocomplete destroyed', () => {
  const calls = [];
  const jQuery = (sel) => ({ length: 1, psBlockSearchAutocomplete: (arg) => calls.push([sel, arg]) });
  const p = page({ hummingbird: false, jQuery });
  p.mount();
  p.fire('focusin', el(['#search_widget']));
  assert.deepEqual(calls, [['#search_widget input[type=text]', 'destroy']]);
});

test('the script can be inlined: it never closes its own <script> block', () => {
  assert.ok(!/<\/script/i.test(SRC));
});

(async () => {
  if (!tests.length) {
    console.error('no tests defined — this runner is not testing anything');
    process.exit(1);
  }
  let failed = 0;
  for (const t of tests) {
    try {
      await t.fn();
      console.log('  ok    ' + t.name);
    } catch (e) {
      failed++;
      console.log('  FAIL  ' + t.name + '\n        ' + String(e.message).split('\n')[0]);
    }
  }
  console.log(`${tests.length - failed}/${tests.length} passed`);
  process.exit(failed ? 1 : 0);
})();
