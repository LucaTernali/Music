// "Collega Spotify": autorizzazione ufficiale (OAuth) all'account Spotify dell'utente,
// per avviare la riproduzione dall'app (serve Spotify Premium). La password la vede solo Spotify.
//
//  POST {azione:'inizia', ritorno}  (utente collegato all'app) → { url } della pagina di autorizzazione Spotify
//  GET  ?code=…&state=…             ← ritorno da Spotify: salva il collegamento e torna all'app
//  POST {azione:'scollega'}         (utente collegato all'app) → rimuove il collegamento
//
// Segreti su Supabase: SPOTIFY_CLIENT_ID e SPOTIFY_CLIENT_SECRET.
// Sulla dashboard Spotify l'indirizzo CALLBACK qui sotto va aggiunto ai "Redirect URIs".
// verify_jwt = false: il ritorno da Spotify arriva senza accesso; le azioni POST controllano l'utente qui.

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const URL_SB = Deno.env.get('SUPABASE_URL')!;
const CALLBACK = `${URL_SB}/functions/v1/spotify-collega`;
const PERMESSI = 'user-modify-playback-state user-read-playback-state';
// Dove si può tornare dopo Spotify: la web app, la app Apple, prove in locale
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

const id = () => Deno.env.get('SPOTIFY_CLIENT_ID') ?? '';
const segreto = () => Deno.env.get('SPOTIFY_CLIENT_SECRET') ?? '';
const conParametri = (url: string, p: Record<string, string>) =>
  url + (url.includes('?') ? '&' : '?') + new URLSearchParams(p).toString();

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (!id() || !segreto()) return json({ errore: 'manca_app', messaggio: 'Mancano le chiavi Spotify su Supabase.' });

  // ---------- Ritorno da Spotify ----------
  if (req.method === 'GET') {
    const q = new URL(req.url).searchParams;
    const stato = q.get('state') ?? '';
    const righe = stato ? await db(`spotify_collegamenti?stato=eq.${encodeURIComponent(stato)}&select=*`) : [];
    const c = righe?.[0];
    if (!c) return new Response('Collegamento Spotify scaduto o non valido. Torna all’app e riprova.', { status: 400 });
    await db(`spotify_collegamenti?stato=eq.${encodeURIComponent(stato)}`, { method: 'DELETE' });
    const vecchio = Date.now() - new Date(c.created_at).getTime() > 20 * 60 * 1000;
    if (q.get('error') || !q.get('code') || vecchio) {
      return Response.redirect(conParametri(c.ritorno, { spotify: vecchio ? 'scaduto' : 'annullato' }), 302);
    }
    try {
      const r = await fetch('https://accounts.spotify.com/api/token', {
        method: 'POST',
        headers: { Authorization: `Basic ${btoa(`${id()}:${segreto()}`)}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'authorization_code', code: q.get('code')!, redirect_uri: CALLBACK }),
      });
      const t = await r.json();
      if (!r.ok || !t.refresh_token) throw new Error(`token ${r.status} ${JSON.stringify(t).slice(0, 200)}`);
      // Nome dell'account Spotify, da mostrare nell'app
      const me = await fetch('https://api.spotify.com/v1/me', { headers: { Authorization: `Bearer ${t.access_token}` } })
        .then((x) => (x.ok ? x.json() : null)).catch(() => null);
      const nome = me?.display_name || me?.id || '';
      await db('impostazioni?on_conflict=user_id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ user_id: c.user_id, spotify_refresh: t.refresh_token, spotify_utente: nome || 'collegato', updated_at: new Date().toISOString() }),
      });
      return Response.redirect(conParametri(c.ritorno, { spotify: 'ok', utente: nome }), 302);
    } catch (e) {
      console.error(e);
      return Response.redirect(conParametri(c.ritorno, { spotify: 'errore' }), 302);
    }
  }

  // ---------- Azioni dall'app ----------
  const uid = await utente(req);
  if (!uid) return json({ errore: 'accesso', messaggio: 'Accedi all’app prima di collegare Spotify.' }, 401);
  let corpo: { azione?: string; ritorno?: string };
  try { corpo = await req.json(); } catch { return json({ errore: 'richiesta' }, 400); }

  if (corpo.azione === 'scollega') {
    await db(`impostazioni?user_id=eq.${uid}`, {
      method: 'PATCH', headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ spotify_refresh: null, spotify_utente: null }),
    });
    return json({ ok: true });
  }

  if (corpo.azione === 'inizia') {
    const ritorno = corpo.ritorno ?? '';
    if (!RITORNI.some((r) => r.test(ritorno))) return json({ errore: 'ritorno', messaggio: 'Indirizzo di ritorno non ammesso.' }, 400);
    const stato = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
    // pulizia dei collegamenti lasciati a metà
    await db(`spotify_collegamenti?created_at=lt.${new Date(Date.now() - 60 * 60 * 1000).toISOString()}`, { method: 'DELETE' });
    await db('spotify_collegamenti', {
      method: 'POST', headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ stato, user_id: uid, ritorno }),
    });
    const url = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({
      client_id: id(), response_type: 'code', redirect_uri: CALLBACK, scope: PERMESSI, state: stato,
    });
    return json({ url });
  }
  return json({ errore: 'azione' }, 400);
});
