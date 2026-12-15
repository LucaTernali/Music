// "Collega Discogs": collegamento ufficiale (OAuth 1.0a) all'account Discogs dell'utente.
// L'utente accede su discogs.com con la sua password (l'app non la vede mai) e autorizza l'app.
//
//  POST {azione:'inizia', ritorno}  (utente collegato all'app) → { url } della pagina di autorizzazione Discogs
//  GET  ?oauth_token=…&oauth_verifier=…  ← ritorno da Discogs: salva il collegamento e torna all'app
//  POST {azione:'scollega'}         (utente collegato all'app) → rimuove il collegamento
//
// Segreti richiesti su Supabase: DISCOGS_CONSUMER_KEY e DISCOGS_CONSUMER_SECRET
// (dall'applicazione registrata su discogs.com → Settings → Developers).
// verify_jwt = false: il ritorno da Discogs arriva senza accesso; le azioni POST controllano l'utente qui.

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const UA = 'LibreriaMusicale/1.0 (uso personale)';
const URL_SB = Deno.env.get('SUPABASE_URL')!;
const CALLBACK = `${URL_SB}/functions/v1/discogs-collega`;
// Dove si può tornare dopo Discogs: la web app, la app Apple, prove in locale
const RITORNI = [/^https:\/\/lucaternali\.github\.io\/Music\//, /^libreriamusicale:\/\//, /^http:\/\/localhost(:\d+)?\//];

const json = (dati: unknown, status = 200) =>
  new Response(JSON.stringify(dati), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

function chiaveServizio(): string {
  try {
    const k = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default;
    if (k) return k;
  } catch { /* chiavi vecchie */ }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
}
/** Accesso al database con la chiave di servizio (solo dentro la funzione). */
async function db(path: string, init: RequestInit = {}) {
  const k = chiaveServizio();
  const h: Record<string, string> = { apikey: k, 'Content-Type': 'application/json', ...(init.headers as Record<string, string> ?? {}) };
  if (k.startsWith('eyJ')) h.Authorization = `Bearer ${k}`;
  const r = await fetch(`${URL_SB}/rest/v1/${path}`, { ...init, headers: h });
  if (!r.ok) throw new Error(`db ${r.status} ${await r.text()}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}

/** Utente dell'app che fa la richiesta (dal suo accesso). */
async function utente(req: Request): Promise<string | null> {
  const auth = req.headers.get('Authorization');
  const apikey = req.headers.get('apikey');
  if (!auth || !apikey) return null;
  const r = await fetch(`${URL_SB}/auth/v1/user`, { headers: { apikey, Authorization: auth } });
  if (!r.ok) return null;
  return (await r.json())?.id ?? null;
}

const ck = () => Deno.env.get('DISCOGS_CONSUMER_KEY') ?? '';
const cs = () => Deno.env.get('DISCOGS_CONSUMER_SECRET') ?? '';
const nonce = () => crypto.randomUUID().replace(/-/g, '');
const oauth = (campi: Record<string, string>) =>
  'OAuth ' + Object.entries(campi).map(([k, v]) => `${k}="${encodeURIComponent(v)}"`).join(', ');

async function discogsPost(path: string, auth: string) {
  const r = await fetch(`https://api.discogs.com${path}`, {
    method: 'POST',
    headers: { 'User-Agent': UA, Authorization: auth, 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  const testo = await r.text();
  if (!r.ok) throw new Error(`Discogs ${r.status}: ${testo.slice(0, 200)}`);
  return new URLSearchParams(testo);
}

const conParametri = (url: string, p: Record<string, string>) =>
  url + (url.includes('?') ? '&' : '?') + new URLSearchParams(p).toString();

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (!ck() || !cs()) return json({ errore: 'manca_app', messaggio: 'App Discogs non registrata su Supabase (DISCOGS_CONSUMER_KEY / SECRET).' });

  // ---------- Ritorno da Discogs ----------
  if (req.method === 'GET') {
    const q = new URL(req.url).searchParams;
    const token = q.get('oauth_token') ?? q.get('denied') ?? '';
    const righe = token ? await db(`discogs_collegamenti?req_token=eq.${encodeURIComponent(token)}&select=*`) : [];
    const c = righe?.[0];
    if (!c) return new Response('Collegamento Discogs scaduto o non valido. Torna all’app e riprova.', { status: 400 });
    await db(`discogs_collegamenti?req_token=eq.${encodeURIComponent(token)}`, { method: 'DELETE' });
    const vecchio = Date.now() - new Date(c.created_at).getTime() > 20 * 60 * 1000;
    if (q.get('denied') || !q.get('oauth_verifier') || vecchio) {
      return Response.redirect(conParametri(c.ritorno, { discogs: vecchio ? 'scaduto' : 'annullato' }), 302);
    }
    try {
      const acc = await discogsPost('/oauth/access_token', oauth({
        oauth_consumer_key: ck(), oauth_nonce: nonce(), oauth_token: token,
        oauth_signature: `${cs()}&${c.req_secret}`, oauth_signature_method: 'PLAINTEXT',
        oauth_timestamp: String(Math.floor(Date.now() / 1000)), oauth_verifier: q.get('oauth_verifier')!,
      }));
      const at = acc.get('oauth_token')!, as = acc.get('oauth_token_secret')!;
      // Nome utente Discogs, da mostrare nell'app
      const id = await fetch('https://api.discogs.com/oauth/identity', {
        headers: { 'User-Agent': UA, Authorization: oauth({
          oauth_consumer_key: ck(), oauth_nonce: nonce(), oauth_token: at,
          oauth_signature: `${cs()}&${as}`, oauth_signature_method: 'PLAINTEXT',
          oauth_timestamp: String(Math.floor(Date.now() / 1000)),
        }) },
      }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      await db('impostazioni?on_conflict=user_id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          user_id: c.user_id, discogs_oauth_token: at, discogs_oauth_secret: as,
          discogs_utente: id?.username ?? null, updated_at: new Date().toISOString(),
        }),
      });
      return Response.redirect(conParametri(c.ritorno, { discogs: 'ok', utente: id?.username ?? '' }), 302);
    } catch (e) {
      console.error(e);
      return Response.redirect(conParametri(c.ritorno, { discogs: 'errore' }), 302);
    }
  }

  // ---------- Azioni dall'app ----------
  const uid = await utente(req);
  if (!uid) return json({ errore: 'accesso', messaggio: 'Accedi all’app prima di collegare Discogs.' }, 401);
  let corpo: { azione?: string; ritorno?: string };
  try { corpo = await req.json(); } catch { return json({ errore: 'richiesta' }, 400); }

  if (corpo.azione === 'scollega') {
    await db(`impostazioni?user_id=eq.${uid}`, {
      method: 'PATCH', headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ discogs_oauth_token: null, discogs_oauth_secret: null, discogs_utente: null, discogs_token: null }),
    });
    return json({ ok: true });
  }

  if (corpo.azione === 'inizia') {
    const ritorno = corpo.ritorno ?? '';
    if (!RITORNI.some((r) => r.test(ritorno))) return json({ errore: 'ritorno', messaggio: 'Indirizzo di ritorno non ammesso.' }, 400);
    try {
      const rt = await discogsPost('/oauth/request_token', oauth({
        oauth_consumer_key: ck(), oauth_nonce: nonce(), oauth_signature: `${cs()}&`,
        oauth_signature_method: 'PLAINTEXT', oauth_timestamp: String(Math.floor(Date.now() / 1000)),
        oauth_callback: CALLBACK,
      }));
      const token = rt.get('oauth_token')!, secret = rt.get('oauth_token_secret')!;
      // pulizia dei collegamenti lasciati a metà
      await db(`discogs_collegamenti?created_at=lt.${new Date(Date.now() - 60 * 60 * 1000).toISOString()}`, { method: 'DELETE' });
      await db('discogs_collegamenti', {
        method: 'POST', headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ req_token: token, req_secret: secret, user_id: uid, ritorno }),
      });
      return json({ url: `https://www.discogs.com/oauth/authorize?oauth_token=${encodeURIComponent(token)}` });
    } catch (e) {
      console.error(e);
      return json({ errore: 'discogs', messaggio: 'Discogs non risponde: riprova tra poco.' }, 502);
    }
  }
  return json({ errore: 'azione' }, 400);
});
