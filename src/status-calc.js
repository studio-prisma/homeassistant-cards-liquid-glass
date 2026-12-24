/** Data shaping for lg-status, without DOM: areas, groups, 24-hour band, daily bars. */

export const STATUS_LEVELS = ['ok', 'wait', 'warn', 'bad'];
const LIVE_LEVELS = ['ok', 'warn', 'bad'];
const STATUS_HOUR = 3600 * 1000;

const str = (value) => (typeof value === 'string' || typeof value === 'number' ? String(value) : '');

/** State of an area sensor -> ok | warn | bad | none. */
export function areaLevel(stateObj) {
  return stateObj && LIVE_LEVELS.includes(stateObj.state) ? stateObj.state : 'none';
}

/** Rows from the `rows` attribute; anything malformed is dropped. */
export function readRows(attributes) {
  const rows = attributes && Array.isArray(attributes.rows) ? attributes.rows : [];
  return rows
    .filter((row) => row && typeof row === 'object' && str(row.title))
    .slice(0, 30)
    .map((row, index) => ({
      id: str(row.id) || String(index),
      level: STATUS_LEVELS.includes(row.state) ? row.state : 'none',
      title: str(row.title),
      text: str(row.text),
      next: str(row.next),
      facts: (Array.isArray(row.facts) ? row.facts : []).filter((fact) => Array.isArray(fact) && fact.length >= 2).slice(0, 20).map((fact) => [str(fact[0]), str(fact[1])]),
    }));
}

/**
 * Sort the rows of all areas into groups.
 * Rows of an area that no longer reports keep their text but lose their verdict.
 */
export function groupRows(areas, offline) {
  const keys = { bad: 'now', warn: 'soon', wait: 'watching', ok: offline ? 'responding' : 'fine', none: 'last_known' };
  const order = ['now', 'soon', 'responding', 'watching', 'fine', 'last_known'];
  const groups = new Map(order.map((key) => [key, []]));
  for (const area of areas) {
    for (const row of area.rows) {
      const level = area.level === 'none' ? 'none' : row.level;
      groups.get(keys[level]).push({ ...row, level, area: area.key, stand: area.stand, key: `${area.key}/${row.id}` });
    }
  }
  return order.map((key) => ({ key, rows: groups.get(key) })).filter((group) => group.rows.length);
}

/** One verdict per hour for the last `hours`: the worst state wins, the last one carries on. */
export function hourBand(points, now, hours = 24) {
  const rank = { ok: 0, none: 1, warn: 2, bad: 3 }; // a gap outranks a good hour, trouble outranks a gap
  const start = now - hours * STATUS_HOUR;
  const list = (points || []).filter((point) => Number.isFinite(point.t) && point.t <= now).sort((a, b) => a.t - b.t);
  const out = [];
  let carried;
  let index = 0;
  while (index < list.length && list[index].t <= start) {
    carried = list[index].level;
    index += 1;
  }
  for (let slot = 0; slot < hours; slot += 1) {
    const end = start + (slot + 1) * STATUS_HOUR;
    let worst = carried;
    while (index < list.length && (list[index].t < end || slot === hours - 1)) {
      carried = list[index].level;
      if (worst === undefined || rank[carried] > rank[worst]) worst = carried;
      index += 1;
    }
    out.push(worst || 'none');
  }
  return out;
}

/**
 * The moment just before the entity stopped reporting, or undefined.
 * The short history leaves out changes of attributes alone, so the start of the
 * last good period would be outdated; its end is what the page last showed.
 */
export function lastUsable(points, until) {
  const list = [...(points || [])].sort((a, b) => a.t - b.t);
  const index = list.findLastIndex((point) => point.level !== 'none');
  if (index < 0) return undefined;
  const end = index + 1 < list.length ? list[index + 1].t : until;
  return Math.max(list[index].t, end - 2);
}

/** Statistics rows -> bars for the last `days` days; all charts share `max`. */
export function dayBars(rows, days = 7) {
  return (rows || [])
    .map((row) => ({ t: typeof row.start === 'number' ? row.start : Date.parse(row.start), value: Number(row.mean ?? row.change ?? row.state) }))
    .filter((bar) => Number.isFinite(bar.t) && Number.isFinite(bar.value))
    .sort((a, b) => a.t - b.t)
    .slice(-days);
}

/** Only https addresses and paths of this Home Assistant may become a link. */
export function safeLink(url) {
  if (typeof url !== 'string') return undefined;
  if (url.startsWith('/') && !url.startsWith('//') && !url.startsWith('/\\')) return { href: url, external: false };
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? { href: parsed.href, external: true } : undefined;
  } catch (err) {
    return undefined;
  }
}
