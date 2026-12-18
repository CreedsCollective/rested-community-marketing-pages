// Cloudflare Pages Function: /api/rested-lead (project rested-lesson-saves)
// Cross-device saving for FREE lead magnets (first one: Stack Your Joy, free.eviephillips.com/joy).
// Kept apart from member lesson saves: every key here starts with "lead:".
// Community: the rested (NOT Builders' Circle).
//
// How a lead gets back in on another device: no PIN. We email her a private link
// (https://free.eviephillips.com/joy/?k=<id>) through GoHighLevel. The id is only ever
// sent to her email or to the device where she first signed up.
//
// KV keys (namespace RESTED_SAVES, shared salt __salt)
//   lead:acct:<sha(email)>   { id, fname, created, magnets: [..] }
//   lead:rec:<id>            { data: { key: { v, t } }, updated }
//   lead:mail:<sha(email)>:<hour>  resend counter (expires)
//   lead:mc:<ManyChat id>    { id, created }   arrivals from the ManyChat DM link (?src=manychat&mc=)
//   lead:cid:<GHL contact id> { id, created }  arrivals from the GHL email link (?src=email&cid=)
//   lead:mail:<mc|cid key>:<hour>  resend counter for those
//
// POST {action:"arrive", mc | cid, src}   (name + email already in GHL; no sign-up card)
//      new id          -> { ok, id, isNew:true }
//      known cid       -> { ok, id, isNew:false }   (cid came from her own email, so it's her key)
//      known mc        -> { ok, isNew:false, emailed:true }  (GHL gets event "resume" + resume_url; id NOT returned)
// POST {action:"phone", id?, mc | cid, phone, sms_consent, ...}  -> GHL event "phone_added"
//
// POST {action:"start", email, fname, phone, sms_consent, magnet, src, plan}
//      new email      -> { ok, id, isNew:true }   (GHL gets event "signup" with resume_url)
//      known email    -> { ok, isNew:false }      (GHL gets event "resume" with resume_url; id NOT returned)
// GET  ?id=<id>                       -> { ok, data, updated }
// POST {action:"push", id, data}      -> { ok, data, updated }  (newest wins per key)

// GoHighLevel inbound webhook (sub-account: The Rested by Evie Phillips).
// Paste the URL from the workflow's "Inbound Webhook" trigger. Empty = saves still work, no emails.
const GHL_LEAD_WEBHOOK = 'https://services.leadconnectorhq.com/hooks/ebn8NIxVfcEZE8iqS3r4/webhook-trigger/58ff6c7a-07f1-4088-9152-034dee1f3b4f';
const GHL_TAG = 'rested | lead | stack your joy';
const RESUME_BASE = 'https://free.eviephillips.com/joy/';
const MAX_BYTES = 256 * 1024;
const MAX_MAILS_PER_HOUR = 3;

const cors = (request) => ({
  'access-control-allow-origin': request.headers.get('origin') || '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
  'access-control-max-age': '86400',
  vary: 'origin',
});
const json = (request, body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...cors(request) },
  });
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha = async (s) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const randomHex = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const okRef = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{3,64}$/.test(v);
const validId = (id) => typeof id === 'string' && /^[0-9a-f]{48}$/.test(id);
const str = (v, n) => String(v == null ? '' : v).trim().slice(0, n);

async function getSalt(kv) {
  let salt = await kv.get('__salt');
  if (!salt) { salt = randomHex(32); await kv.put('__salt', salt); }
  return salt;
}
function cleanData(d) {
  const out = {};
  if (!d || typeof d !== 'object') return out;
  for (const [k, e] of Object.entries(d)) {
    if (!/^rested-[a-z0-9-]{1,80}$/.test(k) || !e || typeof e !== 'object') continue;
    const t = Number(e.t) || 0;
    if (e.v === null) out[k] = { v: null, t };
    else if (typeof e.v === 'string') out[k] = { v: e.v, t };
  }
  return out;
}
function merge(a, b) {
  const out = { ...a };
  for (const [k, e] of Object.entries(b)) {
    if (!out[k]) { out[k] = e; continue; }
    if ((e.t || 0) >= (out[k].t || 0)) out[k] = e;
  }
  return out;
}
async function tellGhl(payload) {
  if (!GHL_LEAD_WEBHOOK) return false;
  try {
    const r = await fetch(GHL_LEAD_WEBHOOK, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
    });
    return r.ok;
  } catch { return false; }
}

export async function onRequestOptions({ request }) {
  return new Response(null, { status: 204, headers: cors(request) });
}

export async function onRequestGet({ request, env }) {
  const kv = env.RESTED_SAVES;
  if (!kv) return json(request, { ok: false, error: 'not set up' }, 503);
  const id = new URL(request.url).searchParams.get('id');
  if (!validId(id)) return json(request, { ok: false, error: 'bad id' }, 400);
  const rec = await kv.get('lead:rec:' + id, 'json');
  if (!rec) return json(request, { ok: false, error: 'not found' }, 404);
  return json(request, { ok: true, data: rec.data, updated: rec.updated });
}

export async function onRequestPost({ request, env, waitUntil }) {
  const kv = env.RESTED_SAVES;
  if (!kv) return json(request, { ok: false, error: 'not set up' }, 503);
  const raw = await request.text();
  if (raw.length > MAX_BYTES) return json(request, { ok: false, error: 'Too much to save.' }, 413);
  let d;
  try { d = JSON.parse(raw); } catch { return json(request, { ok: false, error: 'Please try again.' }, 400); }

  if (d.action === 'start') {
    const email = str(d.email, 254).toLowerCase();
    const fname = str(d.fname, 60);
    if (!fname) return json(request, { ok: false, error: 'Add your first name.' }, 400);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json(request, { ok: false, error: 'That email doesn’t look right.' }, 400);
    if (d.consent !== true) return json(request, { ok: false, error: 'Tick the box so I have your OK to email you.' }, 400);

    const salt = await getSalt(kv);
    const ek = await sha(salt + '|lead|' + email);
    const magnet = str(d.magnet, 60) || 'Stack Your Joy';
    const base = {
      mc: '', cid: '',
      first_name: fname, email, phone: str(d.phone, 30), sms_consent: d.sms_consent === true, consent: true,
      sms_consent_text: str(d.sms_consent_text, 800), email_consent_text: str(d.email_consent_text, 400),
      consent_at: new Date().toISOString(), consent_ip: request.headers.get('cf-connecting-ip') || '', page_url: str(d.page_url, 200), tag: GHL_TAG, community: 'the rested',
      lead_magnet: magnet, source: str(d.src, 40) || 'direct',
      joys: str(d.joys, 600), stacks: str(d.stacks, 1200), plan: str(d.plan, 6000), prompt: str(d.prompt, 6000),
    };
    const acct = await kv.get('lead:acct:' + ek, 'json');

    if (!acct) {
      const id = randomHex(24);
      await kv.put('lead:acct:' + ek, JSON.stringify({ id, fname, created: Date.now(), magnets: [magnet] }));
      await kv.put('lead:rec:' + id, JSON.stringify({ data: cleanData(d.data), updated: Date.now() }));
      const p = tellGhl({ ...base, event: 'signup', resume_url: RESUME_BASE + '?k=' + id });
      if (waitUntil) waitUntil(p); else await p;
      return json(request, { ok: true, id, isNew: true });
    }

    // Known email on a new device: email her the link, never hand the id to this device.
    const mk = 'lead:mail:' + ek + ':' + Math.floor(Date.now() / 3600000);
    const sent = Number(await kv.get(mk)) || 0;
    if (sent >= MAX_MAILS_PER_HOUR) return json(request, { ok: true, isNew: false, throttled: true });
    await kv.put(mk, String(sent + 1), { expirationTtl: 7200 });
    const p = tellGhl({ ...base, event: 'resume', resume_url: RESUME_BASE + '?k=' + acct.id });
    if (waitUntil) waitUntil(p); else await p;
    return json(request, { ok: true, isNew: false });
  }

  if (d.action === 'arrive' || d.action === 'phone') {
    const mc = okRef(d.mc) ? d.mc : '';
    const cid = okRef(d.cid) ? d.cid : '';
    if (!mc && !cid) return json(request, { ok: false, error: 'missing id' }, 400);
    const refKey = mc ? 'lead:mc:' + mc : 'lead:cid:' + cid;
    const src = str(d.src, 40) || (mc ? 'manychat' : 'email');
    const common = { mc, cid, source: src, tag: GHL_TAG, community: 'the rested', lead_magnet: 'Stack Your Joy' };
    const ref = await kv.get(refKey, 'json');

    if (d.action === 'arrive') {
      if (!ref) {
        const id = randomHex(24);
        await kv.put(refKey, JSON.stringify({ id, created: Date.now() }));
        await kv.put('lead:rec:' + id, JSON.stringify({ data: cleanData(d.data), updated: Date.now(), mc, cid }));
        return json(request, { ok: true, id, isNew: true });
      }
      if (!mc) return json(request, { ok: true, id: ref.id, isNew: false });
      const mk = 'lead:mail:' + refKey + ':' + Math.floor(Date.now() / 3600000);
      const sent = Number(await kv.get(mk)) || 0;
      if (sent >= MAX_MAILS_PER_HOUR) return json(request, { ok: true, isNew: false, throttled: true });
      await kv.put(mk, String(sent + 1), { expirationTtl: 7200 });
      const p = tellGhl({ ...common, event: 'resume', resume_url: RESUME_BASE + '?k=' + ref.id });
      if (waitUntil) waitUntil(p); else await p;
      return json(request, { ok: true, isNew: false, emailed: true });
    }

    // phone
    if (!ref) return json(request, { ok: false, error: 'not found' }, 404);
    const digits = str(d.phone, 30).replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15) return json(request, { ok: false, error: 'Add your mobile number, area code included.' }, 400);
    const p = tellGhl({
      ...common, event: 'phone_added', phone: str(d.phone, 30), sms_consent: d.sms_consent === true,
      sms_consent_text: d.sms_consent === true ? str(d.sms_consent_text, 800) : '',
      consent_at: new Date().toISOString(), consent_ip: request.headers.get('cf-connecting-ip') || '',
      page_url: str(d.page_url, 200), resume_url: RESUME_BASE + '?k=' + ref.id,
    });
    if (waitUntil) waitUntil(p); else await p;
    return json(request, { ok: true });
  }

  if (d.action === 'push') {
    if (!validId(d.id)) return json(request, { ok: false, error: 'bad id' }, 400);
    const rec = await kv.get('lead:rec:' + d.id, 'json');
    if (!rec) return json(request, { ok: false, error: 'not found' }, 404);
    const data = merge(rec.data, cleanData(d.data));
    const updated = Date.now();
    await kv.put('lead:rec:' + d.id, JSON.stringify({ data, updated }));
    return json(request, { ok: true, data, updated });
  }

  return json(request, { ok: false, error: 'unknown action' }, 400);
}
