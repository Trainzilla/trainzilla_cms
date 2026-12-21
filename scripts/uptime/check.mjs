/**
 * Is Trainzilla up, seen from outside our own servers? Checks real content, not just "200 OK", because a
 * badly built app can answer 200 and still not work. This repo is PUBLIC, so only public addresses belong here.
 *
 *   node scripts/uptime/check.mjs
 *
 * UPTIME_PING_URL (optional secret): pinged on success, and on failure with /fail, so a missing ping also raises an alert.
 */
const TRIES = 3;
const WAIT_MS = Number(process.env.UPTIME_WAIT_MS ?? 15_000);
const TIMEOUT_MS = Number(process.env.UPTIME_TIMEOUT_MS ?? 20_000);

const API = process.env.UPTIME_API ?? 'https://api.tzilla.live';
const COACH_APP = process.env.UPTIME_COACH_APP ?? 'https://app.trainzilla.app';
const SITE = process.env.UPTIME_SITE ?? 'https://trainzilla.app';

async function get(url, init) {
  const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS), ...init });
  const body = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return body;
}

const need = (ok, why) => { if (!ok) throw new Error(why); };

export const CHECKS = {
  'API and database': async () => {
    const health = JSON.parse(await get(`${API}/health/ready`));
    need(health.db === 'ok', 'database not readable');
  },
  'API answers queries': async () => {
    const body = await get(`${API}/graphql`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"query":"{ __typename }"}' });
    need(JSON.parse(body).data?.__typename === 'Query', 'unexpected answer');
  },
  'Payment plans': async () => {
    need(JSON.parse(await get(`${API}/api/checkout/plans`)).plans?.length > 0, 'no plans returned');
  },
  'Coach app': async () => {
    const html = await get(COACH_APP);
    const script = html.match(/\/assets\/index-[\w-]+\.js/)?.[0];
    need(script, 'no app script on the page');
    const code = await get(new URL(script, COACH_APP));
    need(code.includes('api.tzilla.live'), 'built without the live API address');
    need(!code.includes('undefined/graphql'), 'built without its settings');
  },
  Website: async () => { need((await get(SITE)).includes('Trainzilla'), 'unexpected page'); },
  'Payment page': async () => { need((await get(`${SITE}/marketplace/pay?plan=uptime`)).includes('Secure plan payment'), 'page did not render'); },
};

async function attempt(check) {
  let reason;
  for (let i = 0; i < TRIES; i += 1) {
    if (i) await new Promise((r) => setTimeout(r, WAIT_MS));
    try { await check(); return null; } catch (err) { reason = err.cause?.code ?? err.message; }
  }
  return reason;
}

const results = await Promise.all(Object.entries(CHECKS).map(async ([name, check]) => [name, await attempt(check)]));
const down = results.filter(([, reason]) => reason);
for (const [name, reason] of results) console.log(`${reason ? 'DOWN' : 'ok  '}  ${name}${reason ? `: ${reason}` : ''}`);

const ping = process.env.UPTIME_PING_URL;
if (ping) {
  await fetch(down.length ? `${ping}/fail` : ping, {
    method: 'POST', body: down.map(([name, reason]) => `${name}: ${reason}`).join('\n'), signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => console.log('note: could not reach the alert service'));
}
process.exitCode = down.length ? 1 : 0;
