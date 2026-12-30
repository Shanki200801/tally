import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const code = readFileSync(new URL('../public/t.js', import.meta.url), 'utf8');

function load(keepalive: boolean) {
  const fetched: { url: string; init: any }[] = [];
  const beacons: string[] = [];
  class Req {}
  if (keepalive) Object.defineProperty(Req.prototype, 'keepalive', { value: false });
  const attrs: Record<string, string> = { 'data-site': 'blog' };
  const window: Record<string, any> = {};
  runInNewContext(code, {
    window: Object.assign(window, { Request: Req }), Request: Req, URL, URLSearchParams,
    document: {
      currentScript: { src: 'https://t.example/t.js', getAttribute: (n: string) => attrs[n] ?? null, hasAttribute: (n: string) => n in attrs },
      referrer: '', visibilityState: 'visible', addEventListener() {},
    },
    location: { hostname: 'me.github.io', protocol: 'https:', host: 'me.github.io', pathname: '/', search: '', hash: '' },
    navigator: { language: 'en', sendBeacon: (_: string, body: string) => { beacons.push(body); return true; } },
    fetch: (url: string, init: any) => { fetched.push({ url, init }); return Promise.resolve(); },
    screen: { width: 1, height: 1 }, history: { pushState() {}, replaceState() {} },
    performance: {}, localStorage: { getItem: () => null }, addEventListener() {},
    setInterval() {}, setTimeout() {},
  });
  return { fetched, beacons };
}

// Some browsers and blockers accept sendBeacon and then silently drop it.
test('hits go out as a keepalive fetch, not a beacon', () => {
  const { fetched, beacons } = load(true);
  assert.equal(beacons.length, 0);
  assert.equal(fetched[0].url, 'https://t.example/e');
  assert.equal(fetched[0].init.keepalive, true);
  assert.equal(JSON.parse(fetched[0].init.body).t, 'view');
});

test('browsers without keepalive still use a beacon', () => {
  const { fetched, beacons } = load(false);
  assert.equal(fetched.length, 0);
  assert.equal(beacons.length, 1);
});
