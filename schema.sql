CREATE TABLE IF NOT EXISTS sites (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, domains TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS salts (day TEXT PRIMARY KEY, salt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, site TEXT NOT NULL, visitor TEXT NOT NULL,
  started INTEGER NOT NULL, last INTEGER NOT NULL,
  entry TEXT, exit TEXT, pages INTEGER NOT NULL DEFAULT 0, active_ms INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS sessions_visitor ON sessions (site, visitor, last);
CREATE INDEX IF NOT EXISTS sessions_started ON sessions (site, started);
CREATE TABLE IF NOT EXISTS pageviews (
  id TEXT PRIMARY KEY, site TEXT NOT NULL, ts INTEGER NOT NULL, visitor TEXT NOT NULL, session TEXT NOT NULL,
  path TEXT NOT NULL, ref TEXT, utm_source TEXT, utm_medium TEXT, utm_campaign TEXT,
  country TEXT, device TEXT, browser TEXT, os TEXT, screen TEXT, lang TEXT,
  active_ms INTEGER NOT NULL DEFAULT 0, scroll INTEGER NOT NULL DEFAULT 0,
  ttfb INTEGER, lcp INTEGER, cls REAL
);
CREATE INDEX IF NOT EXISTS pageviews_site_ts ON pageviews (site, ts);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY, site TEXT NOT NULL, ts INTEGER NOT NULL, visitor TEXT NOT NULL, session TEXT,
  name TEXT NOT NULL, path TEXT, detail TEXT
);
CREATE INDEX IF NOT EXISTS events_site_ts ON events (site, ts);
CREATE TABLE IF NOT EXISTS daily (
  site TEXT NOT NULL, day TEXT NOT NULL, visitors INTEGER, pageviews INTEGER, sessions INTEGER,
  active_ms INTEGER, events INTEGER, PRIMARY KEY (site, day)
);
