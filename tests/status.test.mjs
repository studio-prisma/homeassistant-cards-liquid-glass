import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { areaLevel, readRows, groupRows, hourBand, lastUsable, dayBars, safeLink } from '../src/status-calc.js';

const code = readFileSync(new URL('../dist/liquid-glass-cards.js', import.meta.url), 'utf8');
const H = 3600e3;
const NOW = 1000 * H;
const HOSTILE = '<img src=x onerror="window.__pwned = true">';
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

const windows = [];
test.after(() => windows.forEach((window) => window.close()));

test('only the known states count, everything else is unknown', () => {
  assert.deepEqual(['ok', 'warn', 'bad', 'unknown', 'unavailable', 'on', 'none'].map((state) => areaLevel({ state })), ['ok', 'warn', 'bad', 'none', 'none', 'none', 'none']);
  assert.equal(areaLevel(undefined), 'none');
});

test('malformed rows are dropped or defused', () => {
  assert.deepEqual(readRows(undefined), []);
  assert.deepEqual(readRows({ rows: 'x' }), []);
  const rows = readRows({ rows: [null, 5, {}, { title: 'A', state: 'evil', facts: 'x' }, { id: 7, title: 'B', state: 'ok', facts: [['k', 1], ['only'], null] }] });
  assert.deepEqual(rows.map((row) => [row.id, row.level, row.facts]), [['0', 'none', []], ['7', 'ok', [['k', '1']]]]);
});

test('rows are grouped by urgency, silent areas keep text but lose their verdict', () => {
  const row = (id, level) => ({ id, level, title: id, facts: [] });
  const areas = [{ key: 'a', level: 'bad', rows: [row('1', 'ok'), row('2', 'bad'), row('3', 'wait')] }, { key: 'b', level: 'warn', rows: [row('1', 'warn')] }, { key: 'c', level: 'none', rows: [row('1', 'ok')] }];
  const shape = (offline) => groupRows(areas, offline).map((group) => `${group.key}:${group.rows.map((r) => r.key).join(',')}`);
  assert.deepEqual(shape(false), ['now:a/2', 'soon:b/1', 'watching:a/3', 'fine:a/1', 'last_known:c/1']);
  assert.deepEqual(shape(true), ['now:a/2', 'soon:b/1', 'responding:a/1', 'watching:a/3', 'last_known:c/1']);
});

test('hour band: worst state of the hour, carried on, gaps are visible', () => {
  const at = (hoursAgo, level) => ({ t: NOW - hoursAgo * H, level });
  assert.deepEqual(hourBand([], NOW, 3), ['none', 'none', 'none']);
  assert.deepEqual(hourBand([at(30, 'ok')], NOW, 3), ['ok', 'ok', 'ok']);
  assert.deepEqual(hourBand([at(30, 'ok'), at(1.9, 'bad'), at(1.8, 'ok')], NOW, 4), ['ok', 'ok', 'bad', 'ok']);
  assert.deepEqual(hourBand([at(30, 'ok'), at(1.9, 'none'), at(1.8, 'ok')], NOW, 4), ['ok', 'ok', 'none', 'ok']);
  assert.deepEqual(hourBand([at(30, 'ok'), at(1.9, 'none'), at(1.8, 'bad'), at(1.7, 'ok')], NOW, 4), ['ok', 'ok', 'bad', 'ok']);
  assert.deepEqual(hourBand([at(1.5, 'ok')], NOW, 4), ['none', 'none', 'ok', 'ok']);
  assert.deepEqual(hourBand([at(5, 'ok'), at(0, 'bad')], NOW, 2), ['ok', 'bad']);
});

test('helpers: last usable time, daily bars, links', () => {
  assert.equal(lastUsable([{ t: 90, level: 'none' }, { t: 10, level: 'ok' }, { t: 95, level: 'none' }], 200), 88);
  assert.equal(lastUsable([{ t: 10, level: 'ok' }], 200), 198);
  assert.equal(lastUsable([{ t: 10, level: 'none' }], 200), undefined);
  assert.equal(lastUsable([]), undefined);
  assert.deepEqual(dayBars([{ start: 2, mean: 5 }, { start: 1, mean: null, change: 3 }, { start: 3, mean: 'x' }]), [{ t: 1, value: 3 }, { t: 2, value: 5 }]);
  assert.equal(safeLink('https://a.example/x').external, true);
  assert.deepEqual(safeLink('/dash/a'), { href: '/dash/a', external: false });
  for (const bad of ['javascript:alert(1)', 'http://a.example', '//a.example', '/\\a.example', 'https://u:p@a.example', '', undefined, 'data:text/html,x']) assert.equal(safeLink(bad), undefined, String(bad));
});

function setup(change = {}) {
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://homeassistant.test/dash/x', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  windows.push(window);
  window.console.info = () => undefined;
  window.eval(code);
  const stamp = new Date().toISOString();
  const area = (state, rows, extra) => ({ state, last_updated: stamp, last_changed: stamp, attributes: { value: state === 'ok' ? 'Fine' : '1 open', rows, ...extra } });
  const states = {
    'binary_sensor.server_online': { state: 'on', last_updated: stamp, last_changed: stamp, attributes: { friendly_name: 'Server' } },
    'sensor.server_checked': { state: stamp, last_updated: stamp, attributes: { device_class: 'timestamp' } },
    'sensor.area_alarm': area('ok', [{ id: 'mail', state: 'ok', title: 'Mail works', text: 'sent today', facts: [['Open', '0']] }]),
    'sensor.area_dns': area('ok', [{ id: 'filter', state: 'ok', title: HOSTILE, facts: [[HOSTILE, HOSTILE]] }, { id: 'hint', state: 'wait', title: 'Later', next: 'Do it later' }]),
    ...change,
  };
  const calls = [];
  const hass = {
    locale: { language: 'en' }, config: { time_zone: 'Europe/Berlin' }, states, formatEntityState: (s) => s.state,
    callService: () => assert.fail('the card must not call services'),
    callWS: (message) => {
      calls.push(message);
      if (message.type.startsWith('recorder/')) return Promise.resolve({ 'sensor.queries': [{ start: Date.now() - 2 * 864e5, mean: 20000 }, { start: Date.now() - 864e5, mean: 40000 }] });
      if (message.include_start_time_state) return Promise.resolve({ [message.entity_ids[0]]: [{ s: 'ok', lu: 1, a: { value: 'Fine', rows: [{ id: 'mail', state: 'ok', title: 'Mail worked' }] } }] });
      return Promise.resolve(Object.fromEntries(message.entity_ids.map((id) => [id, [{ s: 'ok', lu: (Date.now() - 90000e3) / 1000 }]])));
    },
  };
  const el = window.document.createElement('lg-status');
  el.setConfig({ source: 'binary_sensor.server_online', updated: 'sensor.server_checked', link: 'https://server.example', areas: [{ entity: 'sensor.area_alarm', name: 'Alarm' }, { entity: 'sensor.area_dns', name: 'DNS' }], charts: [{ entity: 'sensor.queries', name: 'Queries', row: 'filter' }] });
  el.hass = hass;
  window.document.body.append(el);
  const $ = (selector) => el.shadowRoot.querySelector(selector);
  const $$ = (selector) => [...el.shadowRoot.querySelectorAll(selector)];
  return { window, el, hass, calls, area, $, $$, set: (next) => { el.hass = { ...hass, states: { ...states, ...next } }; } };
}

test('all good: sentence, groups, bars, and text never becomes markup', async () => {
  const { window, $, $$ } = setup();
  await settle();
  assert.equal($('h1').textContent, 'All good. Nothing to do.');
  assert.deepEqual($$('.gh').map((node) => node.textContent), ['Watching', 'In order']);
  assert.equal($('.det h2').textContent, HOSTILE); // the row with a chart is the calm default
  assert.deepEqual($$('.bars i').map((node) => node.style.height), ['36px', '72px']);
  assert.match($('.det h3').textContent, /Queries \(thousands\)/);
  assert.equal($$('.strip button')[0].querySelectorAll('.band .ok').length, 24);
  assert.equal($('img'), null);
  assert.equal(window.__pwned, undefined);
  assert.equal($('a.open').getAttribute('rel'), 'noopener noreferrer');
});

test('trouble leads the sentence and is selected', async () => {
  const { $, $$, set, area } = setup();
  await settle();
  set({ 'sensor.area_alarm': { ...area('bad', [{ id: 'x', state: 'bad', title: 'Tunnel is down', next: 'Check the router' }, { id: 'y', state: 'warn', title: 'Update waits' }]), last_updated: 'later' } });
  assert.equal($('h1').textContent, 'Tunnel is down.');
  assert.match($('.sub').textContent, /^1 urgent, 1 can wait\. As of/);
  assert.equal($('.row.on .rt').textContent, 'Tunnel is down');
  assert.equal($('.next').textContent, 'Check the router');
  assert.ok($$('.strip button')[0].querySelector('.band').lastChild.className === 'bad');
});

test('a silent or rowless area is never reported as all good', async () => {
  const silent = setup({ 'sensor.area_alarm': { state: 'unknown', last_updated: 'x', attributes: {} } });
  await settle();
  assert.equal(silent.$('h1').textContent, 'Not every check is up to date.');
  assert.equal(silent.$('.a2').textContent, 'Unknown');
  const missing = setup({ 'sensor.area_alarm': undefined });
  await settle();
  assert.equal(missing.$('h1').textContent, 'Not every check is up to date.');
  const rowless = setup({ 'sensor.area_alarm': { state: 'bad', last_updated: 'x', attributes: {} } });
  await settle();
  assert.equal(rowless.$('h1').textContent, 'Something needs attention.');
});

test('no answer: says so, keeps the last known rows from memory or history', async () => {
  const gone = { state: 'unavailable', last_updated: 'gone', attributes: {} };
  const off = { state: 'off', last_updated: 'gone', last_changed: new Date().toISOString(), attributes: { friendly_name: 'Server' } };
  const seen = setup();
  await settle();
  seen.set({ 'binary_sensor.server_online': off, 'sensor.area_alarm': gone, 'sensor.server_checked': gone });
  assert.equal(seen.$('h1').textContent, 'No answer.');
  assert.deepEqual(seen.$$('.gh').map((node) => node.textContent), ['Act now', 'Responding', 'Watching', 'Last known state']);
  assert.equal(seen.$('.row.on .rt').textContent, 'No connection to Server');
  assert.ok(seen.$$('.rt').some((node) => node.textContent === 'Mail works'));

  const fresh = setup({ 'binary_sensor.server_online': off, 'sensor.area_alarm': gone });
  await settle();
  await settle();
  assert.ok(fresh.$$('.rt').some((node) => node.textContent === 'Mail worked'));
  assert.equal(fresh.calls.filter((call) => call.include_start_time_state).length, 1);
});

test('filter by area, back to all, open and close the details', async () => {
  const { $, $$ } = setup();
  await settle();
  $$('.strip button')[0].click();
  assert.deepEqual($$('.rt').map((node) => node.textContent), ['Mail works']);
  assert.equal($$('.strip button')[0].getAttribute('aria-pressed'), 'true');
  $('.gh button').click();
  assert.equal($$('.row').length, 3);
  $$('.row')[1].click();
  assert.ok($('.wrap').classList.contains('opened'));
  $('.back').click();
  assert.ok(!$('.wrap').classList.contains('opened'));
});

test('history is read once, not on every state change', async () => {
  const { calls, set } = setup();
  await settle();
  const count = calls.length;
  for (let i = 0; i < 20; i += 1) set({ 'sensor.other': { state: String(i), attributes: {} } });
  await settle();
  assert.equal(calls.length, count);
});

test('invalid configuration is rejected', () => {
  const { window } = setup();
  const make = (config) => () => window.document.createElement('lg-status').setConfig(config);
  assert.throws(make({ areas: [{}] }), /area needs an entity/);
  assert.throws(make({ areas: 'x' }), /areas must be a list/);
  assert.throws(make({ charts: [{ entity: 'sensor.a' }] }), /chart needs/);
  assert.throws(make({ link: 'javascript:alert(1)' }), /link must be/);
});
