import { SVG_NS, h, t, locale, navigate, formatNumber, formatTimestamp, isUsable, requireList } from './core.js';
import { createEditor } from './editor.js';
import { LgBase } from './base.js';
import { areaLevel, readRows, groupRows, hourBand, lastUsable, dayBars, safeLink } from './status-calc.js';

/**
 * Status page of a system: one sentence, a strip of areas with their last
 * 24 hours, a list sorted by urgency, and the details of the selected row.
 * Every area is one entity: state ok | warn | bad, attributes `value` and `rows`.
 * Read only: the card never calls a service.
 */

const STATUS_REFRESH_MS = 10 * 60 * 1000;
const STATUS_RETRY_MS = 30 * 1000;
const BAR_H = 72;

const STATUS_ICONS = {
  ok: 'M3 8.4l3.2 3.2L13 4.8',
  bad: 'M8 2.2l6.2 11H1.8zM8 6.4v3M8 11.3v.1',
  warn: 'M8 2a6 6 0 1 0 0 12a6 6 0 1 0 0-12M8 5v3.6M8 11v.1',
  wait: 'M8 2a6 6 0 1 0 0 12a6 6 0 1 0 0-12M8 5v3.2l2 1.4',
  none: 'M4 8h8',
};

export const STATUS_CSS = `
  .page { container-type: inline-size; --ok: #5fd39a; --warn: #ffa45c; --bad: #ff7383; --blue: #a9cfff; --dim: rgba(242, 244, 248, 0.74); --quiet: rgba(242, 244, 248, 0.64); --rule: rgba(255, 255, 255, 0.09); font-size: 14px; line-height: 1.4; font-variant-numeric: tabular-nums; }
  .page button { background: none; border: 0; padding: 0; text-align: left; cursor: pointer; }
  .page button:focus-visible { outline-offset: -2px; }
  .wrap { max-width: 1500px; margin: 0 auto; display: flex; flex-direction: column; gap: 20px; }
  h1 { margin: 0; font-size: 32px; font-weight: 600; letter-spacing: -0.02em; line-height: 1.15; text-wrap: balance; overflow-wrap: anywhere; }
  .sub { margin: 6px 0 0; color: var(--dim); }
  header { display: flex; align-items: flex-end; justify-content: space-between; gap: 20px; }
  .open { display: inline-flex; align-items: center; height: 44px; padding: 0 18px; border-radius: 14px; border: 1px solid rgba(255, 255, 255, 0.14); background: rgba(255, 255, 255, 0.08); color: var(--lg-text); font-weight: 600; text-decoration: none; white-space: nowrap; }
  .panel { border-radius: 24px; overflow: hidden; }
  .strip { display: grid; grid-template-columns: repeat(var(--areas), minmax(0, 1fr)); }
  .strip button { padding: 16px 16px 14px; border-left: 1px solid var(--rule); min-width: 0; display: flex; flex-direction: column; gap: 3px; }
  .strip button:first-child { border-left: 0; }
  @media (hover: hover) { .strip button:hover, .row:hover { background: rgba(255, 255, 255, 0.05); } }
  .strip button.on, .row.on { background: rgba(122, 184, 255, 0.15); }
  .a1 { display: flex; align-items: center; gap: 7px; color: var(--dim); font-size: 13px; white-space: nowrap; }
  .a2 { max-width: 100%; font-size: 15px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .band { display: flex; gap: 1.5px; height: 14px; margin-top: 8px; align-self: stretch; }
  .band i { flex: 1 1 0; border-radius: 1.5px; background: currentColor; }
  .band .ok { opacity: 0.55; } .band .none { opacity: 0.3; }
  .i { width: 16px; height: 16px; flex: none; display: block; }
  .ok { color: var(--ok); } .warn { color: var(--warn); } .bad { color: var(--bad); } .wait { color: var(--blue); } .none { color: var(--quiet); }
  .split { display: grid; grid-template-columns: minmax(0, 1fr) 400px; }
  .list { padding: 8px 0 14px; min-width: 0; }
  .gh { display: flex; justify-content: space-between; gap: 12px; margin: 0; padding: 14px 22px 6px; font-size: 13px; font-weight: 600; letter-spacing: 0; color: var(--dim); }
  .gh button { color: var(--blue); font-weight: 600; }
  .row { display: grid; grid-template-columns: 18px minmax(0, 1fr) auto; align-items: center; gap: 0 12px; width: 100%; min-height: 54px; }
  .page .row { padding: 8px 22px; }
  .rt { display: block; font-weight: 600; font-size: 15px; overflow-wrap: anywhere; }
  .rm { display: block; color: var(--dim); font-size: 13px; overflow-wrap: anywhere; }
  .rg { color: var(--quiet); font-size: 12px; white-space: nowrap; }
  .empty { margin: 0; padding: 18px 22px; color: var(--dim); }
  .det { border-left: 1px solid var(--rule); padding: 22px 24px 26px; display: flex; flex-direction: column; gap: 18px; min-width: 0; }
  .det h2 { font-size: 20px; letter-spacing: -0.01em; line-height: 1.25; overflow-wrap: anywhere; }
  .det h3 { margin: 0 0 6px; font-size: 13px; font-weight: 600; color: var(--dim); }
  .det p { margin: 0; color: var(--dim); overflow-wrap: anywhere; }
  .det .lead { margin-top: 4px; }
  .det .next { color: var(--lg-text); }
  .st { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; }
  .st .sd { margin-left: auto; color: var(--quiet); font-weight: 400; }
  dl { margin: 0; display: flex; flex-direction: column; }
  dl div { display: flex; justify-content: space-between; gap: 16px; padding: 8px 0; border-top: 1px solid var(--rule); }
  dl div:first-child { border-top: 0; padding-top: 0; }
  dt { color: var(--dim); min-width: 0; overflow-wrap: anywhere; }
  dd { margin: 0; font-weight: 500; text-align: right; min-width: 0; overflow-wrap: anywhere; }
  .bars { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 8px; align-items: end; }
  .bars div { display: flex; flex-direction: column; align-items: center; gap: 4px; font-size: 12px; color: var(--dim); }
  .bars i { display: block; width: 100%; border-radius: 5px; background: rgba(122, 184, 255, 0.55); }
  .page .back { display: none; }
  @container (max-width: 1100px) {
    .strip { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .strip button { border-top: 1px solid var(--rule); margin-top: -1px; }
    .strip button:nth-child(4n + 1) { border-left: 0; }
    .split { grid-template-columns: minmax(0, 1fr) 340px; }
  }
  @container (max-width: 760px) {
    .wrap { gap: 16px; }
    h1 { font-size: 25px; }
    header { flex-direction: column; align-items: flex-start; gap: 14px; }
    .strip { display: flex; overflow-x: auto; scrollbar-width: none; }
    .strip button { flex: 0 0 142px; border-top: 0; margin-top: 0; }
    .strip button:nth-child(4n + 1) { border-left: 1px solid var(--rule); }
    .strip button:first-child { border-left: 0; }
    .split { display: block; }
    .det { display: none; border-left: 0; padding: 8px 18px 24px; }
    .page .row { padding: 10px 18px; min-height: 60px; }
    .row.on { background: none; }
    .rg { display: none; }
    .gh { padding: 14px 18px 6px; }
    .gh button { min-height: 44px; margin: -12px 0; }
    .opened .det { display: flex; }
    .opened .list, .opened .strip, .opened header { display: none; }
    .page .back { display: flex; align-items: center; align-self: flex-start; height: 44px; margin-left: -10px; padding: 0 10px; border-radius: 10px; color: var(--blue); font-weight: 600; }
  }
`;

function statusIcon(level, label) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', `i ${level}`);
  svg.setAttribute('viewBox', '0 0 16 16');
  if (label) {
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', label);
  } else svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  const attributes = { d: STATUS_ICONS[level], fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
  for (const [key, value] of Object.entries(attributes)) path.setAttribute(key, value);
  svg.append(path);
  return svg;
}

const sentence = (text) => (/[.!?…]$/.test(text) ? text : `${text}.`);

export class LgStatus extends LgBase {
  static getStubConfig() {
    return { areas: [] };
  }

  static getConfigElement() {
    return createEditor('lg-status');
  }

  setConfig(config) {
    if (!config || typeof config !== 'object') throw new Error('Invalid configuration');
    const areas = requireList(config.areas, 'areas');
    for (const area of areas) if (!area || typeof area.entity !== 'string') throw new Error('Every area needs an entity');
    const charts = requireList(config.charts, 'charts');
    for (const chart of charts) if (!chart || typeof chart.entity !== 'string' || typeof chart.row !== 'string') throw new Error('Every chart needs an entity and a row');
    if (config.link !== undefined && !safeLink(config.link)) throw new Error('link must be a path or an https address');
    this._history = {};
    this._bars = {};
    this._last = {};
    this._loaded = 0;
    this._lastTried = 0;
    this._version = 0;
    this._filter = undefined;
    this._selected = undefined;
    this._opened = false;
    this._setConfig({ ...config, areas, charts });
  }

  getCardSize() {
    return 12;
  }

  getGridOptions() {
    return { columns: 'full', rows: 'auto', min_columns: 6 };
  }

  get tick() {
    return 60000;
  }

  _changed() {
    this._version += 1;
    this._update();
  }

  /** Read over the authenticated websocket: states of the last day, daily means of the last week. */
  _load() {
    const hass = this._hass;
    if (typeof hass.callWS !== 'function' || Date.now() - this._loaded < STATUS_REFRESH_MS) return;
    this._loaded = Date.now();
    const config = this._config;
    const now = new Date();
    const retry = () => {
      this._loaded = Math.min(this._loaded, Date.now() - STATUS_REFRESH_MS + STATUS_RETRY_MS);
    };
    const ids = config.areas.map((area) => area.entity);
    if (ids.length) {
      hass
        .callWS({ type: 'history/history_during_period', start_time: new Date(now.getTime() - 24 * 3600 * 1000).toISOString(), end_time: now.toISOString(), entity_ids: ids, minimal_response: true, no_attributes: true, significant_changes_only: false })
        .then((result) => {
          if (this._config !== config) return;
          this._history = {};
          for (const id of ids) this._history[id] = ((result && result[id]) || []).map((entry) => ({ t: Number(entry.lu || entry.lc) * 1000, level: areaLevel({ state: entry.s }) }));
          this._changed();
        })
        .catch(retry);
    }
    const chartIds = config.charts.map((chart) => chart.entity);
    if (chartIds.length) {
      const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
      hass
        .callWS({ type: 'recorder/statistics_during_period', start_time: from.toISOString(), end_time: now.toISOString(), statistic_ids: chartIds, period: 'day', types: ['mean', 'change'] })
        .then((result) => {
          if (this._config !== config) return;
          this._bars = {};
          for (const id of chartIds) this._bars[id] = dayBars(result && result[id]);
          this._changed();
        })
        .catch(retry);
    }
  }

  /** An unavailable entity has no attributes; fetch the ones it had when it last reported. */
  _loadLast() {
    const hass = this._hass;
    if (typeof hass.callWS !== 'function' || Date.now() - this._lastTried < STATUS_RETRY_MS) return;
    const wanted = this._config.areas.map((area) => area.entity).filter((id) => !isUsable(hass.states[id]) && !this._last[id] && lastUsable(this._history[id], Date.now()) !== undefined);
    if (!wanted.length) return;
    this._lastTried = Date.now();
    const config = this._config;
    for (const id of wanted) {
      const stateObj = hass.states[id];
      const at = lastUsable(this._history[id], (stateObj && Date.parse(stateObj.last_changed)) || Date.now());
      hass
        .callWS({ type: 'history/history_during_period', start_time: new Date(at + 1).toISOString(), end_time: new Date(at + 2).toISOString(), entity_ids: [id], include_start_time_state: true, minimal_response: false, no_attributes: false })
        .then((result) => {
          const entry = ((result && result[id]) || [])[0];
          if (this._config !== config || !entry || !entry.a) return;
          this._last[id] = entry.a;
          this._changed();
        })
        .catch(() => undefined);
    }
  }

  _signature() {
    this._load();
    this._loadLast();
    const states = this._hass.states;
    const watch = [...this._config.areas.map((area) => area.entity), this._config.source, this._config.updated];
    const parts = watch.map((id) => {
      const stateObj = id && states[id];
      return stateObj ? `${stateObj.state}@${stateObj.last_updated}` : '-';
    });
    const hour = Math.floor(Date.now() / 3600000);
    return [...parts, this._version, this._filter, this._selected, this._opened, hour].join('|');
  }

  _areas() {
    const hass = this._hass;
    const updated = this._config.updated && hass.states[this._config.updated];
    if (isUsable(updated)) this._lastStand = formatTimestamp(hass, updated.state) || '';
    return this._config.areas.map((area) => {
      const stateObj = hass.states[area.entity];
      const live = isUsable(stateObj);
      if (live) this._last[area.entity] = stateObj.attributes;
      const attributes = (live ? stateObj.attributes : this._last[area.entity]) || {};
      const level = areaLevel(stateObj);
      return {
        key: area.entity,
        name: area.name || (stateObj && stateObj.attributes.friendly_name) || area.entity,
        level,
        value: level !== 'none' && attributes.value !== undefined ? String(attributes.value) : t(hass, level === 'none' ? 'status_unknown' : `status_${level}`),
        rows: readRows(attributes),
        stand: attributes.live === true ? '' : this._lastStand || '',
        band: hourBand([...(this._history[area.entity] || []), { t: Date.now(), level }], Date.now()),
      };
    });
  }

  /** Headline and the line below it. */
  _summary(areas, groups, offline) {
    const hass = this._hass;
    const config = this._config;
    const count = (key) => (groups.find((group) => group.key === key) || { rows: [] }).rows.length;
    const stand = this._lastStand ? `${t(hass, 'status_as_of')} ${this._lastStand}` : '';
    const join = (...parts) => parts.filter(Boolean).join(' ');
    if (offline) {
      const since = formatTimestamp(hass, hass.states[config.source].last_changed);
      return [config.title_offline || t(hass, 'status_offline'), join(since && `${t(hass, 'status_since')} ${since}.`, t(hass, 'status_before'))];
    }
    const now = count('now');
    const soon = count('soon');
    if (now || soon) {
      const first = groups.find((group) => group.key === (now ? 'now' : 'soon')).rows[0];
      const parts = [now ? `${now} ${t(hass, 'status_n_now')}` : '', soon ? `${soon} ${t(hass, 'status_n_soon')}` : ''].filter(Boolean).join(', ');
      return [sentence(first.title), join(`${parts}.`, stand)];
    }
    // An area that is warn or bad without any row must not read as "all good".
    if (areas.some((area) => area.level === 'bad' || area.level === 'warn')) return [t(hass, 'status_attention'), stand];
    if (!areas.length || areas.some((area) => area.level === 'none')) return [t(hass, 'status_partial'), join(t(hass, 'status_partial_hint'), stand)];
    return [config.title || t(hass, 'status_all_good'), join(`${t(hass, 'status_all_checks')}.`, stand)];
  }

  _select(change) {
    Object.assign(this, change);
    this._update();
  }

  _strip(areas, groups) {
    const hass = this._hass;
    const strip = h('div', { class: 'panel glass strip', role: 'group', 'aria-label': t(hass, 'status_strip'), style: `--areas: ${Math.max(1, areas.length)}` });
    for (const area of areas) {
      const on = this._filter === area.key;
      const trouble = area.band.filter((level) => level === 'warn' || level === 'bad').length;
      const gaps = area.band.filter((level) => level === 'none').length;
      const summary = [trouble ? `${trouble} ${t(hass, 'status_h_trouble')}` : '', gaps ? `${gaps} ${t(hass, 'status_h_gap')}` : ''].filter(Boolean).join(', ') || t(hass, 'status_h_clear');
      const band = h('span', { class: 'band', role: 'img', 'aria-label': `${t(hass, 'status_24h')}: ${summary}`, title: `${t(hass, 'status_24h')}: ${summary}` }, ...area.band.map((level) => h('i', { class: level })));
      const button = h('button', { type: 'button', class: on ? 'on' : undefined, 'aria-pressed': String(on), 'data-key': `area:${area.key}` },
        h('span', { class: 'a1' }, statusIcon(area.level, t(hass, `status_l_${area.level}`)), area.name),
        h('span', { class: 'a2' }, area.value),
        band);
      button.addEventListener('click', () => {
        const first = groups.flatMap((group) => group.rows).find((row) => row.area === area.key);
        this._select(on ? { _filter: undefined } : { _filter: area.key, _selected: first ? first.key : this._selected });
      });
      strip.append(button);
    }
    return strip;
  }

  _list(groups, current) {
    const hass = this._hass;
    const list = h('section', { class: 'list', 'aria-label': t(hass, 'status_checks') });
    const all = () => {
      const button = h('button', { type: 'button', 'data-key': 'all' }, t(hass, 'status_all_areas'));
      button.addEventListener('click', () => this._select({ _filter: undefined }));
      return button;
    };
    if (!groups.length) {
      if (this._filter) list.append(h('div', { class: 'gh' }, h('span', null, ''), all()));
      list.append(h('p', { class: 'empty' }, t(hass, 'status_no_rows')));
    }
    groups.forEach((group, index) => {
      list.append(h('h2', { class: 'gh' }, h('span', null, t(hass, `status_g_${group.key}`)), this._filter && index === 0 ? all() : null));
      for (const row of group.rows) {
        const on = row === current;
        const button = h('button', { type: 'button', class: `row${on ? ' on' : ''}`, 'aria-current': on ? 'true' : undefined, 'data-key': `row:${row.key}` },
          statusIcon(row.level, t(hass, `status_l_${row.level}`)),
          h('span', null, h('span', { class: 'rt' }, row.title), row.text ? h('span', { class: 'rm' }, row.text) : null),
          h('span', { class: 'rg' }, row.stand));
        button.addEventListener('click', () => {
          this._focus = 'back';
          this._select({ _selected: row.key, _opened: true });
        });
        list.append(button);
      }
    });
    return list;
  }

  _charts(row) {
    const hass = this._hass;
    const charts = this._config.charts.filter((chart) => chart.row === row.id && (this._bars[chart.entity] || []).length);
    const max = Math.max(0, ...charts.flatMap((chart) => this._bars[chart.entity].map((bar) => bar.value)));
    if (!(max > 0)) return [];
    const thousands = max >= 10000;
    const digits = thousands || max < 100 ? 1 : 0;
    const weekday = new Intl.DateTimeFormat(locale(hass), { weekday: 'short', timeZone: hass.config && hass.config.time_zone });
    return charts.map((chart) => {
      const stateObj = hass.states[chart.entity];
      const name = chart.name || (stateObj && stateObj.attributes.friendly_name) || chart.entity;
      const bars = this._bars[chart.entity].map((bar) => h('div', null,
        h('span', null, formatNumber(hass, thousands ? bar.value / 1000 : bar.value, digits)),
        h('i', { style: `height: ${Math.max(3, Math.round((Math.max(0, bar.value) / max) * BAR_H))}px` }),
        h('span', null, weekday.format(new Date(bar.t)))));
      return h('div', null, h('h3', null, thousands ? `${name} (${t(hass, 'status_thousands')})` : name), h('div', { class: 'bars' }, ...bars));
    });
  }

  _details(row) {
    const hass = this._hass;
    const back = h('button', { type: 'button', class: 'back', 'data-key': 'back' }, `‹ ${t(hass, 'status_overview')}`);
    back.addEventListener('click', () => {
      this._focus = row ? `row:${row.key}` : undefined;
      this._select({ _opened: false });
    });
    const details = h('aside', { class: 'det', 'aria-label': t(hass, 'status_details') }, back);
    if (!row) return details;
    details.append(
      h('div', { class: `st ${row.level}` }, statusIcon(row.level), t(hass, `status_l_${row.level}`), row.stand ? h('span', { class: 'sd' }, `${t(hass, 'status_as_of')} ${row.stand}`) : null),
      h('div', null, h('h2', null, row.title), row.text ? h('p', { class: 'lead' }, row.text) : null),
    );
    if (row.next) details.append(h('div', null, h('h3', null, t(hass, 'status_next')), h('p', { class: 'next' }, row.next)));
    details.append(...this._charts(row));
    if (row.facts.length) details.append(h('dl', null, ...row.facts.map(([key, value]) => h('div', null, h('dt', null, key), h('dd', null, value)))));
    return details;
  }

  _link() {
    const link = this._config.link && safeLink(this._config.link);
    if (!link) return null;
    const anchor = h('a', { class: 'open press', href: link.href, target: link.external ? '_blank' : undefined, rel: link.external ? 'noopener noreferrer' : undefined, 'data-key': 'link' }, this._config.link_label || t(this._hass, 'status_open'));
    if (!link.external) {
      anchor.addEventListener('click', (event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        navigate(link.href);
      });
    }
    return anchor;
  }

  _render() {
    const hass = this._hass;
    const source = this._config.source && hass.states[this._config.source];
    const offline = Boolean(this._config.source) && Boolean(source) && source.state !== 'on';
    const areas = this._areas();
    const groups = groupRows(areas, offline);
    const [title, sub] = this._summary(areas, groups, offline);
    if (offline) {
      const name = this._config.source_name || source.attributes.friendly_name || this._config.source;
      const row = { id: 'offline', key: 'offline', level: 'bad', title: `${t(hass, 'status_no_connection')} ${name}`, text: '', next: this._config.offline_hint || '', facts: this._lastStand ? [[t(hass, 'status_last_answer'), this._lastStand]] : [], stand: '' };
      const now = groups.find((group) => group.key === 'now');
      if (now) now.rows.unshift(row);
      else groups.unshift({ key: 'now', rows: [row] });
    }
    const shown = this._filter ? groups.map((group) => ({ ...group, rows: group.rows.filter((row) => row.area === this._filter) })).filter((group) => group.rows.length) : groups;
    const rows = shown.flatMap((group) => group.rows);
    const chartRows = new Set(this._config.charts.map((chart) => chart.row));
    const urgent = rows.find((row) => row.level === 'bad') || rows.find((row) => row.level === 'warn');
    const current = rows.find((row) => row.key === this._selected) || urgent || rows.find((row) => chartRows.has(row.id)) || rows[0];

    // Rendering replaces the nodes: keep the keyboard focus and the scroll position of the strip.
    const active = this.shadowRoot.activeElement;
    const focus = this._focus || (active && active.getAttribute('data-key'));
    const wanted = this._focus;
    this._focus = undefined;
    const before = this.shadowRoot.querySelector('.strip');
    const scroll = before ? before.scrollLeft : this._scroll || 0;

    const strip = this._strip(areas, groups);
    this._mount(STATUS_CSS, h('div', { class: 'page' }, h('div', { class: `wrap${this._opened ? ' opened' : ''}` },
      h('header', null, h('div', null, h('h1', null, title), h('p', { class: 'sub' }, sub)), this._link()),
      strip,
      h('div', { class: 'panel glass split' }, this._list(shown, current), this._details(current)))));
    strip.scrollLeft = scroll;
    if (focus) {
      const target = [...this.shadowRoot.querySelectorAll('[data-key]')].find((node) => node.getAttribute('data-key') === focus);
      // On wide screens "back" is hidden and cannot take the focus: stay on the row.
      const visible = target && target.getClientRects().length ? target : wanted === 'back' && this.shadowRoot.querySelector('.row.on');
      if (visible) visible.focus({ preventScroll: wanted === undefined || wanted === 'back' });
      if (wanted === 'back' && visible === target && this.getBoundingClientRect().top < 0) this.scrollIntoView({ block: 'start' });
    }
  }
}
