// Importa da Discogs: legge la collezione dell'account collegato con "Collega Discogs".
//
//  { azione:'pagina', pagina }  → una pagina (100 dischi) della collezione, già convertita nei campi dell'app:
//                                 { utente, pagina, pagine, totale, dischi:[{ release, artista, titolo, anno,
//                                   formati:[…], etichetta, catno, genere, copertina, condizioni, note }] }
//  { azione:'tracce', release } → tracce e stampa di un'edizione:
//                                 { tracce:[{ n, titolo, durata? }], stampa:'1ª stampa inglese (1973)', genere }
//  { azione:'cerca', barcode | catno | testo } → edizioni trovate (per "Scansiona" in Aggiungi disco)
//  { azione:'release', release }  → tutti i dati di un'edizione (artista, titolo, formati, tracce, stampa, copertina…)
//  { azione:'copertina', url }  → l'immagine della copertina (solo dai server di Discogs)
//
// Discogs permette circa 60 richieste al minuto: l'app chiama una volta al secondo.

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const UA = 'LibreriaMusicale/1.0 (uso personale)';
const risposta = (dati: unknown, status = 200) =>
  new Response(JSON.stringify(dati), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const pausa = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Intestazione Authorization dell'utente che chiama (legge solo la propria riga di "impostazioni"). */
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
    return `OAUTH|${ck}|${cs}|${riga.discogs_oauth_token}|${riga.discogs_oauth_secret}`;
  }
  const t = riga?.discogs_token?.trim();
  return t ? `Discogs token=${t}` : null;
}

/** Intestazione per una chiamata: con OAuth ogni chiamata vuole un codice monouso e un orario nuovi. */
function intestazione(chiave: string) {
  if (!chiave.startsWith('OAUTH|')) return chiave;
  const [, ck, cs, tok, sec] = chiave.split('|');
  const campi: Record<string, string> = {
    oauth_consumer_key: ck, oauth_nonce: crypto.randomUUID().replace(/-/g, ''), oauth_token: tok,
    oauth_signature: `${cs}&${sec}`, oauth_signature_method: 'PLAINTEXT', oauth_timestamp: String(Math.floor(Date.now() / 1000)),
  };
  return 'OAuth ' + Object.entries(campi).map(([k, v]) => `${k}="${encodeURIComponent(v)}"`).join(', ');
}

async function discogs(path: string, chiave: string) {
  for (let tentativo = 0; ; tentativo++) {
    const r = await fetch(`https://api.discogs.com${path}`, { headers: { 'User-Agent': UA, Authorization: intestazione(chiave) } });
    if (r.status === 429 && tentativo < 3) { await pausa(3000 * (tentativo + 1)); continue; } // troppe richieste: aspetto
    if (r.status === 404) return null;
    if (r.status === 401 || r.status === 403) throw new Error('chiave_non_valida');
    if (!r.ok) throw new Error(`Discogs ${r.status}`);
    return r.json();
  }
}

// ---------- Conversione nei campi dell'app ----------
const senzaNumero = (s = '') => s.replace(/\s+\(\d+\)$/, '').trim(); // "Genesis (2)" → "Genesis"
const artisti = (lista: any[] = []) =>
  lista.map((a, i) => senzaNumero(a.anv || a.name) + (i < lista.length - 1 ? (a.join && a.join !== ',' ? ` ${a.join} ` : ', ') : '')).join('').trim();

/** Formati Discogs → formati dell'app (un'edizione può averne più di uno, es. vinile + CD). */
function formati(lista: any[] = []): string[] {
  const out = new Set<string>();
  for (const f of lista) {
    const nome = String(f.name ?? ''), d = (f.descriptions ?? []).map(String);
    if (/vinyl|acetate|lathe/i.test(nome)) {
      if (d.some((x: string) => /7"/.test(x))) out.add('Vinile 7"');
      else if (d.includes('LP') || !d.some((x: string) => /12"|10"/.test(x))) out.add('Vinile LP');
      else out.add('Vinile 12"');
    } else if (/^(CD|CDr|SACD|Hybrid|Blu-spec CD|SHM-CD|HQCD)/i.test(nome)) out.add('CD');
    else if (/cassette/i.test(nome)) out.add('Cassetta');
    else if (/box set/i.test(nome)) out.add('Box set');
    else if (/^file$/i.test(nome)) out.add('Digitale');
    else if (nome && !/^all media$/i.test(nome)) out.add('Altro');
  }
  // "Box set" da solo non dice il supporto: se c'è anche il supporto li tengo entrambi
  return out.size ? [...out] : ['Altro'];
}

const CONDIZIONI: [RegExp, string][] = [[/^Mint/i, 'Mint'], [/^Near Mint/i, 'Near Mint'], [/\(VG\+\)/i, 'VG+'],
  [/\(VG\)/i, 'VG'], [/\(G\+?\)/i, 'Good'], [/^Fair/i, 'Fair'], [/^Poor/i, 'Poor']];
const condizione = (s?: string) => (s ? CONDIZIONI.find(([re]) => re.test(s))?.[1] ?? null : null);

/** "3:45" → 225 secondi */
function secondi(s?: string) {
  const p = String(s ?? '').trim().split(':').map(Number);
  if (!p.length || p.some((x) => !Number.isFinite(x))) return undefined;
  const v = p.reduce((a, b) => a * 60 + b, 0);
  return v > 0 ? v : undefined;
}

// ---------- Stampa: "1ª stampa inglese (1973)", "Ristampa europea (2016)" ----------
const PAESI: Record<string, string> = {
  UK: 'inglese', 'UK & Ireland': 'inglese', Europe: 'europea', 'UK & Europe': 'europea', EU: 'europea',
  US: 'americana', USA: 'americana', 'USA & Canada': 'americana', Italy: 'italiana', Germany: 'tedesca',
  'Germany, Austria, & Switzerland': 'tedesca', France: 'francese', Japan: 'giapponese', Netherlands: 'olandese',
  Benelux: 'olandese', Canada: 'canadese', Spain: 'spagnola', Australia: 'australiana', 'Australia & New Zealand': 'australiana',
  'New Zealand': 'neozelandese', Sweden: 'svedese', Scandinavia: 'scandinava', Norway: 'norvegese', Denmark: 'danese',
  Finland: 'finlandese', Belgium: 'belga', Austria: 'austriaca', Switzerland: 'svizzera', Portugal: 'portoghese',
  Greece: 'greca', Ireland: 'irlandese', Brazil: 'brasiliana', Argentina: 'argentina', Mexico: 'messicana',
  'South Korea': 'coreana', Taiwan: 'taiwanese', Russia: 'russa', USSR: 'sovietica', Poland: 'polacca',
  Yugoslavia: 'jugoslava', Israel: 'israeliana', 'South Africa': 'sudafricana', Worldwide: 'mondiale',
};
const annoMaster = new Map<number, number | null>(); // anno della prima uscita dell'album (per edizione principale)

async function stampa(chiave: string, j: any) {
  const anno = Number(j.year) || Number(String(j.released ?? '').slice(0, 4)) || 0;
  if (!anno) return null;
  const desc = (j.formats ?? []).flatMap((f: any) => [...(f.descriptions ?? []), f.text ?? '']).join(' ');
  let primo: number | null = null;
  if (j.master_id) {
    if (!annoMaster.has(j.master_id)) {
      const m = await discogs(`/masters/${j.master_id}`, chiave).catch(() => null);
      annoMaster.set(j.master_id, Number(m?.year) || null);
    }
    primo = annoMaster.get(j.master_id) ?? null;
  }
  const paese = j.country ? ` ${PAESI[j.country] ?? j.country}` : '';
  const remaster = /remaster/i.test(desc);
  if (/reissue|repress/i.test(desc) || remaster || (primo && anno > primo)) {
    return `Ristampa${paese}${remaster ? ' rimasterizzata' : ''} (${anno})`;
  }
  return primo && anno === primo ? `1ª stampa${paese} (${anno})` : `Stampa${paese} (${anno})`;
}

// ---------- Azioni ----------
const nomeUtente = new Map<string, string>(); // chiave → nome utente Discogs (finché la funzione resta accesa)

async function utente(chiave: string) {
  if (!nomeUtente.has(chiave)) {
    const j = await discogs('/oauth/identity', chiave);
    if (!j?.username) throw new Error('chiave_non_valida');
    nomeUtente.set(chiave, j.username);
  }
  return nomeUtente.get(chiave)!;
}

async function pagina(chiave: string, n: number) {
  const u = await utente(chiave);
  // nomi dei campi personali (Media Condition, Sleeve Condition, Notes…)
  const campi = await discogs(`/users/${encodeURIComponent(u)}/collection/fields`, chiave).catch(() => null);
  const nomeCampo = new Map<number, string>((campi?.fields ?? []).map((f: any) => [f.id, String(f.name)]));
  const j = await discogs(`/users/${encodeURIComponent(u)}/collection/folders/0/releases?page=${n}&per_page=100&sort=artist&sort_order=asc`, chiave);
  const dischi = (j?.releases ?? []).map((x: any) => {
    const b = x.basic_information ?? {};
    const note: Record<string, string> = {};
    for (const v of x.notes ?? []) if (v?.value) note[nomeCampo.get(v.field_id) ?? `Campo ${v.field_id}`] = String(v.value);
    const altre = Object.entries(note).filter(([k]) => !/condition/i.test(k)).map(([k, v]) => (/^notes?$/i.test(k) ? v : `${k}: ${v}`));
    const anno = Number(b.year);
    return {
      release: x.id ?? b.id,
      artista: artisti(b.artists),
      titolo: String(b.title ?? '').trim(),
      anno: anno >= 1880 && anno <= 2100 ? anno : null,
      formati: formati(b.formats),
      etichetta: senzaNumero(b.labels?.[0]?.name ?? '') || null,
      catno: b.labels?.[0]?.catno && b.labels[0].catno !== 'none' ? String(b.labels[0].catno) : null,
      genere: b.genres?.[0] ?? null,
      copertina: b.cover_image || b.thumb || null,
      condizioni: condizione(Object.entries(note).find(([k]) => /media condition/i.test(k))?.[1]),
      note: altre.join('\n') || null,
    };
  });
  return { utente: u, pagina: j?.pagination?.page ?? n, pagine: j?.pagination?.pages ?? 1, totale: j?.pagination?.items ?? dischi.length, dischi };
}

async function tracce(chiave: string, release: number) {
  const j = await discogs(`/releases/${release}`, chiave);
  if (!j) return { tracce: [] };
  const lista = (j.tracklist ?? []).filter((t: any) => (t.type_ ?? 'track') === 'track' && t.title)
    .map((t: any) => {
      const x: Record<string, unknown> = { n: String(t.position || ''), titolo: String(t.title) };
      const d = secondi(t.duration);
      if (d) x.durata = d;
      return x;
    });
  return { tracce: lista, stampa: await stampa(chiave, j), genere: j.genres?.[0] ?? null, stile: j.styles?.[0] ?? null };
}

/** Cerca edizioni su Discogs: per codice a barre, numero di catalogo o testo libero */
async function cerca(chiave: string, q: any) {
  const p = new URLSearchParams({ type: 'release', per_page: '25' });
  if (q.barcode) p.set('barcode', String(q.barcode).replace(/\D/g, ''));
  else if (q.catno) p.set('catno', String(q.catno).trim());
  else p.set('q', String(q.testo ?? '').trim().slice(0, 200));
  const j = await discogs(`/database/search?${p}`, chiave);
  const risultati = (j?.results ?? []).map((x: any) => {
    const [art, ...tit] = String(x.title ?? '').split(' - ');
    return {
      release: x.id, artista: senzaNumero(art), titolo: tit.join(' - ').trim() || art,
      anno: Number(x.year) || null, paese: x.country ?? '', formato: (x.format ?? []).join(', '),
      etichetta: senzaNumero(x.label?.[0] ?? ''), catno: x.catno && x.catno !== 'none' ? x.catno : '', copertina: x.thumb || null,
    };
  });
  return { risultati, totale: j?.pagination?.items ?? risultati.length };
}

/** Tutti i dati di un'edizione, pronti per il modulo "Aggiungi disco" */
async function release(chiave: string, id: number) {
  const j = await discogs(`/releases/${id}`, chiave);
  if (!j) return { errore: 'non_trovato', messaggio: 'Edizione non trovata su Discogs.' };
  const t = await tracce(chiave, id).catch(() => ({ tracce: [] } as any));
  const img = (j.images ?? []).find((i: any) => i.type === 'primary') ?? j.images?.[0];
  const anno = Number(j.year);
  return {
    release: j.id, artista: artisti(j.artists), titolo: String(j.title ?? '').trim(),
    anno: anno >= 1880 && anno <= 2100 ? anno : null, formati: formati(j.formats),
    etichetta: senzaNumero(j.labels?.[0]?.name ?? '') || null,
    catno: j.labels?.[0]?.catno && j.labels[0].catno !== 'none' ? String(j.labels[0].catno) : null,
    genere: j.genres?.[0] ?? null, copertina: img?.uri || img?.uri150 || null,
    tracce: t.tracce ?? [], stampa: t.stampa ?? null, url: j.uri ?? null,
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  let q: any;
  try { q = await req.json(); } catch { return risposta({ errore: 'richiesta' }, 400); }
  const chiave = await chiaveUtente(req);
  if (!chiave) return risposta({ errore: 'manca_chiave', messaggio: 'Collega prima il tuo account Discogs.' });
  try {
    if (q.azione === 'pagina') return risposta(await pagina(chiave, Math.max(1, Number(q.pagina) || 1)));
    if (q.azione === 'tracce') return risposta(await tracce(chiave, Number(q.release)));
    if (q.azione === 'cerca') return risposta(await cerca(chiave, q));
    if (q.azione === 'release') return risposta(await release(chiave, Number(q.release)));
    if (q.azione === 'copertina') {
      const u = new URL(String(q.url ?? ''));
      if (u.protocol !== 'https:' || !/(^|\.)discogs\.com$/.test(u.hostname)) return risposta({ errore: 'richiesta' }, 400);
      const r = await fetch(u, { headers: { 'User-Agent': UA } });
      if (!r.ok) return risposta({ errore: 'copertina', messaggio: `Discogs ${r.status}` }, 502);
      // "octet-stream": così l'app la riceve come file (non come testo)
      return new Response(r.body, { headers: { ...CORS, 'Content-Type': 'application/octet-stream' } });
    }
    return risposta({ errore: 'richiesta' }, 400);
  } catch (e) {
    const m = String((e as Error).message ?? e);
    console.log('discogs-collezione', q?.azione, m);
    if (m === 'chiave_non_valida') return risposta({ errore: 'chiave_non_valida', messaggio: 'Discogs rifiuta la richiesta: ricollega l’account Discogs.' });
    return risposta({ errore: 'discogs', messaggio: m }, 502);
  }
});
