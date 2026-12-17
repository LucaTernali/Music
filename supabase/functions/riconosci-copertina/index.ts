// Riconosci copertina (IA): riceve la foto di una copertina e chiede a Claude di riconoscere l'album.
//
//  { immagine: '<JPEG in base64>' } → { artista, titolo, anno, etichetta, sicurezza: 'alta'|'media'|'bassa'|'nessuna' }
//
// La chiave di Anthropic sta nei segreti delle Edge Functions di Supabase (ANTHROPIC_API_KEY),
// mai nell'app. Viene inviata solo l'immagine: nessun dato personale.

import Anthropic from 'npm:@anthropic-ai/sdk';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const risposta = (dati: unknown, status = 200) =>
  new Response(JSON.stringify(dati), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const SCHEMA = {
  type: 'object',
  properties: {
    artista: { type: 'string', description: 'Artista o gruppo; stringa vuota se non riconosciuto' },
    titolo: { type: 'string', description: "Titolo dell'album; stringa vuota se non riconosciuto" },
    anno: { type: 'string', description: 'Anno della prima uscita, se noto; altrimenti stringa vuota' },
    etichetta: { type: 'string', description: 'Etichetta, se leggibile o nota; altrimenti stringa vuota' },
    sicurezza: { type: 'string', enum: ['alta', 'media', 'bassa', 'nessuna'] },
  },
  required: ['artista', 'titolo', 'anno', 'etichetta', 'sicurezza'],
  additionalProperties: false,
};

const ISTRUZIONI =
  "Questa è la foto della copertina (o del retro, o dell'etichetta) di un disco: vinile, CD o cassetta. " +
  "Riconosci l'album: usa il testo leggibile, la grafica e la tua conoscenza delle copertine famose. " +
  "Scrivi artista e titolo come compaiono di solito su Discogs. " +
  "Se non riesci a riconoscerlo, lascia vuoti i campi e metti sicurezza 'nessuna'. Non inventare.";

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  if (!apiKey) {
    return risposta({ errore: 'manca_chiave', messaggio: 'Manca la chiave di Anthropic: salvala nei segreti delle Edge Functions di Supabase con il nome ANTHROPIC_API_KEY.' });
  }
  let q: any;
  try { q = await req.json(); } catch { return risposta({ errore: 'richiesta' }, 400); }
  const immagine = String(q?.immagine ?? '').replace(/^data:image\/\w+;base64,/, '');
  if (!immagine || immagine.length > 5_000_000) return risposta({ errore: 'richiesta', messaggio: 'Immagine mancante o troppo grande.' }, 400);

  const client = new Anthropic({ apiKey });
  try {
    const r: any = await client.beta.messages.create({
      model: 'claude-opus-5-5',
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: immagine } },
          { type: 'text', text: ISTRUZIONI },
        ],
      }],
    } as any);
    if (r.stop_reason === 'refusal') return risposta({ errore: 'rifiuto', messaggio: 'Il riconoscimento non è riuscito con questa foto.' });
    const testo = (r.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
    let dati: any;
    try { dati = JSON.parse(testo); } catch { return risposta({ errore: 'risposta', messaggio: 'Risposta non valida, riprova.' }, 502); }
    return risposta({
      artista: String(dati.artista ?? '').trim(),
      titolo: String(dati.titolo ?? '').trim(),
      anno: String(dati.anno ?? '').trim(),
      etichetta: String(dati.etichetta ?? '').trim(),
      sicurezza: String(dati.sicurezza ?? 'nessuna'),
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) {
      return risposta({ errore: 'chiave_non_valida', messaggio: 'Anthropic rifiuta la chiave: controlla ANTHROPIC_API_KEY nei segreti di Supabase.' });
    }
    if (e instanceof Anthropic.PermissionDeniedError) {
      return risposta({ errore: 'credito', messaggio: 'Anthropic rifiuta la richiesta: controlla credito e limiti sul tuo account Anthropic.' });
    }
    if (e instanceof Anthropic.RateLimitError) {
      return risposta({ errore: 'limite', messaggio: 'Troppe richieste o limite di spesa raggiunto: riprova più tardi.' });
    }
    if (e instanceof Anthropic.APIError) {
      const m = String(e.message ?? '');
      console.log('riconosci-copertina', e.status, m);
      if (/credit|balance/i.test(m)) return risposta({ errore: 'credito', messaggio: 'Credito Anthropic esaurito: aggiungilo su console.anthropic.com.' });
      return risposta({ errore: 'anthropic', messaggio: `Anthropic ${e.status ?? ''}: ${m}` }, 502);
    }
    console.log('riconosci-copertina', String(e));
    return risposta({ errore: 'rete', messaggio: 'Collegamento ad Anthropic non riuscito, riprova.' }, 502);
  }
});
