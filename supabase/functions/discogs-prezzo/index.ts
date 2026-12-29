// Prezzo stimato Discogs per un'edizione.
// Trova l'edizione su Discogs (id Discogs se già noto, collegamento in MusicBrainz, poi codice a barre, poi N. catalogo)
// e restituisce i prezzi suggeriti da Discogs per ogni condizione, arrotondati all'euro.
//
// Accesso a Discogs: l'account collegato con "Collega Discogs" (OAuth, tabella "impostazioni"),
// oppure una chiave personale incollata nell'app, oppure il segreto DISCOGS_TOKEN su Supabase.
// Discogs dà i prezzi suggeriti solo se nel tuo account Discogs sono compilate le
// impostazioni venditore (Settings → Seller Settings, valuta EUR).

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const UA = 'LibreriaMusicale/1.0 (uso personale)';
const IMPOSTAZIONI_VENDITORE = 'https://www.discogs.com/settings/seller';

type Richiesta = {
  mbid?: string; // id dell'edizione su MusicBrainz
  release?: number; // id dell'edizione su Discogs (se già nota)
  artista?: string;
  titolo?: string;
  catno?: string;
  barcode?: string;
  formato?: string; // formato della app: Vinile LP, CD, Cassetta…
  condizione?: string; // condizioni del disco nell'app: Mint, Near Mint, VG+…
};

const risposta = (dati: unknown, status = 200) =>
  new Response(JSON.stringify(dati), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

/** token = intestazione Authorization già pronta (OAuth o chiave personale). */
async function discogs(path: string, token: string, diagnosi?: string[]) {
  const r = await fetch(`https://api.discogs.com${path}`, {
    // Con OAuth ogni chiamata vuole un codice monouso (nonce) e un orario nuovi
    headers: { 'User-Agent': UA, Authorization: token.startsWith('OAuth ') ? token
      .replace(/oauth_nonce="[^"]*"/, `oauth_nonce="${crypto.randomUUID().replace(/-/g, '')}"`)
      .replace(/oauth_timestamp="[^"]*"/, `oauth_timestamp="${Math.floor(Date.now() / 1000)}"`) : token },
  });
  if (diagnosi) {
    const testo = await r.clone().text();
    diagnosi.push(`${path.split('?')[0]} → ${r.status} ${testo.slice(0, 300)}`);
  }
  // Discogs dà i prezzi suggeriti solo a chi ha compilato le impostazioni venditore
  if (!r.ok && /seller settings/i.test(await r.clone().text())) throw new Error('impostazioni_venditore');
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

/** Cerca l'edizione su Discogs: prima il codice a barre, poi il N. catalogo, poi il titolo (sempre con artista e formato). */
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
  // ultimo tentativo: solo artista e titolo (per i dischi senza codice a barre né N. catalogo)
  if (q.titolo) tentativi.push({ release_title: q.titolo });
  for (const t of tentativi) {
    const p = new URLSearchParams(base);
    for (const [k, v] of Object.entries(t)) p.set(k, v);
    const j = await discogs(`/database/search?${p}`, token);
    const id = j?.results?.[0]?.id;
    if (id) return Number(id);
  }
  return null;
}

/** Intestazione Authorization per l'utente che chiama (con i suoi permessi: legge solo la propria riga). */
async function chiaveUtente(req: Request): Promise<string | null> {
  const url = Deno.env.get('SUPABASE_URL');
  const apikey = req.headers.get('apikey') ?? Deno.env.get('SUPABASE_ANON_KEY');
  const auth = req.headers.get('Authorization');
  if (!url || !apikey || !auth) return null;
  const r = await fetch(`${url}/rest/v1/impostazioni?select=discogs_token,discogs_oauth_token,discogs_oauth_secret&limit=1`, {
    headers: { apikey, Authorization: auth },
  });
  if (!r.ok) return null;
  const [riga] = await r.json();
  const ck = Deno.env.get('DISCOGS_CONSUMER_KEY'), cs = Deno.env.get('DISCOGS_CONSUMER_SECRET');
  if (riga?.discogs_oauth_token && riga?.discogs_oauth_secret && ck && cs) {
    const campi: Record<string, string> = {
      oauth_consumer_key: ck, oauth_nonce: crypto.randomUUID().replace(/-/g, ''), oauth_token: riga.discogs_oauth_token,
      oauth_signature: `${cs}&${riga.discogs_oauth_secret}`, oauth_signature_method: 'PLAINTEXT',
      oauth_timestamp: String(Math.floor(Date.now() / 1000)),
    };
    return 'OAuth ' + Object.entries(campi).map(([k, v]) => `${k}="${encodeURIComponent(v)}"`).join(', ');
  }
  const t = riga?.discogs_token?.trim();
  return t ? `Discogs token=${t}` : null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const globale = Deno.env.get('DISCOGS_TOKEN');
  const token = (await chiaveUtente(req)) ?? (globale ? `Discogs token=${globale}` : null);
  if (!token) return risposta({ errore: 'manca_chiave', messaggio: 'Collega il tuo account Discogs.' });

  let q: Richiesta;
  try { q = await req.json(); } catch { return risposta({ errore: 'richiesta' }, 400); }

  try {
    const id = (Number(q.release) > 0 ? Number(q.release) : null) ?? (q.mbid ? await daMusicBrainz(q.mbid) : null) ?? (await cerca(q, token));
    if (!id) return risposta({ errore: 'non_trovata', messaggio: 'Edizione non trovata su Discogs.' });

    const url = `https://www.discogs.com/release/${id}`;
    const diagnosi: string[] = [`release ${id} (accesso ${token.startsWith('OAuth') ? 'OAuth' : 'chiave'})`];
    const sugg = await discogs(`/marketplace/price_suggestions/${id}`, token, diagnosi).finally(() => console.log('diagnosi', JSON.stringify(diagnosi)));
    // Discogs dà un prezzo suggerito per ogni condizione (da Mint a Poor):
    // li restituisco tutti con i nomi usati dall'app, arrotondati all'euro; l'app usa Near Mint
    // (valore di un disco in ottime condizioni, qualunque sia la condizione della propria copia).
    const NOMI: [RegExp, string][] = [[/^Mint/, 'Mint'], [/^Near Mint/, 'Near Mint'], [/\(VG\+\)/, 'VG+'],
      [/\(VG\)/, 'VG'], [/^Good \(G\)/, 'Good'], [/^Fair/, 'Fair'], [/^Poor/, 'Poor']];
    const prezzi: Record<string, number> = {};
    let valuta = 'EUR';
    for (const [chiave, x] of Object.entries(sugg ?? {}) as [string, any][]) {
      const v = Number(x?.value);
      const nome = NOMI.find(([re]) => re.test(chiave))?.[1];
      if (nome && Number.isFinite(v) && v > 0) { prezzi[nome] = Math.round(v); valuta = x?.currency ?? valuta; }
    }
    const condizione = q.condizione && prezzi[q.condizione] != null ? q.condizione : 'Near Mint';
    if (prezzi[condizione] == null) {
      return risposta({
        errore: 'senza_prezzi', discogs_id: id, url,
        messaggio: 'Discogs non ha prezzi suggeriti per questa edizione.',
      });
    }
    return risposta({ discogs_id: id, url, prezzo: prezzi[condizione], condizione, prezzi, valuta });
  } catch (e) {
    const m = String((e as Error).message ?? e);
    if (m === 'impostazioni_venditore') return risposta({
      errore: 'impostazioni_venditore', url: IMPOSTAZIONI_VENDITORE,
      messaggio: 'Su Discogs mancano le impostazioni venditore: compilale (valuta EUR) e riprova. Non devi mettere in vendita nulla.',
    });
    if (m === 'chiave_non_valida') return risposta({ errore: 'chiave_non_valida', messaggio: 'Discogs rifiuta la richiesta: ricollega l’account oppure controlla le impostazioni venditore.' });
    return risposta({ errore: 'discogs', messaggio: m }, 502);
  }
});
