// Prezzo stimato Discogs per un'edizione.
// Trova l'edizione su Discogs (collegamento in MusicBrainz, poi codice a barre, poi N. catalogo)
// e restituisce la media dei prezzi suggeriti da Discogs per le varie condizioni, senza centesimi.
//
// La chiave personale Discogs la chiede l'app la prima volta e sta nella tabella "impostazioni"
// (leggibile solo dal proprietario). In alternativa: segreto DISCOGS_TOKEN su Supabase.
// Discogs dà i prezzi suggeriti solo se nel tuo account Discogs sono compilate le
// impostazioni venditore (Settings → Seller Settings, valuta EUR).

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const UA = 'LibreriaMusicale/1.0 (uso personale)';

type Richiesta = {
  mbid?: string; // id dell'edizione su MusicBrainz
  artista?: string;
  titolo?: string;
  catno?: string;
  barcode?: string;
  formato?: string; // formato della app: Vinile LP, CD, Cassetta…
};

const risposta = (dati: unknown, status = 200) =>
  new Response(JSON.stringify(dati), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

async function discogs(path: string, token: string) {
  const r = await fetch(`https://api.discogs.com${path}`, {
    headers: { 'User-Agent': UA, Authorization: `Discogs token=${token}` },
  });
  if (r.status === 404) return null;
  if (r.status === 401 || r.status === 403) throw new Error('chiave_non_valida');
  if (!r.ok) throw new Error(`Discogs ${r.status}`);
  return r.json();
}

/** Id Discogs dal collegamento presente nell'edizione MusicBrainz. */
async function daMusicBrainz(mbid: string): Promise<number | null> {
  const r = await fetch(`https://musicbrainz.org/ws/2/release/${encodeURIComponent(mbid)}?inc=url-rels&fmt=json`, {
    headers: { 'User-Agent': UA },
  });
  if (!r.ok) return null;
  const j = await r.json();
  for (const rel of j.relations ?? []) {
    const m = String(rel.url?.resource ?? '').match(/discogs\.com\/release\/(\d+)/);
    if (m) return Number(m[1]);
  }
  return null;
}

const formatoDiscogs = (f?: string) =>
  !f ? '' : /vinile/i.test(f) ? 'Vinyl' : /cd/i.test(f) ? 'CD' : /cassetta/i.test(f) ? 'Cassette' : '';

/** Cerca l'edizione su Discogs: prima il codice a barre, poi il N. catalogo (sempre con artista e formato). */
async function cerca(q: Richiesta, token: string): Promise<number | null> {
  const base = new URLSearchParams({ type: 'release', per_page: '5' });
  if (q.artista) base.set('artist', q.artista);
  const formato = formatoDiscogs(q.formato);
  if (formato) base.set('format', formato);
  const tentativi: Record<string, string>[] = [];
  if (q.barcode) tentativi.push({ barcode: q.barcode });
  for (const c of (q.catno ?? '').split(' / ').map((s) => s.trim()).filter(Boolean)) {
    tentativi.push({ catno: c, ...(q.titolo ? { release_title: q.titolo } : {}) });
  }
  for (const t of tentativi) {
    const p = new URLSearchParams(base);
    for (const [k, v] of Object.entries(t)) p.set(k, v);
    const j = await discogs(`/database/search?${p}`, token);
    const id = j?.results?.[0]?.id;
    if (id) return Number(id);
  }
  return null;
}

/** Chiave Discogs dell'utente che chiama (con i suoi permessi: legge solo la propria riga). */
async function chiaveUtente(req: Request): Promise<string | null> {
  const url = Deno.env.get('SUPABASE_URL');
  const apikey = req.headers.get('apikey') ?? Deno.env.get('SUPABASE_ANON_KEY');
  const auth = req.headers.get('Authorization');
  if (!url || !apikey || !auth) return null;
  const r = await fetch(`${url}/rest/v1/impostazioni?select=discogs_token&limit=1`, {
    headers: { apikey, Authorization: auth },
  });
  if (!r.ok) return null;
  const [riga] = await r.json();
  return riga?.discogs_token?.trim() || null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const token = (await chiaveUtente(req)) ?? Deno.env.get('DISCOGS_TOKEN');
  if (!token) return risposta({ errore: 'manca_chiave', messaggio: 'Serve la tua chiave Discogs.' });

  let q: Richiesta;
  try { q = await req.json(); } catch { return risposta({ errore: 'richiesta' }, 400); }

  try {
    const id = (q.mbid ? await daMusicBrainz(q.mbid) : null) ?? (await cerca(q, token));
    if (!id) return risposta({ errore: 'non_trovata', messaggio: 'Edizione non trovata su Discogs.' });

    const url = `https://www.discogs.com/release/${id}`;
    const sugg = await discogs(`/marketplace/price_suggestions/${id}`, token);
    const valori = Object.values(sugg ?? {})
      .map((x: any) => Number(x?.value))
      .filter((v) => Number.isFinite(v) && v > 0);
    if (!valori.length) {
      return risposta({
        errore: 'senza_prezzi', discogs_id: id, url,
        messaggio: 'Discogs non ha prezzi suggeriti per questa edizione (o mancano le impostazioni venditore).',
      });
    }
    const valuta = (Object.values(sugg)[0] as any)?.currency ?? 'EUR';
    const media = valori.reduce((a, b) => a + b, 0) / valori.length;
    return risposta({ discogs_id: id, url, prezzo: Math.trunc(media), valuta, condizioni: valori.length });
  } catch (e) {
    const m = String((e as Error).message ?? e);
    if (m === 'chiave_non_valida') return risposta({ errore: 'chiave_non_valida', messaggio: 'Discogs rifiuta la richiesta: chiave non valida oppure mancano le impostazioni venditore.' });
    return risposta({ errore: 'discogs', messaggio: m }, 502);
  }
});
