import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, test } from 'node:test';
import { maskPath, parseAgent } from '../src/collect.ts';
import { handle } from '../src/index.ts';
import { rollup } from '../src/stats.ts';
import type { DB, Env, Stmt } from '../src/types.ts';

function d1(sqlite: DatabaseSync): DB {
  const stmt = (sql: string, args: unknown[] = []): Stmt => ({
    bind: (...next) => stmt(sql, next),
    first: async <T>() => (sqlite.prepare(sql).get(...(args as never[])) as T) ?? null,
    all: async <T>() => ({ results: sqlite.prepare(sql).all(...(args as never[])) as T[] }),
    run: async () => sqlite.prepare(sql).run(...(args as never[])),
  });
  // D1 runs a batch as one transaction; node:sqlite is synchronous, so starting them in order is the same.
  return { prepare: (sql) => stmt(sql), batch: (stmts) => Promise.all(stmts.map((s) => s.run())) };
}

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';
let env: Env;
let sqlite: DatabaseSync;

const auth = { authorization: 'Bearer secret' };
const call = (path: string, init?: RequestInit) => handle(new Request(`https://t.example${path}`, init), env);
const hit = (body: object, headers: Record<string, string> = {}) =>
  call('/e', {
    method: 'POST', body: JSON.stringify({ s: 'blog', ...body }),
    headers: { 'user-agent': UA, 'cf-connecting-ip': '1.2.3.4', origin: 'https://me.github.io', ...headers },
  });
const stats = async () => (await call('/api/sites/blog?range=24h', { headers: auth })).json() as Promise<any>;

beforeEach(async () => {
  sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
  env = { DB: d1(sqlite), TALLY_TOKEN: 'secret', TZ_OFFSET_MIN: '330' };
  await call('/api/sites', { method: 'POST', headers: auth, body: JSON.stringify({ id: 'blog', domains: ['me.github.io'] }) });
});

test('a visit with two pages becomes one session with a path and active time', async () => {
  assert.equal((await hit({ t: 'view', id: 'a', p: '/', r: 'https://news.ycombinator.com/item', w: '390x844' })).status, 204);
  await new Promise((r) => setTimeout(r, 5));
  await hit({ t: 'view', id: 'b', p: '/post', r: 'https://me.github.io/' });
  await hit({ t: 'ping', id: 'b', a: 4000, d: 80, lcp: 900 });
  await hit({ t: 'ping', id: 'b', a: 9000, d: 40 });
  await hit({ t: 'ping', id: 'b', a: 9000, d: 40 });
  await hit({ t: 'event', n: 'outbound', x: 'github.com/x', p: '/post' });

  const s = await stats();
  assert.equal(s.totals.visitors, 1);
  assert.equal(s.totals.pageviews, 2);
  assert.equal(s.totals.sessions, 1);
  assert.equal(s.totals.session_ms, 9000);
  assert.equal(s.totals.scroll, 80);
  assert.equal(s.totals.bounce, 0);
  assert.deepEqual(s.refs.map((r: any) => r.key), ['news.ycombinator.com']);
  assert.equal(s.flows[0].key, '/ → /post');
  assert.equal(s.journeys[0].trail, '/ → /post');
  assert.equal(s.events[0].name, 'outbound');
  assert.equal(s.live, 1);
});

test('two pings arriving together count the time once', async () => {
  await hit({ t: 'view', id: 'a', p: '/' });
  await Promise.all([hit({ t: 'ping', id: 'a', a: 6000, d: 50 }), hit({ t: 'ping', id: 'a', a: 6000, d: 50 })]);
  assert.equal((await stats()).totals.session_ms, 6000);
});

test('different visitors are counted apart and no IP is stored', async () => {
  await hit({ t: 'view', id: 'a', p: '/' });
  await hit({ t: 'view', id: 'b', p: '/' }, { 'cf-connecting-ip': '5.6.7.8' });
  assert.equal((await stats()).totals.visitors, 2);
  const dump = JSON.stringify(sqlite.prepare('SELECT * FROM pageviews').all());
  assert.ok(!dump.includes('1.2.3.4') && !dump.includes('5.6.7.8'));
});

test('rejects unknown sites, foreign origins, bad bodies; ignores bots', async () => {
  assert.equal((await hit({ t: 'view', s: 'nope' })).status, 404);
  assert.equal((await hit({ t: 'view' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await hit({ t: 'other' })).status, 400);
  assert.equal((await call('/e', { method: 'POST', body: 'x'.repeat(5000) })).status, 413);
  assert.equal((await call('/e', { method: 'POST', body: 'null' })).status, 400);
  assert.equal((await hit({ t: 'view' }, { 'user-agent': 'Googlebot/2.1' })).status, 204);
  assert.equal((await stats()).totals.pageviews, 0);
});

test('API needs the password; login sets a cookie that works', async () => {
  assert.equal((await call('/api/overview')).status, 401);
  assert.equal((await call('/api/overview', { headers: { authorization: 'Bearer nope' } })).status, 401);
  assert.equal((await call('/api/login', { method: 'POST', body: '{"token":"nope"}' })).status, 401);
  const login = await call('/api/login', { method: 'POST', body: '{"token":"secret"}' });
  const cookie = login.headers.get('set-cookie')!.split(';')[0];
  assert.ok(!cookie.includes('secret'));
  assert.equal((await call('/api/overview', { headers: { cookie } })).status, 200);
});

test('rollup keeps daily totals after raw rows are pruned', async () => {
  await hit({ t: 'view', id: 'a', p: '/' });
  await rollup(env, Date.now() + 86_400_000);
  await rollup(env, Date.now() + 91 * 86_400_000);
  const s = await stats();
  assert.equal(s.totals.pageviews, 0);
  assert.equal(s.history.length, 1);
  assert.equal(s.history[0].pageviews, 1);
});

test('reset clears data but keeps the site', async () => {
  await hit({ t: 'view', id: 'a', p: '/' });
  await call('/api/sites/blog/data', { method: 'DELETE', headers: auth });
  assert.equal((await stats()).totals.pageviews, 0);
});

test('paths are masked and agents parsed', () => {
  assert.equal(maskPath('/u/550e8400-e29b-41d4-a716-446655440000?x=1'), '/u/:id');
  assert.equal(maskPath('/reset/Ab3dEf9hIj2kLm4nOp6qRs8t'), '/reset/:id');
  assert.equal(maskPath('/u/me@example.com'), '/u/:id');
  assert.equal(maskPath('/2026/12/my-long-post-title-number-12345'), '/2026/12/my-long-post-title-number-12345');
  assert.deepEqual(parseAgent(UA), { browser: 'Chrome', os: 'macOS', device: 'Desktop' });
});
