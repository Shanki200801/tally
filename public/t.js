/* tally: cookieless analytics. https://github.com/Shanki200801/tally */
(function () {
  var el = document.currentScript;
  if (!el || window.__tally) return;
  var site = el.getAttribute('data-site');
  if (!site) return;
  window.__tally = 1;
  var api = (el.getAttribute('data-api') || new URL(el.src).origin) + '/e';
  var allClicks = el.getAttribute('data-clicks') === 'all';
  var hashMode = el.hasAttribute('data-hash');

  try {
    var flag = new URLSearchParams(location.search).get('tally');
    if (flag === 'ignore') localStorage.setItem('tally_ignore', '1');
    if (flag === 'track') localStorage.removeItem('tally_ignore');
    if (localStorage.getItem('tally_ignore')) { window.tally = { event: function () {} }; return; }
  } catch (e) {}
  var local = /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(location.hostname) || location.protocol === 'file:';
  if ((local && !el.hasAttribute('data-local')) || navigator.webdriver) {
    window.tally = { event: function () {} };
    return;
  }

  function send(data) {
    data.s = site;
    var body = JSON.stringify(data);
    // A keepalive fetch outlives the page like a beacon does. Some browsers and blockers accept a
    // beacon and then silently drop it, so the beacon is only for browsers without keepalive.
    if (window.Request && 'keepalive' in Request.prototype) {
      fetch(api, { method: 'POST', body: body, keepalive: true, mode: 'no-cors' }).catch(function () {});
    } else if (navigator.sendBeacon) navigator.sendBeacon(api, body);
  }
  function path() { return location.pathname + (hashMode ? location.hash.split('?')[0] : ''); }
  function event(name, detail) { send({ t: 'event', n: String(name), x: detail, p: path() }); }
  window.tally = { event: event };

  // Active time counts only while the page is visible and the user did something in the last minute.
  var IDLE = 60000, view, current, active, depth, lastTick, lastInput, sentActive, lcp, cls;
  function tick() {
    var now = Date.now();
    if (document.visibilityState === 'visible' && now - lastInput < IDLE) active += Math.min(now - lastTick, 2000);
    lastTick = now;
  }
  function scrolled() {
    var h = document.documentElement.scrollHeight;
    var pct = h ? Math.round(((window.scrollY + window.innerHeight) / h) * 100) : 0;
    if (pct > depth) depth = Math.min(pct, 100);
  }
  function ping() {
    tick();
    if (active === sentActive && !lcp) return;
    sentActive = active;
    var data = { t: 'ping', id: view, a: active, d: depth };
    if (lcp) data.lcp = Math.round(lcp);
    if (cls !== undefined) data.cls = Math.round(cls * 1000) / 1000;
    send(data);
  }
  function pageview(referrer, first) {
    var next = path();
    if (next === current) return;
    if (view) { ping(); lcp = 0; cls = undefined; }
    current = next;
    view = Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    active = 0; depth = 0; sentActive = -1;
    lastTick = lastInput = Date.now();
    var q = new URLSearchParams(location.search);
    var data = {
      t: 'view', id: view, p: next, r: referrer, l: navigator.language,
      w: screen.width + 'x' + screen.height,
      us: q.get('utm_source') || q.get('ref') || undefined,
      um: q.get('utm_medium') || undefined, uc: q.get('utm_campaign') || undefined
    };
    var nav = first && performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
    if (nav) data.tt = Math.round(nav.responseStart);
    send(data);
    setTimeout(scrolled, 500);
  }

  setInterval(tick, 1000);
  ['mousemove', 'keydown', 'pointerdown', 'scroll', 'touchstart', 'wheel'].forEach(function (name) {
    addEventListener(name, function () { tick(); lastInput = Date.now(); }, { passive: true, capture: true });
  });
  addEventListener('scroll', scrolled, { passive: true });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') ping();
    else lastTick = lastInput = Date.now();
  });
  addEventListener('pagehide', ping);

  ['pushState', 'replaceState'].forEach(function (name) {
    var original = history[name];
    history[name] = function () {
      var out = original.apply(this, arguments);
      setTimeout(pageview, 0, '', false);
      return out;
    };
  });
  addEventListener('popstate', function () { pageview('', false); });
  if (hashMode) addEventListener('hashchange', function () { pageview('', false); });

  function label(node) {
    return (node.getAttribute('aria-label') || node.textContent || node.getAttribute('title') || '')
      .replace(/\s+/g, ' ').trim().slice(0, 60);
  }
  document.addEventListener('click', function (e) {
    var node = e.target && e.target.closest && e.target.closest('[data-tally],a[href],button,[role="button"]');
    if (!node) return;
    var named = node.getAttribute('data-tally');
    if (named) return event(named);
    if (node.href && typeof node.href === 'string') {
      var url;
      try { url = new URL(node.href); } catch (err) { return; }
      if (url.protocol === 'mailto:' || url.protocol === 'tel:') return event('contact', url.protocol.slice(0, -1));
      if (/\.(pdf|zip|gz|tgz|dmg|exe|msi|apk|deb|rpm|appimage|csv|xlsx?|docx?|pptx?|mp3|mp4)$/i.test(url.pathname))
        return event('download', url.pathname.split('/').pop());
      if (url.host !== location.host && /^https?:$/.test(url.protocol)) return event('outbound', url.host + url.pathname);
    }
    if (allClicks) { var text = label(node); if (text) event('click', text); }
  }, true);

  if (el.getAttribute('data-errors') !== 'off') {
    var errors = 0;
    var report = function (message) { if (message && errors++ < 5) event('error', String(message).slice(0, 200)); };
    addEventListener('error', function (e) {
      if (e.message) report(e.message + (e.filename ? ' @ ' + e.filename.split('/').pop().split('?')[0] + ':' + e.lineno : ''));
    });
    addEventListener('unhandledrejection', function (e) { report('Unhandled: ' + (e.reason && e.reason.message || e.reason)); });
  }

  try {
    new PerformanceObserver(function (list) {
      var entries = list.getEntries();
      lcp = entries[entries.length - 1].startTime;
    }).observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver(function (list) {
      list.getEntries().forEach(function (s) { if (!s.hadRecentInput) cls = (cls || 0) + s.value; });
    }).observe({ type: 'layout-shift', buffered: true });
  } catch (e) {}

  pageview(document.referrer, true);
})();
