import type { Env } from './types.ts';

const SESSION_GAP = 30 * 60_000;
const BOTS = /bot\b|bot\/|crawl|spider|slurp|headless|lighthouse|pingdom|uptime|preview|facebookexternalhit|curl\/|wget\/|python-requests/i;

const str = (v: unknown, max = 200): string | null =>
  typeof v === 'string' && v.length ? v.slice(0, max) : null;
const num = (v: unknown, max: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(Math.max(v, 0), max) : 0;

export const maskPath = (path: string): string =>
  path
    .split(/[?]/)[0]
    .split('/')
    .map((s) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(s) || /^[0-9a-f]{16,}$/i.test(s) ||
      (s.length >= 24 && /\d/.test(s) && /[a-z]/i.test(s) && !s.includes('-') && !s.includes('.')) ||
      s.includes('@')
        ? ':id'
        : s,
    )
    .join('/')
    .slice(0, 300) || '/';

export function parseAgent(ua: string) {
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung'
    : /Firefox\/|FxiOS/.test(ua) ? 'Firefox' : /Chrome\/|CriOS/.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Other';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows'
    : /Mac OS X/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : 'Other';
  const device = /iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua)) ? 'Tablet'
    : /Mobi|iPhone|Android/.test(ua) ? 'Mobile' : 'Desktop';
  return { browser, os, device };
}

async function visitorId(env: Env, site: string, ip: string, ua: string, now: number) {
  const day = new Date(now).toISOString().slice(0, 10);
  await env.DB.prepare('INSERT OR IGNORE INTO salts (day, salt) VALUES (?, ?)').bind(day, crypto.randomUUID()).run();
  const row = await env.DB.prepare('SELECT salt FROM salts WHERE day = ?').bind(day).first<{ salt: string }>();
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${row!.salt}|${site}|${ip}|${ua}`));
  return [...new Uint8Array(hash).slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const hostOf = (url: string | null) => {
  try { return url ? new URL(url).hostname : null; } catch { return null; }
};

/** Returns an HTTP status. 204 means accepted (or deliberately ignored). */
export async function collect(req: Request, env: Env, now = Date.now()): Promise<number> {
  const raw = await req.text();
  if (raw.length > 4096) return 413;
  let hit: Record<string, unknown>;
  try { hit = JSON.parse(raw); } catch { return 400; }
  if (!hit || typeof hit !== 'object') return 400;

  const siteId = str(hit.s, 64);
  const site = siteId
    ? await env.DB.prepare('SELECT domains FROM sites WHERE id = ?').bind(siteId).first<{ domains: string }>()
    : null;
  if (!siteId || !site) return 404;

  const ip = req.headers.get('cf-connecting-ip') ?? '';
  const ua = req.headers.get('user-agent') ?? '';
  if (env.LIMITER && !(await env.LIMITER.limit({ key: `${siteId}:${ip}` })).success) return 429;

  // Browsers always send Origin on cross-site POSTs; servers and CLIs usually do not.
  const origin = hostOf(req.headers.get('origin'));
  const domains = site.domains.split(',').filter(Boolean);
  if (origin && domains.length && !domains.includes(origin) && origin !== 'localhost') return 403;

  const type = hit.t;
  if ((type === 'view' || origin) && BOTS.test(ua)) return 204;

  if (type === 'ping') {
    const id = str(hit.id, 64);
    if (!id) return 400;
    const active = Math.round(num(hit.a, 4 * 3600_000));
    // Leaving a page fires two pings at once, so the session gets only what the page does not have yet.
    // A batch is one transaction: the second ping sees the first one's write and adds nothing.
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE sessions SET active_ms = sessions.active_ms + MAX(0, ?1 - p.active_ms), last = MAX(sessions.last, ?2)
         FROM (SELECT session, active_ms FROM pageviews WHERE id = ?3 AND site = ?4) AS p
         WHERE sessions.id = p.session`,
      ).bind(active, now, id, siteId),
      env.DB.prepare(
        `UPDATE pageviews SET active_ms = MAX(active_ms, ?), scroll = MAX(scroll, ?), lcp = COALESCE(?, lcp),
           cls = COALESCE(?, cls) WHERE id = ? AND site = ?`,
      ).bind(active, Math.round(num(hit.d, 100)), num(hit.lcp, 120_000) || null,
        typeof hit.cls === 'number' ? num(hit.cls, 10) : null, id, siteId),
    ]);
    return 204;
  }

  if (type !== 'view' && type !== 'event') return 400;
  const visitor = await visitorId(env, siteId, ip, ua, now);
  const path = maskPath(str(hit.p, 600) ?? '/');
  const open = await env.DB.prepare(
    'SELECT id FROM sessions WHERE site = ? AND visitor = ? AND last > ? ORDER BY last DESC LIMIT 1',
  ).bind(siteId, visitor, now - SESSION_GAP).first<{ id: string }>();

  if (type === 'event') {
    const name = str(hit.n, 64);
    if (!name) return 400;
    let detail = hit.x == null ? null
      : (typeof hit.x === 'string' ? hit.x : JSON.stringify(hit.x)).slice(0, 300);
    if (detail && name === 'outbound') detail = maskPath(detail);
    await env.DB.prepare('INSERT INTO events (site, ts, visitor, session, name, path, detail) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(siteId, now, visitor, open?.id ?? null, name, path, detail).run();
    if (open) await env.DB.prepare('UPDATE sessions SET last = ? WHERE id = ?').bind(now, open.id).run();
    return 204;
  }

  const id = str(hit.id, 64) ?? crypto.randomUUID();
  const session = open?.id ?? crypto.randomUUID();
  const ref = hostOf(str(hit.r, 600));
  const own = ref !== null && (ref === origin || domains.includes(ref));
  const { browser, os, device } = parseAgent(ua);
  const country = (req as unknown as { cf?: { country?: string } }).cf?.country ?? req.headers.get('cf-ipcountry');
  const inserted = await env.DB.prepare(
    `INSERT OR IGNORE INTO pageviews (id, site, ts, visitor, session, path, ref, utm_source, utm_medium, utm_campaign,
       country, device, browser, os, screen, lang, ttfb)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
  ).bind(id, siteId, now, visitor, session, path, own ? null : ref, str(hit.us, 80), str(hit.um, 80), str(hit.uc, 80),
    country, device, browser, os, str(hit.w, 12), str(hit.l, 12), num(hit.tt, 120_000) || null).first();
  if (!inserted) return 204;

  await env.DB.prepare(
    `INSERT INTO sessions (id, site, visitor, started, last, entry, exit, pages) VALUES (?, ?, ?, ?, ?, ?, ?, 1)
     ON CONFLICT (id) DO UPDATE SET last = excluded.last, exit = excluded.exit, pages = pages + 1`,
  ).bind(session, siteId, visitor, now, now, path, path).run();
  return 204;
}
