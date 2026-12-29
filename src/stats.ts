import type { Env } from './types.ts';

const DAY = 86_400_000;
export const RANGES: Record<string, number> = { '24h': 1, '7d': 7, '30d': 30, '90d': 90 };

export function window_(env: Env, range: string, now = Date.now()) {
  const days = RANGES[range] ?? 7;
  const offset = Number(env.TZ_OFFSET_MIN ?? 0) * 60_000;
  const step = days === 1 ? 3600_000 : DAY;
  const count = days === 1 ? 24 : days;
  // Bucket edges are aligned to local hours/days; the last bucket is the current, partial one.
  const end = (Math.floor((now + offset) / step) + 1) * step - offset;
  return { since: end - count * step, now, step, count, offset };
}

type Row = Record<string, unknown>;

const all = async (env: Env, sql: string, ...args: unknown[]) =>
  (await env.DB.prepare(sql).bind(...args).all<Row>()).results;

async function totals(env: Env, site: string, from: number, to: number) {
  const views = await env.DB.prepare(
    `SELECT COUNT(*) AS pageviews, COUNT(DISTINCT visitor) AS visitors, AVG(NULLIF(active_ms, 0)) AS page_ms,
       AVG(NULLIF(scroll, 0)) AS scroll, AVG(ttfb) AS ttfb, AVG(lcp) AS lcp, AVG(cls) AS cls
     FROM pageviews WHERE site = ? AND ts >= ? AND ts < ?`,
  ).bind(site, from, to).first<Row>();
  const sessions = await env.DB.prepare(
    `SELECT COUNT(*) AS sessions, AVG(active_ms) AS session_ms, AVG(pages) AS pages_per_session,
       AVG(CASE WHEN pages = 1 AND active_ms < 10000 THEN 100.0 ELSE 0 END) AS bounce
     FROM sessions WHERE site = ? AND started >= ? AND started < ?`,
  ).bind(site, from, to).first<Row>();
  return { ...views, ...sessions } as Row;
}

async function series(env: Env, site: string, w: ReturnType<typeof window_>) {
  const rows = await all(env,
    `SELECT CAST((ts - ?) / ? AS INTEGER) AS i, COUNT(*) AS pageviews, COUNT(DISTINCT visitor) AS visitors
     FROM pageviews WHERE site = ? AND ts >= ? GROUP BY i`, w.since, w.step, site, w.since);
  const byIndex = new Map(rows.map((r) => [Number(r.i), r]));
  return Array.from({ length: w.count }, (_, i) => ({
    t: w.since + i * w.step,
    pageviews: Number(byIndex.get(i)?.pageviews ?? 0),
    visitors: Number(byIndex.get(i)?.visitors ?? 0),
  }));
}

export async function overview(env: Env, range: string, now = Date.now()) {
  const w = window_(env, range, now);
  const sites = await all(env, 'SELECT id, name, domains FROM sites ORDER BY name');
  return Promise.all(sites.map(async (s) => ({
    ...s,
    totals: await totals(env, s.id as string, w.since, now + 1),
    series: await series(env, s.id as string, w),
  })));
}

export async function siteStats(env: Env, site: string, range: string, now = Date.now()) {
  const w = window_(env, range, now);
  const top = (col: string) => all(env,
    `SELECT ${col} AS key, COUNT(*) AS views, COUNT(DISTINCT visitor) AS visitors FROM pageviews
     WHERE site = ? AND ts >= ? AND ${col} IS NOT NULL AND ${col} != '' GROUP BY ${col}
     ORDER BY visitors DESC, views DESC LIMIT 15`, site, w.since);
  const bySession = (col: 'entry' | 'exit') => all(env,
    `SELECT ${col} AS key, COUNT(*) AS views FROM sessions WHERE site = ? AND started >= ?
     GROUP BY ${col} ORDER BY views DESC LIMIT 10`, site, w.since);

  const [cur, prev, chart, pages, refs, campaigns, countries, devices, browsers, oses, screens, langs,
    entries, exits, events, errors, flows, heatmap, live, journeys, history] = await Promise.all([
    totals(env, site, w.since, now + 1),
    totals(env, site, 2 * w.since - now, w.since),
    series(env, site, w),
    all(env, `SELECT path AS key, COUNT(*) AS views, COUNT(DISTINCT visitor) AS visitors,
       AVG(NULLIF(active_ms, 0)) AS ms, AVG(NULLIF(scroll, 0)) AS scroll
       FROM pageviews WHERE site = ? AND ts >= ? GROUP BY path ORDER BY views DESC LIMIT 20`, site, w.since),
    top('ref'),
    all(env, `SELECT utm_source || COALESCE(' / ' || utm_medium, '') || COALESCE(' / ' || utm_campaign, '') AS key,
       COUNT(*) AS views, COUNT(DISTINCT visitor) AS visitors FROM pageviews
       WHERE site = ? AND ts >= ? AND utm_source IS NOT NULL GROUP BY key ORDER BY visitors DESC LIMIT 10`, site, w.since),
    top('country'), top('device'), top('browser'), top('os'), top('screen'), top('lang'),
    bySession('entry'), bySession('exit'),
    all(env, `SELECT name, COALESCE(detail, '') AS detail, COUNT(*) AS count, COUNT(DISTINCT visitor) AS visitors
       FROM events WHERE site = ? AND ts >= ? AND name != 'error' GROUP BY name, detail ORDER BY count DESC LIMIT 30`,
      site, w.since),
    all(env, `SELECT detail AS key, path, COUNT(*) AS count, MAX(ts) AS last FROM events
       WHERE site = ? AND ts >= ? AND name = 'error' GROUP BY detail, path ORDER BY count DESC LIMIT 15`, site, w.since),
    all(env, `SELECT path || ' → ' || next AS key, COUNT(*) AS views FROM
       (SELECT path, LEAD(path) OVER (PARTITION BY session ORDER BY ts) AS next FROM pageviews WHERE site = ? AND ts >= ?)
       WHERE next IS NOT NULL AND next != path GROUP BY key ORDER BY views DESC LIMIT 15`, site, w.since),
    all(env, `SELECT CAST(strftime('%w', (ts + ?) / 1000, 'unixepoch') AS INTEGER) AS dow,
       CAST(strftime('%H', (ts + ?) / 1000, 'unixepoch') AS INTEGER) AS hour, COUNT(*) AS views
       FROM pageviews WHERE site = ? AND ts >= ? GROUP BY dow, hour`, w.offset, w.offset, site, w.since),
    env.DB.prepare('SELECT COUNT(DISTINCT visitor) AS n FROM sessions WHERE site = ? AND last >= ?')
      .bind(site, now - 5 * 60_000).first<{ n: number }>(),
    all(env, `SELECT s.started, s.active_ms, s.pages, p.country, p.device, p.ref,
       (SELECT GROUP_CONCAT(path, ' → ') FROM (SELECT path FROM pageviews WHERE site = s.site AND ts >= s.started
          AND session = s.id ORDER BY ts LIMIT 12)) AS trail
       FROM sessions s JOIN pageviews p ON p.site = s.site AND p.ts = s.started AND p.session = s.id
       WHERE s.site = ? AND s.started >= ? ORDER BY s.started DESC LIMIT 20`, site, w.since),
    all(env, 'SELECT day, visitors, pageviews, sessions, active_ms, events FROM daily WHERE site = ? ORDER BY day DESC LIMIT 730', site),
  ]);

  return {
    site, range: RANGES[range] ? range : '7d', since: w.since, live: live?.n ?? 0, totals: cur, previous: prev,
    series: chart, pages, refs, campaigns, countries, devices, browsers, os: oses, screens, langs, entries, exits,
    events, errors, flows, heatmap, journeys, history: history.reverse(),
  };
}

/** Rolls finished local days into `daily`, then prunes raw rows past retention. */
export async function rollup(env: Env, now = Date.now()) {
  const offset = Number(env.TZ_OFFSET_MIN ?? 0) * 60_000;
  const today = Math.floor((now + offset) / DAY) * DAY - offset;
  for (let back = 1; back <= 3; back++) {
    const from = today - back * DAY;
    const day = new Date(from + offset).toISOString().slice(0, 10);
    for (const { id } of await all(env, 'SELECT id FROM sites')) {
      const t = await totals(env, id as string, from, from + DAY);
      const ev = await env.DB.prepare('SELECT COUNT(*) AS n FROM events WHERE site = ? AND ts >= ? AND ts < ?')
        .bind(id, from, from + DAY).first<{ n: number }>();
      if (!t.pageviews && !ev?.n) continue;
      await env.DB.prepare('INSERT OR REPLACE INTO daily VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(id, day, t.visitors, t.pageviews, t.sessions, Math.round(Number(t.session_ms ?? 0) * Number(t.sessions)), ev?.n ?? 0)
        .run();
    }
  }
  const cutoff = now - Number(env.RETENTION_DAYS ?? 90) * DAY;
  await env.DB.prepare('DELETE FROM pageviews WHERE ts < ?').bind(cutoff).run();
  await env.DB.prepare('DELETE FROM events WHERE ts < ?').bind(cutoff).run();
  await env.DB.prepare('DELETE FROM sessions WHERE started < ?').bind(cutoff).run();
  await env.DB.prepare('DELETE FROM salts WHERE day < ?').bind(new Date(now - DAY).toISOString().slice(0, 10)).run();
}
