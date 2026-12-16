// Collegamento diretto a Spotify: trova l'album (o il brano) esatto e restituisce il suo indirizzo.
// Usa le chiavi dell'app Spotify (segreti SPOTIFY_CLIENT_ID e SPOTIFY_CLIENT_SECRET su Supabase),
// con l'accesso "client credentials": non serve l'account Spotify di chi usa l'app.
// Se non trova una corrispondenza sicura risponde { url: null } e l'app apre la ricerca di Spotify.
//
//  { artista, album }                         → album esatto { url, uri }
//  { artista, album, brano }                  → brano esatto { url, uri }
//  { azione:'cerca', artista, album, tracce } → album e le sue tracce in una volta:
//                                               { album:{url,uri}|null, tracce:[{url,uri}|null…] }
//  { azione:'riproduci', uri, traccia? }      → avvia l'album (dalla traccia indicata) sul dispositivo Spotify
//                                               attivo, con l'account collegato ("Collega Spotify", Premium)

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const risposta = (dati: unknown, status = 200) =>
  new Response(JSON.stringify(dati), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

type Richiesta = { azione?: string; artista?: string; album?: string; brano?: string; tracce?: string[]; uri?: string; traccia?: string };

// Il gettone Spotify dura un'ora: lo tengo finché è valido
let gettone: { valore: string; scade: number } | null = null;
async function accesso(): Promise<string | null> {
  if (gettone && gettone.scade > Date.now() + 60_000) return gettone.valore;
  const id = Deno.env.get('SPOTIFY_CLIENT_ID'), segreto = Deno.env.get('SPOTIFY_CLIENT_SECRET');
  if (!id || !segreto) return null;
  const r = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { Authorization: `Basic ${btoa(`${id}:${segreto}`)}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials',
  });
  if (!r.ok) throw new Error(`chiavi_non_valide ${r.status} ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  gettone = { valore: j.access_token, scade: Date.now() + (j.expires_in ?? 3600) * 1000 };
  return gettone.valore;
}

// Confronto "largo": minuscole, senza accenti, senza (Remaster), [Deluxe], - 2011 Remaster…
const norm = (s = '') => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/\s*[([][^)\]]*(remaster|deluxe|edition|version|anniversary|expanded|bonus|mono|stereo|mix)[^)\]]*[)\]]/g, '')
  .replace(/\s+-\s+.*(remaster|version|mix|edit|live|mono|stereo).*$/g, '')
  .replace(/[^a-z0-9]+/g, ' ').trim();

// Somiglianza 0…1 tra due nomi (tollera piccoli errori di battitura: "Alice in Chian" ≈ "Alice in Chains")
function somiglianza(x: string, y: string) {
  if (x === y) return 1;
  if (!x || !y) return 0;
  let prima = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const riga = [i];
    for (let j = 1; j <= y.length; j++) {
      riga[j] = Math.min(prima[j] + 1, riga[j - 1] + 1, prima[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    }
    prima = riga;
  }
  return 1 - prima[y.length] / Math.max(x.length, y.length);
}
const stessoArtista = (x: any, a: string) => (x.artists ?? []).some((y: any) => {
  const n = norm(y.name);
  return n === a || n.includes(a) || a.includes(n) || somiglianza(n, a) >= 0.75;
});

async function cerca(token: string, q: string, tipo: 'album' | 'track') {
  const p = new URLSearchParams({ q, type: tipo, market: 'IT', limit: '10' });
  let r = await fetch(`https://api.spotify.com/v1/search?${p}`, { headers: { Authorization: `Bearer ${token}` } });
  if (r.status === 400) { // Spotify ha ridotto il massimo per le app in sviluppo: riprovo con il valore predefinito
    p.delete('limit');
    r = await fetch(`https://api.spotify.com/v1/search?${p}`, { headers: { Authorization: `Bearer ${token}` } });
  }
  if (r.status === 401) { gettone = null; throw new Error('chiavi_non_valide 401'); }
  if (!r.ok) throw new Error(`Spotify ${r.status} ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  return (tipo === 'album' ? j.albums?.items : j.tracks?.items) ?? [];
}

async function api(token: string, path: string, init: RequestInit = {}) {
  return fetch(`https://api.spotify.com/v1${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) } });
}

// Trova l'album: titolo uguale (senza "Remaster" ecc.) e stesso artista; a parità preferisce gli album veri
async function trovaAlbum(token: string, artista: string, album: string) {
  const a = norm(artista), al = norm(album);
  const artistaOk = (x: any) => stessoArtista(x, a);
  for (const query of [`album:${album} artist:${artista}`, `${artista} ${album}`]) {
    const ris = await cerca(token, query, 'album');
    const punti = (x: any) => (artistaOk(x) ? 2 : 0) + (norm(x.name) === al ? 3 : norm(x.name).startsWith(al) ? 1 : 0)
      + (x.album_type === 'album' ? 0.5 : 0);
    const m = ris.map((x: any, i: number) => [x, punti(x) - i / 100]).filter(([, p]: any) => p >= 4.5).sort((p: any, s: any) => s[1] - p[1])[0]?.[0];
    if (m) return m;
  }
  return null;
}

// Tracce dell'album su Spotify (anche oltre 50)
async function tracceAlbum(token: string, id: string) {
  const tutte: any[] = [];
  let path: string | null = `/albums/${id}/tracks?limit=20&market=IT`;
  while (path && tutte.length < 300) {
    const r = await api(token, path);
    if (!r.ok) break;
    const j = await r.json();
    tutte.push(...(j.items ?? []));
    path = j.next ? j.next.replace('https://api.spotify.com/v1', '') : null;
  }
  return tutte;
}

// Accesso dell'utente collegato (dal suo refresh token, letto con i suoi permessi)
async function accessoUtente(req: Request): Promise<string | null> {
  const url = Deno.env.get('SUPABASE_URL'), apikey = req.headers.get('apikey'), auth = req.headers.get('Authorization');
  if (!url || !apikey || !auth) return null;
  const r = await fetch(`${url}/rest/v1/impostazioni?select=spotify_refresh&limit=1`, { headers: { apikey, Authorization: auth } });
  if (!r.ok) return null;
  const refresh = (await r.json())?.[0]?.spotify_refresh;
  if (!refresh) return null;
  const id = Deno.env.get('SPOTIFY_CLIENT_ID'), segreto = Deno.env.get('SPOTIFY_CLIENT_SECRET');
  const t = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { Authorization: `Basic ${btoa(`${id}:${segreto}`)}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh }),
  });
  const j = await t.json().catch(() => ({}));
  if (!t.ok) { console.log('refresh', t.status, JSON.stringify(j).slice(0, 200)); throw new Error('scollegato'); }
  // Spotify a volte rinnova anche il refresh token: lo salvo (con i permessi dell'utente)
  if (j.refresh_token && j.refresh_token !== refresh) {
    await fetch(`${url}/rest/v1/impostazioni?spotify_refresh=not.is.null`, {
      method: 'PATCH', headers: { apikey, Authorization: auth, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ spotify_refresh: j.refresh_token }),
    }).catch(() => {});
  }
  return j.access_token;
}

async function riproduci(req: Request, uri: string, traccia?: string) {
  if (!/^spotify:(album|track):[A-Za-z0-9]+$/.test(uri) || (traccia && !/^spotify:track:[A-Za-z0-9]+$/.test(traccia))) {
    return risposta({ errore: 'richiesta' }, 400);
  }
  let token: string | null;
  try { token = await accessoUtente(req); } catch { return risposta({ errore: 'non_collegato', messaggio: 'Il collegamento a Spotify è scaduto: ricollega Spotify.' }); }
  if (!token) return risposta({ errore: 'non_collegato', messaggio: 'Collega Spotify per avviare la riproduzione.' });
  const corpo = uri.startsWith('spotify:track:') ? { uris: [uri] } : { context_uri: uri, ...(traccia ? { offset: { uri: traccia } } : {}) };
  const suona = (dispositivo?: string) => api(token!, `/me/player/play${dispositivo ? `?device_id=${encodeURIComponent(dispositivo)}` : ''}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo),
  });
  let r = await suona();
  let nome = '';
  if (r.status === 404) {
    // Nessun dispositivo attivo: uso il primo dispositivo Spotify acceso (Mac, telefono, casse…)
    const d = await api(token, '/me/player/devices').then((x) => (x.ok ? x.json() : null)).catch(() => null);
    const disp = (d?.devices ?? []).find((x: any) => !x.is_restricted);
    if (!disp) return risposta({ errore: 'nessun_dispositivo', messaggio: 'Apri Spotify sul Mac o sul telefono e riprova.' });
    nome = disp.name;
    r = await suona(disp.id);
  }
  if (r.ok || r.status === 204 || r.status === 202) {
    if (!nome) {
      const st = await api(token, '/me/player').then((x) => (x.ok && x.status !== 204 ? x.json() : null)).catch(() => null);
      nome = st?.device?.name ?? '';
    }
    return risposta({ ok: true, dispositivo: nome });
  }
  const testo = await r.text();
  console.log('play', r.status, testo.slice(0, 300));
  if (r.status === 403) return risposta({ errore: 'premium', messaggio: 'Spotify permette di avviare la musica dalle app solo con un account Premium.' });
  if (r.status === 401) return risposta({ errore: 'non_collegato', messaggio: 'Il collegamento a Spotify è scaduto: ricollega Spotify.' });
  return risposta({ errore: 'spotify', messaggio: `Spotify non ha avviato la riproduzione (${r.status}).` });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  let q: Richiesta;
  try { q = await req.json(); } catch { return risposta({ errore: 'richiesta' }, 400); }
  if (q.azione === 'riproduci') {
    try { return await riproduci(req, q.uri ?? '', q.traccia); }
    catch (e) { console.log('riproduci errore', String(e)); return risposta({ errore: 'spotify', messaggio: 'Spotify non risponde: riprova.' }, 502); }
  }
  const artista = (q.artista ?? '').trim(), album = (q.album ?? '').trim(), brano = (q.brano ?? '').trim();
  if (!artista || (!album && !brano)) return risposta({ errore: 'richiesta' }, 400);

  try {
    const token = await accesso();
    if (!token) return risposta({ errore: 'manca_chiave', url: null, messaggio: 'Mancano le chiavi Spotify su Supabase.' });
    if (q.azione === 'cerca') {
      const m = await trovaAlbum(token, artista, album);
      const titoli = (q.tracce ?? []).slice(0, 300).map((t) => String(t ?? ''));
      if (!m) return risposta({ album: null, tracce: titoli.map(() => null) });
      const sp = await tracceAlbum(token, m.id);
      const usate = new Set<number>();
      // Ogni traccia del disco: titolo uguale, poi titolo che inizia uguale, poi stessa posizione
      const trovate = titoli.map((t, i) => {
        const n = norm(t);
        let k = sp.findIndex((x, j) => !usate.has(j) && norm(x.name) === n);
        if (k < 0 && n) k = sp.findIndex((x, j) => !usate.has(j) && (norm(x.name).startsWith(n) || n.startsWith(norm(x.name))));
        if (k < 0 && sp.length === titoli.length && !usate.has(i)) k = i;
        if (k < 0) return null;
        usate.add(k);
        return { url: sp[k].external_urls?.spotify ?? null, uri: sp[k].uri };
      });
      return risposta({ album: { url: m.external_urls?.spotify ?? null, uri: m.uri, nome: m.name }, tracce: trovate });
    }
    const a = norm(artista), al = norm(album), br = norm(brano);
    const artistaOk = (x: any) => stessoArtista(x, a);

    if (brano) {
      // Brano: prima con l'album, poi senza; vince quello con titolo uguale e, se possibile, dello stesso album
      for (const query of [`track:${brano} artist:${artista}${album ? ` album:${album}` : ''}`, `track:${brano} artist:${artista}`, `${artista} ${brano}`]) {
        const ris = await cerca(token, query, 'track');
        const punti = (x: any) => (artistaOk(x) ? 2 : 0) + (norm(x.name) === br ? 3 : norm(x.name).startsWith(br) ? 1 : 0)
          + (al && norm(x.album?.name) === al ? 2 : 0) + (x.album?.album_type === 'album' ? 0.5 : 0);
        const m = ris.map((x: any, i: number) => [x, punti(x) - i / 100]).filter(([, p]: any) => p >= 4.5).sort((p: any, s: any) => s[1] - p[1])[0]?.[0];
        if (m) return risposta({ url: m.external_urls?.spotify ?? null, uri: m.uri, nome: m.name, album: m.album?.name });
      }
      return risposta({ url: null });
    }

    const m = await trovaAlbum(token, artista, album);
    if (m) return risposta({ url: m.external_urls?.spotify ?? null, uri: m.uri, nome: m.name });
    return risposta({ url: null });
  } catch (e) {
    const m = String((e as Error).message ?? e);
    console.log('spotify-link errore', m);
    if (m.startsWith('chiavi_non_valide')) return risposta({ errore: 'chiavi_non_valide', url: null, messaggio: 'Spotify rifiuta le chiavi: controlla Client ID e Client secret su Supabase.' });
    return risposta({ errore: 'spotify', url: null, messaggio: m }, 502);
  }
});
