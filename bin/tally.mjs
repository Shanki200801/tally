#!/usr/bin/env node
// tally CLI. Zero dependencies; `setup` and `deploy` shell out to wrangler through npx.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const configFile = process.env.TALLY_CONFIG || join(homedir(), '.config', 'tally', 'config.json');
const wranglerFile = join(root, 'wrangler.jsonc');

const HELP = `tally <command> [--json]

  setup [--name tally]                 create the database, deploy the Worker, set the password
  deploy                               redeploy after updating the code
  login --url <url> --token <token>    use an existing deployment from this machine
  sites                                list sites
  add <id> --domain <host>[,<host>]    register a site (re-run to update) and print its snippet
  snippet <id> [--clicks]              print the <script> tag
  check <page-url>                     confirm a deployed page carries a working snippet
  stats <id> [--range 24h|7d|30d|90d]  statistics for one site
  overview [--range ...]               all sites
  reset <id>                           delete a site's collected data
  remove <id>                          delete a site and its data
  password                             print the dashboard URL and password
`;

const argv = process.argv.slice(2);
const flags = {};
const args = [];
for (let i = 0; i < argv.length; i++) {
  if (!argv[i].startsWith('--')) args.push(argv[i]);
  else if (argv[i + 1] === undefined || argv[i + 1].startsWith('--')) flags[argv[i].slice(2)] = true;
  else flags[argv[i].slice(2)] = argv[++i];
}
const [command, target] = args;
const fail = (message) => { console.error(`tally: ${message}`); process.exit(1); };

const readConfig = () => (existsSync(configFile) ? JSON.parse(readFileSync(configFile, 'utf8')) : {});
function writeConfig(config) {
  mkdirSync(dirname(configFile), { recursive: true });
  writeFileSync(configFile, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
  chmodSync(configFile, 0o600);
}
function connection() {
  const config = readConfig();
  const url = process.env.TALLY_URL || config.url;
  const token = process.env.TALLY_TOKEN || config.token;
  if (!url || !token) fail('not configured. Run `tally setup` (new deployment) or `tally login --url ... --token ...`.');
  return { url: url.replace(/\/$/, ''), token };
}
async function api(path, init = {}) {
  const { url, token } = connection();
  const res = await fetch(url + path, { ...init, headers: { authorization: `Bearer ${token}` } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) fail(`${res.status} ${body.error ?? res.statusText}`);
  return body;
}
const snippet = (id, clicks) =>
  `<script defer src="${connection().url}/t.js" data-site="${id}"${clicks ? ' data-clicks="all"' : ''}></script>`;

const wrangler = (params, input) => {
  const res = spawnSync('npx', ['--yes', 'wrangler@4', ...params], {
    cwd: root, input, encoding: 'utf8', shell: process.platform === 'win32',
  });
  const out = `${res.stdout ?? ''}${res.stderr ?? ''}`;
  if (res.status !== 0) fail(`wrangler ${params.join(' ')} failed:\n${out}`);
  return out;
};

function writeWrangler(name, databaseId) {
  const template = readFileSync(join(root, 'wrangler.template.jsonc'), 'utf8');
  writeFileSync(wranglerFile, template
    .replaceAll('__NAME__', name)
    .replace('__DATABASE_ID__', databaseId)
    .replace('__TZ_OFFSET__', String(-new Date().getTimezoneOffset())));
}

function deploy(name) {
  wrangler(['d1', 'execute', name, '--remote', '--yes', '--file', 'schema.sql']);
  const out = wrangler(['deploy']);
  return /https:\/\/[^\s]+\.workers\.dev/.exec(out)?.[0];
}

async function setup() {
  const name = typeof flags.name === 'string' ? flags.name : 'tally';
  if (!/You are logged in/i.test(wrangler(['whoami'])) && !process.env.CLOUDFLARE_API_TOKEN) {
    fail('wrangler is not logged in. Run `npx wrangler login` first.');
  }
  const find = () => JSON.parse(wrangler(['d1', 'list', '--json']).replace(/^[^[]*/, '')).find((d) => d.name === name);
  if (!find()) wrangler(['d1', 'create', name]);
  writeWrangler(name, find().uuid);
  console.error('Deploying...');
  const url = deploy(name);
  if (!url) fail('deployed, but no workers.dev URL found. Enable workers.dev, then `tally login --url ... --token ...`.');
  const config = readConfig();
  const token = config.token || randomBytes(18).toString('base64url');
  writeConfig({ ...config, url, token, name });
  wrangler(['secret', 'put', 'TALLY_TOKEN'], token + '\n');
  console.log(`Dashboard: ${url}\nPassword saved in ${configFile} (show it with \`tally password\`).`);
}

async function check(pageUrl) {
  const html = await (await fetch(pageUrl, { headers: { 'user-agent': 'Mozilla/5.0 tally-check' } })).text();
  const { url } = connection();
  let found = html.includes(`${url}/t.js`);
  // Frameworks such as Next.js may inject the tag from a script bundle instead of the served HTML.
  if (!found) {
    const scripts = [...html.matchAll(/src="([^"]+\.js[^"]*)"/g)].map((m) => new URL(m[1], pageUrl).href).slice(0, 40);
    for (const src of scripts) {
      if ((await (await fetch(src)).text()).includes(`${url}/t.js`)) { found = true; break; }
    }
  }
  const site = /data-site[="':\s]+([a-z0-9-]+)/.exec(html)?.[1] ?? null;
  return { page: pageUrl, snippetFound: found, site };
}

function print(data) {
  if (flags.json || !Array.isArray(data)) return console.log(JSON.stringify(data, null, 2));
  console.table(data);
}

const range = typeof flags.range === 'string' ? flags.range : '7d';
const needTarget = () => target || fail(`${command} needs an argument. See \`tally help\`.`);

switch (command) {
  case 'setup': await setup(); break;
  case 'deploy': {
    if (!existsSync(wranglerFile)) fail('no wrangler.jsonc here. Run `tally setup` first.');
    console.log(deploy(readConfig().name || 'tally'));
    break;
  }
  case 'login':
    if (!flags.url || !flags.token) fail('login needs --url and --token');
    writeConfig({ ...readConfig(), url: String(flags.url).replace(/\/$/, ''), token: String(flags.token) });
    console.log(`Saved ${configFile}`);
    break;
  case 'sites': print(await api('/api/sites')); break;
  case 'add': {
    needTarget();
    const domains = typeof flags.domain === 'string' ? flags.domain.split(',') : [];
    await api('/api/sites', { method: 'POST', body: JSON.stringify({ id: target, name: flags.name || target, domains }) });
    console.log(flags.json ? JSON.stringify({ id: target, snippet: snippet(target, flags.clicks) }) : snippet(target, flags.clicks));
    break;
  }
  case 'snippet': needTarget(); console.log(snippet(target, flags.clicks)); break;
  case 'check': {
    needTarget();
    const result = await check(target);
    console.log(JSON.stringify(result));
    if (!result.snippetFound) process.exitCode = 1;
    break;
  }
  case 'stats': print(await api(`/api/sites/${needTarget()}?range=${range}`)); break;
  case 'overview': {
    const sites = await api(`/api/overview?range=${range}`);
    print(flags.json ? sites : sites.map((s) => ({
      site: s.id, visitors: s.totals.visitors, pageviews: s.totals.pageviews, sessions: s.totals.sessions,
      activeSec: Math.round((s.totals.session_ms ?? 0) / 1000),
    })));
    break;
  }
  case 'reset': print(await api(`/api/sites/${needTarget()}/data`, { method: 'DELETE' })); break;
  case 'remove': print(await api(`/api/sites/${needTarget()}`, { method: 'DELETE' })); break;
  case 'password': { const c = connection(); console.log(`${c.url}\n${c.token}`); break; }
  default: console.log(HELP); if (command && command !== 'help') process.exitCode = 1;
}
