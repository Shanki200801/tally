import { collect } from './collect.ts';
import { overview, rollup, siteStats } from './stats.ts';
import type { Env } from './types.ts';

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), {
    status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });

const sha = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))]
    .map((b) => b.toString(16).padStart(2, '0')).join('');

async function authed(req: Request, env: Env) {
  if (!env.TALLY_TOKEN) return false;
  const bearer = req.headers.get('authorization')?.replace(/^Bearer /, '');
  if (bearer) return (await sha(bearer)) === (await sha(env.TALLY_TOKEN));
  const cookie = /(?:^|;\s*)tally=([0-9a-f]{64})/.exec(req.headers.get('cookie') ?? '')?.[1];
  return !!cookie && cookie === (await sha(`cookie:${env.TALLY_TOKEN}`));
}

const SITE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

export async function handle(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;

  if (path === '/e') {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return new Response(null, { status: 405 });
    return new Response(null, { status: await collect(req, env), headers: cors });
  }

  if (!path.startsWith('/api/')) return env.ASSETS ? env.ASSETS.fetch(req) : new Response('Not found', { status: 404 });

  if (path === '/api/login' && req.method === 'POST') {
    const { token } = (await req.json().catch(() => ({}))) as { token?: string };
    if (!env.TALLY_TOKEN || (await sha(token ?? '')) !== (await sha(env.TALLY_TOKEN))) return json({ error: 'wrong password' }, 401);
    const value = await sha(`cookie:${env.TALLY_TOKEN}`);
    return json({ ok: true }, 200, {
      'set-cookie': `tally=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=31536000`,
    });
  }
  if (!(await authed(req, env))) return json({ error: 'unauthorized' }, 401);

  const range = url.searchParams.get('range') ?? '7d';
  if (path === '/api/overview') return json(await overview(env, range));
  if (path === '/api/sites' && req.method === 'GET') {
    return json((await env.DB.prepare('SELECT id, name, domains, created FROM sites ORDER BY name').all()).results);
  }
  if (path === '/api/sites' && req.method === 'POST') {
    const body = (await req.json().catch(() => ({}))) as { id?: string; name?: string; domains?: string[] };
    if (!body.id || !SITE_ID.test(body.id)) return json({ error: 'id must be lowercase letters, digits, hyphens' }, 400);
    const domains = (body.domains ?? []).map((d) => d.trim().toLowerCase()).filter(Boolean).join(',');
    await env.DB.prepare(
      `INSERT INTO sites (id, name, domains, created) VALUES (?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, domains = excluded.domains`,
    ).bind(body.id, body.name || body.id, domains, Date.now()).run();
    return json({ id: body.id, domains });
  }

  const match = /^\/api\/sites\/([a-z0-9-]+)(\/data)?$/.exec(path);
  if (match) {
    const [, id, dataOnly] = match;
    if (req.method === 'GET' && !dataOnly) {
      const site = await env.DB.prepare('SELECT id FROM sites WHERE id = ?').bind(id).first();
      return site ? json(await siteStats(env, id, range)) : json({ error: 'unknown site' }, 404);
    }
    if (req.method === 'DELETE') {
      for (const table of ['pageviews', 'events', 'sessions', 'daily']) {
        await env.DB.prepare(`DELETE FROM ${table} WHERE site = ?`).bind(id).run();
      }
      if (!dataOnly) await env.DB.prepare('DELETE FROM sites WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }
  }
  return json({ error: 'not found' }, 404);
}

export default {
  fetch: handle,
  async scheduled(_event: unknown, env: Env) {
    await rollup(env);
  },
};
