# <img src="docs/favicon.svg" width="28" alt=""> tally

**[shanki200801.github.io/tally](https://shanki200801.github.io/tally/)**

Lightweight, cookieless web analytics you host yourself, built so a coding agent can set it up.
One Cloudflare Worker, one D1 database, one `<script>` tag per site, one dashboard for everything,
whether your sites live on GitHub Pages, Vercel, Netlify, Render, Cloudflare or your own server.

## Set it up with an agent

Give your agent this:

> Clone https://github.com/Shanki200801/tally, read AGENTS.md, set it up, and add it to my project.

## Or by hand

```sh
git clone https://github.com/Shanki200801/tally && cd tally
npx wrangler login
node bin/tally.mjs setup
./scripts/install.sh
tally add blog --domain me.github.io   # prints the <script> tag to paste
```

Open the printed URL and sign in with `tally password`.

## What you get

- Visitors, page views, sessions, bounce rate, with change against the previous period
- Active time (only while the tab is visible and the reader is doing something) and scroll depth
- Entry pages, exit pages, paths taken, recent session trails
- Outbound links, downloads, custom events, optional click labels
- Referrers, campaigns (`utm_*`), countries, devices, browsers, operating systems, screens, languages
- Largest contentful paint, JavaScript errors, day-by-hour heatmap, visitors active now

## Privacy

No cookies and no visitor identifier in the browser. IP addresses are never stored: a visitor is a hash
of a random daily salt, the site, IP and user agent, and old salts are deleted. So the same person on two
days counts twice, on purpose. Query strings are dropped, id-like path segments become `:id`, and there is
no session recording, keystroke or form capture. Visit any tracked page with `?tally=ignore` to leave your
own browser out (`?tally=track` undoes it). Whether you still need a notice depends on your jurisdiction.

## Limits

Cloudflare's free tier allows roughly 100k database row writes a day; a page view costs several,
so plan for low tens of thousands of views a day. Raw data is kept 90 days, daily totals indefinitely.
The collect endpoint is public by nature: origin checks and a rate limit deter junk but cannot stop a
determined sender. Ad blockers will block some visitors.

## Script options

| Attribute | Effect |
|---|---|
| `data-site="id"` | required |
| `data-clicks="all"` | record button and link labels |
| `data-hash` | treat `#/routes` as pages |
| `data-errors="off"` | do not report JavaScript errors |
| `data-local` | also track on localhost |

`data-tally="name"` on any element records clicks on it. `window.tally?.event(name, detail)` records your own.

MIT
