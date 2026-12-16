// Collegamento diretto a Spotify: trova l'album (o il brano) esatto e restituisce il suo indirizzo.
// Usa le chiavi dell'app Spotify (segreti SPOTIFY_CLIENT_ID e SPOTIFY_CLIENT_SECRET su Supabase),
// con l'accesso "client credentials": non serve l'account Spotify di chi usa l'app.
// Se non trova una corrispondenza sicura risponde { url: null } e l'app apre la ricerca di Spotify.

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const risposta = (dati: unknown, status = 200) =>
  new Response(JSON.stringify(dati), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

type Richiesta = { artista?: string; album?: string; brano?: string };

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

async function cerca(token: string, q: string, tipo: 'album' | 'track') {
  const p = new URLSearchParams({ q, type: tipo, market: 'IT', limit: '20' });
  const r = await fetch(`https://api.spotify.com/v1/search?${p}`, { headers: { Authorization: `Bearer ${token}` } });
  if (r.status === 401) { gettone = null; throw new Error('chiavi_non_valide 401'); }
  if (!r.ok) throw new Error(`Spotify ${r.status} ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  return (tipo === 'album' ? j.albums?.items : j.tracks?.items) ?? [];
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  let q: Richiesta;
  try { q = await req.json(); } catch { return risposta({ errore: 'richiesta' }, 400); }
  const artista = (q.artista ?? '').trim(), album = (q.album ?? '').trim(), brano = (q.brano ?? '').trim();
  if (!artista || (!album && !brano)) return risposta({ errore: 'richiesta' }, 400);

  try {
    const token = await accesso();
    if (!token) return risposta({ errore: 'manca_chiave', url: null, messaggio: 'Mancano le chiavi Spotify su Supabase.' });
    const a = norm(artista), al = norm(album), br = norm(brano);
    const artistaOk = (x: any) => (x.artists ?? []).some((y: any) => norm(y.name) === a || norm(y.name).includes(a) || a.includes(norm(y.name)));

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

    // Album: titolo uguale (senza "Remaster" ecc.) e stesso artista; a parità preferisce gli album veri
    for (const query of [`album:${album} artist:${artista}`, `${artista} ${album}`]) {
      const ris = await cerca(token, query, 'album');
      const punti = (x: any) => (artistaOk(x) ? 2 : 0) + (norm(x.name) === al ? 3 : norm(x.name).startsWith(al) ? 1 : 0)
        + (x.album_type === 'album' ? 0.5 : 0);
      const m = ris.map((x: any, i: number) => [x, punti(x) - i / 100]).filter(([, p]: any) => p >= 4.5).sort((p: any, s: any) => s[1] - p[1])[0]?.[0];
      if (m) return risposta({ url: m.external_urls?.spotify ?? null, uri: m.uri, nome: m.name });
    }
    return risposta({ url: null });
  } catch (e) {
    const m = String((e as Error).message ?? e);
    console.log('spotify-link errore', m);
    if (m.startsWith('chiavi_non_valide')) return risposta({ errore: 'chiavi_non_valide', url: null, messaggio: 'Spotify rifiuta le chiavi: controlla Client ID e Client secret su Supabase.' });
    return risposta({ errore: 'spotify', url: null, messaggio: m }, 502);
  }
});
