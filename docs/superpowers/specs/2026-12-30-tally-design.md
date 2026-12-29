# tally: design

## Intent
One lightweight, self-hosted analytics service for projects spread across GitHub Pages,
Vercel, Cloudflare and Render, so the owner can see whether and how they are used.
Anyone else can clone it and have an agent set it up.

## Goals
- One `<script>` tag per site; one dashboard for all sites.
- Traffic, behaviour (sessions, entry/exit, paths, clicks, scroll, outbound, downloads,
  custom events), active time, acquisition, device, performance, JavaScript errors.
- One-command setup; agent skill, `AGENTS.md`, CLI with JSON output.

## Non-goals
Session replay, keystrokes, form values, cross-day user identity, multi-user accounts,
uptime monitoring, server metrics.

## Constraints
Cloudflare free tier. No cookies or other identifiers stored in the visitor's browser.
No IP addresses stored. No runtime dependencies. Public MIT repo with no account-specific config.

## Approaches
1. **Own tracker on Cloudflare Worker + D1 (chosen).** Matches the owner's stack; full control.
2. GoatCounter or Umami. Less code; not one's own dashboard, Umami needs a server and Postgres.
3. Pull each host's analytics. Patchy; GitHub Pages has none.

## Parts
| Part | Job |
|---|---|
| `public/t.js` | tracker: pageviews, active time, scroll, clicks, errors, vitals |
| `src/collect.ts` | validate, mask and store hits |
| `src/stats.ts` | dashboard and CLI queries |
| `src/index.ts` | routing, auth, daily rollup cron |
| `public/index.html` | dashboard |
| `bin/tally.mjs` | setup, sites, snippet, stats |
| `skills/add-analytics` | agent recipe for adding tally to a project |

## Privacy rules
- Visitor id = hash(daily random salt, site, IP, user agent). Salts older than yesterday are
  deleted, so visitors cannot be linked across days.
- Query strings and fragments dropped (UTM kept); id-like path segments become `:id`.
- Click labels are captured only with `data-clicks="all"`; otherwise only elements marked
  `data-tally`, outbound links and downloads.
- `?tally=ignore` excludes one's own browser (this one opt-out flag is stored locally).

## Retention
Raw rows 90 days, daily totals forever.

## Build order
Worker with tests, tracker, dashboard, CLI, docs and skill, deploy, integrate projects
(one PR per repo, merged after the build passes, then verified on the live site).
