// Cloudflare Pages Function: /api/rested-save (project rested-lesson-saves)
// Cross-device saving for the rested's interactive Kajabi lessons.
//
// Storage: Workers KV namespace bound as RESTED_SAVES (Pages > Settings > Bindings).
// Members never see Cloudflare. In a lesson they enter their email + a 4-digit PIN once
// per device; after that the lesson's own saves (localStorage keys) are copied here and
// pulled back on any other device.
//
// KV keys
//   __salt                  random secret, created on first use (never leaves the server)
//   acct:<sha(email)>       { pin: <hash>, id: <record id>, created }
//   rec:<record id>         { data: { key: { v, t } }, updated }
//   fail:<sha(email)>:<hr>  wrong-PIN counter for that hour (expires)
//
// POST {action:"login", email, pin}   -> { ok, id, isNew }
// GET  ?id=<record id>                -> { ok, data, updated }
// POST {action:"push", id, data}      -> { ok, data, updated }   (merged, newest wins per key)

const MAX_BYTES = 4 * 1024 * 1024;     // whole record
const MAX_WRONG_PIN_PER_HOUR = 10;

const cors = (request) => {
  const origin = request.headers.get('origin') || '';
  return {
    'access-control-allow-origin': origin || '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '86400',
    vary: 'origin',
  };
};

const json = (request, body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...cors(request) },
  });

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha = async (s) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const randomHex = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));

async function getSalt(kv) {
  let salt = await kv.get('__salt');
  if (!salt) {
    salt = randomHex(32);
    await kv.put('__salt', salt);
  }
  return salt;
}

const validId = (id) => typeof id === 'string' && /^[0-9a-f]{48}$/.test(id);

// Keep only lesson keys with string values and a numeric time.
function cleanData(d) {
  const out = {};
  if (!d || typeof d !== 'object') return out;
  for (const [k, e] of Object.entries(d)) {
    if (typeof k !== 'string' || k.length > 200) continue;
    if (!e || typeof e !== 'object') continue;
    const t = Number(e.t) || 0;
    if (e.v === null) out[k] = { v: null, t };           // deleted on a device
    else if (typeof e.v === 'string') out[k] = { v: e.v, t };
  }
  return out;
}

function merge(a, b) {
  const out = { ...a };
  for (const [k, e] of Object.entries(b)) {
    // t = 0 means "was on this device before syncing existed": it fills a gap but never
    // overwrites something already saved.
    if (!out[k]) { out[k] = e; continue; }
    if ((e.t || 0) === 0) continue;
    if ((e.t || 0) >= (out[k].t || 0)) out[k] = e;
  }
  return out;
}

export async function onRequestOptions({ request }) {
  return new Response(null, { status: 204, headers: cors(request) });
}

export async function onRequestGet({ request, env }) {
  const kv = env.RESTED_SAVES;
  if (!kv) return json(request, { ok: false, error: 'not set up' }, 503);
  const id = new URL(request.url).searchParams.get('id');
  if (!validId(id)) return json(request, { ok: false, error: 'bad id' }, 400);
  const rec = (await kv.get('rec:' + id, 'json')) || { data: {}, updated: 0 };
  return json(request, { ok: true, data: rec.data, updated: rec.updated });
}

export async function onRequestPost({ request, env }) {
  const kv = env.RESTED_SAVES;
  if (!kv) return json(request, { ok: false, error: 'not set up' }, 503);
  const raw = await request.text();
  if (raw.length > MAX_BYTES) return json(request, { ok: false, error: 'Too much to save at once.' }, 413);
  let d;
  try { d = JSON.parse(raw); } catch { return json(request, { ok: false, error: 'Please try again.' }, 400); }

  if (d.action === 'login') {
    const email = String(d.email || '').trim().toLowerCase().slice(0, 254);
    const pin = String(d.pin || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json(request, { ok: false, error: 'Please enter the email you use for the rested.' }, 400);
    if (!/^\d{4}$/.test(pin)) return json(request, { ok: false, error: 'Your PIN is 4 numbers.' }, 400);

    const salt = await getSalt(kv);
    const ek = await sha(salt + '|email|' + email);
    const pinHash = await sha(salt + '|pin|' + email + '|' + pin);
    const failKey = 'fail:' + ek + ':' + Math.floor(Date.now() / 3600000);
    const fails = Number(await kv.get(failKey)) || 0;
    if (fails >= MAX_WRONG_PIN_PER_HOUR)
      return json(request, { ok: false, error: 'Too many tries. Please wait an hour, or email evie@eviephillips.com for help.' }, 429);

    const acct = await kv.get('acct:' + ek, 'json');
    if (!acct) {
      const id = randomHex(24);
      await kv.put('acct:' + ek, JSON.stringify({ pin: pinHash, id, created: Date.now() }));
      return json(request, { ok: true, id, isNew: true });
    }
    if (acct.pin !== pinHash) {
      await kv.put(failKey, String(fails + 1), { expirationTtl: 7200 });
      return json(request, { ok: false, error: 'That PIN doesn’t match this email. Try again.' }, 401);
    }
    return json(request, { ok: true, id: acct.id, isNew: false });
  }

  if (d.action === 'push') {
    if (!validId(d.id)) return json(request, { ok: false, error: 'bad id' }, 400);
    const rec = (await kv.get('rec:' + d.id, 'json')) || { data: {}, updated: 0 };
    const data = merge(rec.data, cleanData(d.data));
    const updated = Date.now();
    const body = JSON.stringify({ data, updated });
    if (body.length > MAX_BYTES) return json(request, { ok: false, error: 'Too much to save.' }, 413);
    await kv.put('rec:' + d.id, body);
    return json(request, { ok: true, data, updated });
  }

  return json(request, { ok: false, error: 'unknown action' }, 400);
}
