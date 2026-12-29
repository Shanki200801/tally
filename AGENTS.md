# tally: notes for agents

Cookieless analytics: one Cloudflare Worker + one D1 database, any number of sites.

## First-time setup (for the person who cloned this)

Needs Node 22.18+ and a Cloudflare account (free tier is enough).

```sh
npx wrangler login        # the human does this once; it opens a browser
node bin/tally.mjs setup  # creates the database, deploys, sets the dashboard password
./scripts/install.sh      # puts `tally` on PATH and installs the add-analytics skill
```

Then follow `skills/add-analytics/SKILL.md` for each project.

Tell the user where the password is (`tally password`); do not paste it into commits, logs or pages.

## Working on tally

- `npm test` runs the Worker against an in-memory SQLite database. No install step needed.
- `node bin/tally.mjs deploy` applies `schema.sql` and deploys. Schema statements must stay idempotent.
- `wrangler.jsonc` is generated and git-ignored. Edit `wrangler.template.jsonc`.
- Everything sent to `/e` is untrusted. The dashboard renders it with text nodes only; keep it that way.
- Privacy promises in the README are part of the contract: no cookies, no stored IPs, no form values.
