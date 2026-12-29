import { createClient } from './vendor/supabase.js';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const sb = createClient(SUPABASE_URL, SUPABASE_KEY);

const FORMATI = ['Vinile LP', 'Vinile 7"', 'Vinile 12"', 'CD', 'Cassetta', 'Box set', 'Digitale', 'Streaming', 'Altro'];
// Un disco può avere più formati: nel database sono separati da virgola ("Vinile LP, CD")
const formatiDi = (s) => String(s ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const tagFormati = (d) => formatiDi(d.formato).map((f) => `<span class="tag fmt">${esc(f)}</span>`).join('');
const CONDIZIONI = ['Mint', 'Near Mint', 'VG+', 'VG', 'Good', 'Fair', 'Poor'];
const STATO_ACQUISTO = ['Nuovo', 'Usato'];
const STATI = ['Acquistato', 'Desiderato', 'Osservato'];
const BIGLIETTO = ['Da comprare', 'Acquistato', 'Non serve'];

const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const opts = (list, empty) => (empty ? `<option value="">${esc(empty)}</option>` : '') + list.map((v) => `<option>${esc(v)}</option>`).join('');

let user = null;
let dischi = [];
let concerti = [];
let vista = 'griglia'; // 'griglia' | 'elenco'
const coverUrls = new Map(); // copertina_path -> signed url

// ---------------- Utilità ----------------
function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toast.h);
  toast.h = setTimeout(() => t.classList.remove('show'), 2400);
}

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
// Data scritta a mano: 12/5/2024, 12-05-24, 12.05.2024, 12052024, 120524 o 2024-05-12 → "2024-05-12"
function leggiData(testo) {
  const t = testo.trim();
  if (!t) return '';
  let g, m, a;
  let x = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (x) [, a, m, g] = x;
  else if ((x = t.match(/^(\d{1,2})[-/. ]+(\d{1,2})[-/. ]+(\d{2}|\d{4})$/))) [, g, m, a] = x;
  else if ((x = t.match(/^(\d{2})(\d{2})(\d{2}|\d{4})$/))) [, g, m, a] = x;
  else return null;
  a = +a; m = +m; g = +g;
  if (a < 100) a += a <= new Date().getFullYear() % 100 ? 2000 : 1900;
  const d = new Date(a, m - 1, g);
  if (d.getFullYear() !== a || d.getMonth() !== m - 1 || d.getDate() !== g) return null; // es. 31/02
  return `${a}-${String(m).padStart(2, '0')}-${String(g).padStart(2, '0')}`;
}
const scriviData = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
function parseDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}
function errText(e) {
  const m = e?.message || String(e);
  if (/Invalid login credentials/i.test(m)) return 'Email o password non corretti.';
  if (/Email not confirmed/i.test(m)) return 'Devi prima confermare l’email: controlla la posta.';
  if (/already registered/i.test(m)) return 'Questa email è già registrata: accedi.';
  if (/Failed to fetch|NetworkError/i.test(m)) return 'Connessione non riuscita. Controlla internet.';
  return m;
}

function vinylSVG(seed) {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const hue = h % 360;
  return `<svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="48" fill="#161616"/>
  <circle cx="50" cy="50" r="40" fill="none" stroke="#2e2e2e"/><circle cx="50" cy="50" r="32" fill="none" stroke="#2e2e2e"/>
  <circle cx="50" cy="50" r="17" fill="hsl(${hue} 65% 52%)"/><circle cx="50" cy="50" r="2.5" fill="#fff"/></svg>`;
}

// ---------------- Login ----------------
let signUpMode = false;
$('#auth-toggle').addEventListener('click', () => {
  signUpMode = !signUpMode;
  $('#auth-submit').textContent = signUpMode ? 'Crea account' : 'Accedi';
  $('#auth-toggle').textContent = signUpMode ? 'Hai già un account? Accedi' : 'Non hai un account? Registrati';
  $('#auth-pass').autocomplete = signUpMode ? 'new-password' : 'current-password';
  $('#auth-msg').textContent = '';
});

$('#auth-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('#auth-email').value.trim();
  const password = $('#auth-pass').value;
  const msg = $('#auth-msg');
  msg.textContent = '';
  $('#auth-submit').disabled = true;
  try {
    if (signUpMode) {
      const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.href.split('#')[0] } });
      if (error) throw error;
      if (!data.session) msg.textContent = 'Account creato. Conferma l’email dal link che ti è arrivato, poi accedi.';
    } else {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
    }
  } catch (err) {
    msg.textContent = errText(err);
  } finally {
    $('#auth-submit').disabled = false;
  }
});

$('#logout').addEventListener('click', () => sb.auth.signOut());

// ---------------- Tema chiaro / scuro ----------------
// Senza una scelta salvata segue il tema del sistema; la scelta resta su questo browser.
const darkQuery = matchMedia('(prefers-color-scheme: dark)');
function temaAttuale() {
  const t = document.documentElement.dataset.theme;
  return t ? t : darkQuery.matches ? 'dark' : 'light';
}
function mostraTema() {
  const t = temaAttuale();
  $('#t-light').setAttribute('aria-pressed', String(t === 'light'));
  $('#t-dark').setAttribute('aria-pressed', String(t === 'dark'));
}
function setTema(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('tema', t === 'dark' ? 'scuro' : 'chiaro'); } catch {}
  mostraTema();
}
$('#t-light').addEventListener('click', () => setTema('light'));
$('#t-dark').addEventListener('click', () => setTema('dark'));
darkQuery.addEventListener('change', mostraTema);
mostraTema();

// ---------------- Backup ----------------
// Un file zip con: dischi.csv e concerti.csv (si aprono con Excel), la cartella copertine/
// con tutte le immagini e backup.json (copia completa per un eventuale ripristino).
const COLONNE_DISCHI = [
  ['artista', 'Artista'], ['titolo', 'Album'], ['anno', 'Anno'], ['genere', 'Genere'], ['formato', 'Formato'],
  ['stampa', 'Edizione'], ['etichetta', 'Etichetta'], ['stato', 'Stato'], ['stato_acquisto', 'Nuovo/Usato'], ['condizioni', 'Condizioni'],
  ['data_acquisto', 'Data acquisto'], ['prezzo', 'Prezzo acquisto'], ['prezzo_amazon', 'Prezzo riferimento Amazon'],
  ['prezzo_discogs', 'Prezzo stimato Discogs'], ['note', 'Luogo acquisto'],
  ['numero_catalogo', 'N. catalogo'], ['posizione', 'Posizione'], ['annotazioni', 'Note'], ['file_copertina', 'File copertina'],
];
const COLONNE_CONCERTI = [
  ['artista', 'Artista'], ['data', 'Data'], ['ora', 'Ora'], ['luogo', 'Luogo'], ['citta', 'Città'],
  ['biglietto', 'Biglietto'], ['prezzo', 'Prezzo'], ['note', 'Note'],
];

// CSV con ";" e BOM: Excel in italiano lo apre direttamente con accenti e colonne giuste.
function toCSV(rows, cols) {
  const cell = (v) => {
    if (v == null) return '';
    const s = typeof v === 'number' ? String(v).replace('.', ',') : String(v);
    return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [cols.map((c) => c[1]).join(';'), ...rows.map((r) => cols.map((c) => cell(r[c[0]])).join(';'))];
  return '\uFEFF' + lines.join('\r\n');
}

function safeName(s) {
  return s.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'disco';
}

/** Scarica il Backup; true se è riuscito (serve anche prima di "Sostituisci tutto") */
async function scaricaBackup() {
  const btn = $('#backup');
  btn.disabled = true;
  try {
    toast('Preparo il backup…');
    const { default: JSZip } = await import('./vendor/jszip.js');
    // Dati freschi dal database, non quelli in pagina
    const [d, c] = await Promise.all([
      sb.from('dischi').select('*').order('artista'),
      sb.from('concerti').select('*').order('data'),
    ]);
    if (d.error || c.error) throw d.error || c.error;
    const zip = new JSZip();
    const usati = new Set();
    const conCopertina = d.data.filter((x) => x.copertina_path);
    let fatte = 0, mancanti = 0;
    const righe = [];
    for (const disco of d.data) {
      const riga = { ...disco, file_copertina: '' };
      if (disco.copertina_path) {
        let nome = safeName(`${disco.artista} - ${disco.titolo}`);
        if (usati.has(nome)) nome += ' ' + disco.id.slice(0, 8);
        usati.add(nome);
        const { data: blob, error } = await sb.storage.from('copertine').download(disco.copertina_path);
        if (error || !blob) mancanti++;
        else {
          riga.file_copertina = `copertine/${nome}.jpg`;
          zip.file(riga.file_copertina, blob);
        }
        fatte++;
        $('#toast').textContent = `Scarico le copertine… ${fatte} di ${conCopertina.length}`;
      }
      righe.push(riga);
    }
    zip.file('dischi.csv', toCSV(righe, COLONNE_DISCHI));
    zip.file('concerti.csv', toCSV(c.data, COLONNE_CONCERTI));
    zip.file('backup.json', JSON.stringify({ creato: new Date().toISOString(), dischi: righe, concerti: c.data }, null, 2));
    $('#toast').textContent = 'Creo il file zip…';
    const out = await zip.generateAsync({ type: 'blob' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(out);
    a.download = `Music-backup-${todayISO()}.zip`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    toast(mancanti ? `Backup scaricato (${mancanti} copertine non trovate)` : `Backup scaricato: ${righe.length} ${righe.length === 1 ? 'disco' : 'dischi'}, ${c.data.length} ${c.data.length === 1 ? 'concerto' : 'concerti'}`);
  } catch (err) {
    toast('Backup non riuscito: ' + errText(err));
    return false;
  } finally {
    btn.disabled = false;
  }
  return true;
}
$('#backup').addEventListener('click', () => scaricaBackup());

sb.auth.onAuthStateChange((_event, session) => {
  const newUser = session?.user ?? null;
  if (newUser?.id === user?.id) return;
  user = newUser;
  $('#auth').hidden = !!user;
  $('#app').hidden = !user;
  // dopo il caricamento del modulo (spotify e SERVIZI sono definiti più in basso)
  setTimeout(() => { spotify.utente = undefined; if (user) aggiornaStreaming(); });
  if (user) loadAll();
  else { dischi = []; concerti = []; coverUrls.clear(); }
});

// ---------------- Tabs ----------------
function showTab(name) {
  for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-selected', String(b.dataset.tab === name));
  $('#tab-dischi').hidden = name !== 'dischi';
  $('#tab-concerti').hidden = name !== 'concerti';
  document.body.classList.toggle('wide', name === 'dischi' && vista === 'elenco');
  if (location.hash.slice(1) !== name) history.replaceState(null, '', '#' + name);
}
for (const b of document.querySelectorAll('.tabs button')) b.addEventListener('click', () => showTab(b.dataset.tab));
window.addEventListener('hashchange', () => showTab(location.hash === '#concerti' ? 'concerti' : 'dischi'));
showTab(location.hash === '#concerti' ? 'concerti' : 'dischi');

// ---------------- Caricamento ----------------
async function loadAll() {
  const [d, c] = await Promise.all([
    sb.from('dischi').select('*').order('artista'),
    sb.from('concerti').select('*').order('data'),
  ]);
  if (d.error || c.error) { toast(errText(d.error || c.error)); return; }
  dischi = d.data;
  concerti = c.data;
  await refreshCoverUrls();
  renderDischi();
  renderConcerti();
}

// I link delle copertine valgono 7 giorni: se la pagina resta aperta più a lungo, li rinnovo
let coverUrlsDel = Date.now();
const LINK_VALIDI = 6 * 24 * 3600 * 1000;
async function refreshCoverUrls() {
  if (Date.now() - coverUrlsDel > LINK_VALIDI) { coverUrls.clear(); coverUrlsDel = Date.now(); }
  if (!coverUrls.size) coverUrlsDel = Date.now();
  const missing = [...new Set(dischi.map((x) => x.copertina_path).filter((p) => p && !coverUrls.has(p)))];
  if (!missing.length) return;
  const { data, error } = await sb.storage.from('copertine').createSignedUrls(missing, 60 * 60 * 24 * 7);
  if (error) return;
  for (const r of data) if (r.signedUrl) coverUrls.set(r.path, r.signedUrl);
}

// Tornando sulla pagina dopo giorni (scheda lasciata aperta): link delle copertine scaduti → li rinnovo
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !dischi.length) return;
  if (Date.now() - coverUrlsDel <= LINK_VALIDI) return;
  await refreshCoverUrls();
  renderDischi();
});

// ---------------- Dischi ----------------
const FILTRI = ['#f-artista', '#f-anno', '#f-genere', '#f-formato', '#f-stato'];
for (const id of ['#q', '#f-sort', ...FILTRI]) $(id).addEventListener('input', renderDischi);
$('#f-reset').addEventListener('click', () => {
  for (const id of FILTRI) $(id).value = '';
  renderDischi();
});

// Riempie un menu filtro con i valori presenti nella collezione, mantenendo la scelta attuale.
function fillFilter(sel, values, allLabel) {
  const el = $(sel);
  const cur = el.value;
  el.innerHTML = `<option value="">${esc(allLabel)}</option>` + values.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
  el.value = values.map(String).includes(cur) ? cur : '';
}
function refreshFilters() {
  const coll = new Intl.Collator('it', { sensitivity: 'base' });
  const uniq = (arr) => [...new Set(arr.filter((v) => v != null && v !== ''))];
  fillFilter('#f-artista', uniq(dischi.map((d) => d.artista)).sort(coll.compare), 'Tutti');
  fillFilter('#f-anno', uniq(dischi.map((d) => d.anno)).sort((a, b) => b - a), 'Tutti');
  fillFilter('#f-genere', uniq(dischi.map((d) => d.genere)).sort(coll.compare), 'Tutti');
  fillFilter('#f-formato', FORMATI.filter((f) => dischi.some((d) => formatiDi(d.formato).includes(f))), 'Tutti');
  fillFilter('#f-stato', STATI, 'Tutti');
}

function coverHTML(d) {
  const url = d.copertina_path && coverUrls.get(d.copertina_path);
  return url ? `<img src="${esc(url)}" alt="" loading="lazy">` : vinylSVG(d.artista + d.titolo);
}

// Suggerimenti mentre scrivi: artisti, etichette e generi già usati
// (gli artisti anche da quelli dei concerti). Un valore scritto con maiuscole diverse compare una volta sola.
function fillSuggestions() {
  const coll = new Intl.Collator('it', { sensitivity: 'base' });
  const list = (values) => {
    const seen = new Map();
    for (const v of values) {
      const t = (v ?? '').trim();
      if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
    }
    return [...seen.values()].sort(coll.compare).map((v) => `<option value="${esc(v)}">`).join('');
  };
  $('#artisti').innerHTML = list([...dischi.map((d) => d.artista), ...concerti.map((c) => c.artista)]);
  $('#etichette').innerHTML = list(dischi.map((d) => d.etichetta));
  $('#generi').innerHTML = list(dischi.map((d) => d.genere));
  $('#stampe').innerHTML = list(dischi.map((d) => d.stampa));
}

// Pulsante ▶ sulla copertina (elenco) o sotto a destra (griglia): solo per i dischi con l'elenco delle tracce
const pulsantePlay = (d) => (d.tracce?.length
  ? `<span class="play-disco" role="button" tabindex="0" data-play="${esc(d.id)}" title="Ascolta" aria-label="Ascolta ${esc(d.titolo)}">▶</span>`
  : '');
function playDaElenco(e) {
  const b = e.target.closest('.play-disco');
  if (!b) return false;
  e.preventDefault(); e.stopPropagation();
  const d = dischi.find((x) => x.id === b.dataset.play);
  if (d) ascolta(d);
  return true;
}
function renderDischi() {
  const q = $('#q').value.trim().toLowerCase();
  refreshFilters();
  const fa = $('#f-artista').value, fy = $('#f-anno').value, fg = $('#f-genere').value, ff = $('#f-formato').value, fs = $('#f-stato').value;
  const sort = $('#f-sort').value;
  let list = dischi.filter((d) =>
    (!fa || d.artista === fa) &&
    (!fy || String(d.anno) === fy) &&
    (!fg || d.genere === fg) &&
    (!ff || formatiDi(d.formato).includes(ff)) &&
    (!fs || (d.stato ?? 'Acquistato') === fs) &&
    (!q || [d.artista, d.titolo, d.etichetta, d.genere, d.note, d.annotazioni, d.numero_catalogo, d.posizione, d.stampa].some((v) => v && v.toLowerCase().includes(q))));
  const coll = new Intl.Collator('it', { sensitivity: 'base' });
  if (sort === 'artista') list.sort((a, b) => coll.compare(a.artista, b.artista) || (a.anno ?? 0) - (b.anno ?? 0));
  if (sort === 'recenti') list.sort((a, b) => b.created_at.localeCompare(a.created_at));
  if (sort === 'anno') list.sort((a, b) => (a.anno ?? 9999) - (b.anno ?? 9999));

  const attivi = FILTRI.some((id) => $(id).value) || q;
  // Il pulsante resta sempre al suo posto (solo invisibile), così i filtri non si spostano
  $('#f-reset').style.visibility = FILTRI.some((id) => $(id).value) ? 'visible' : 'hidden';
  $('#f-count').textContent = attivi ? `${list.length} di ${dischi.length} dischi`
    : `${dischi.length} ${dischi.length === 1 ? 'disco' : 'dischi'} in totale`;
  $('#n-dischi').textContent = dischi.length || '';
  // Totali dei prezzi delle righe mostrate (rispettano filtri e ricerca)
  const euro = (n) => n.toLocaleString('it-IT', { style: 'currency', currency: 'EUR' });
  const somma = (k) => list.reduce((t, d) => t + (Number(d[k]) || 0), 0);
  $('#tot-acquisto').textContent = euro(somma('prezzo'));
  $('#tot-amazon').textContent = euro(somma('prezzo_amazon'));
  $('#tot-discogs').textContent = euro(somma('prezzo_discogs'));
  const vuoto = dischi.length ? 'Nessun disco corrisponde alla ricerca.' : 'Nessun disco. Aggiungi il primo con “+ Aggiungi disco”.';
  // Nell'elenco il messaggio sta dentro la tabella, così intestazione e colonne restano al loro posto
  $('#dischi-empty').hidden = list.length > 0 || vista === 'elenco';
  $('#dischi-empty').textContent = vuoto;
  const fmtPrezzo = (n) => (n == null ? '' : n.toLocaleString('it-IT', { style: 'currency', currency: 'EUR' }));
  const fmtData = (s) => (s ? parseDate(s).toLocaleDateString('it-IT') : '');
  $('#dischi-rows').innerHTML = list.map((d) => `
    <tr tabindex="0" data-id="${esc(d.id)}">
      <td class="c-cover"><div class="cover-play"><div class="cover">${coverHTML(d)}</div>${pulsantePlay(d)}</div></td>
      <td class="c-art">${esc(d.artista)}</td>
      <td class="c-alb">${esc(d.titolo)}</td>
      <td class="nw">${esc(d.anno ?? '')}</td>
      <td>${esc(d.genere ?? '')}</td>
      <td>${esc(d.formato)}</td>
      <td>${esc(d.stampa ?? '')}</td>
      <td>${esc(d.etichetta ?? '')}</td>
      <td class="nw">${esc(d.stato ?? '')}</td>
      <td>${esc(d.stato_acquisto ?? '')}</td>
      <td>${esc(d.condizioni ?? '')}</td>
      <td class="nw">${esc(fmtData(d.data_acquisto))}</td>
      <td class="num nw">${esc(fmtPrezzo(d.prezzo))}</td>
      <td class="num nw">${esc(fmtPrezzo(d.prezzo_amazon))}</td>
      <td class="num nw">${esc(fmtPrezzo(d.prezzo_discogs))}</td>
      <td class="c-note">${esc(d.note ?? '')}</td>
      <td class="dim">${esc(d.numero_catalogo ?? '')}</td>
      <td>${esc(d.posizione ?? '')}</td>
      <td class="c-note">${esc(d.annotazioni ?? '')}</td>
    </tr>`).join('') || `<tr class="empty-row"><td colspan="19">${esc(vuoto)}</td></tr>`;
  $('#dischi-list').hidden = vista !== 'elenco';
  $('#dischi-grid').hidden = vista !== 'griglia';
  // L'elenco usa tutta la larghezza della finestra (solo nella scheda Dischi)
  document.body.classList.toggle('wide', vista === 'elenco' && !$('#tab-dischi').hidden);

  $('#dischi-grid').innerHTML = list.map((d) => `
    <button class="card" data-id="${esc(d.id)}">
      <div class="cover">${coverHTML(d)}</div>
      <div><div class="a">${esc(d.artista)}</div><div class="t">${esc(d.titolo)}${d.anno ? ' · ' + esc(d.anno) : ''}</div></div>
      <div class="tags">${tagFormati(d)}${d.condizioni ? `<span class="tag">${esc(d.condizioni)}</span>` : ''}${pulsantePlay(d)}</div>
    </button>`).join('');

  fillSuggestions();
}

// ▶ nell'elenco e nella griglia: prepara il collegamento a Spotify al passaggio del mouse (o al tocco)
for (const sel of ['#dischi-grid', '#dischi-rows']) {
  $(sel).addEventListener('pointerover', (e) => {
    const b = e.target.closest('.play-disco');
    if (b && servizioScelto() === 'spotify') { const d = dischi.find((x) => x.id === b.dataset.play); if (d) linkSpotifyDisco(d); }
  });
  $(sel).addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('.play-disco')) playDaElenco(e); }, true);
}
$('#dischi-grid').addEventListener('click', (e) => {
  if (playDaElenco(e)) return;
  const card = e.target.closest('.card');
  if (card) viewDisco(dischi.find((d) => d.id === card.dataset.id));
});
$('#dischi-rows').addEventListener('click', (e) => {
  if (playDaElenco(e)) return;
  const tr = e.target.closest('tr');
  if (tr) viewDisco(dischi.find((d) => d.id === tr.dataset.id));
});
$('#dischi-rows').addEventListener('keydown', (e) => {
  const tr = e.target.closest('tr');
  if (tr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); viewDisco(dischi.find((d) => d.id === tr.dataset.id)); }
});

// Vista griglia / elenco (ricordata su questo browser)
try { vista = localStorage.getItem('vista-dischi') === 'elenco' ? 'elenco' : 'griglia'; } catch {}
function setVista(v) {
  vista = v;
  try { localStorage.setItem('vista-dischi', v); } catch {}
  $('#v-grid').setAttribute('aria-pressed', String(v === 'griglia'));
  $('#v-list').setAttribute('aria-pressed', String(v === 'elenco'));
  renderDischi();
}
$('#v-grid').addEventListener('click', () => setVista('griglia'));
$('#v-list').addEventListener('click', () => setVista('elenco'));
$('#v-grid').setAttribute('aria-pressed', String(vista === 'griglia'));
$('#v-list').setAttribute('aria-pressed', String(vista === 'elenco'));
$('#add-disco').addEventListener('click', () => openDisco(null));

const fd = $('#form-disco');
// Formato: caselle da spuntare; il campo nascosto "formato" legge e scrive "Vinile LP, CD"
$('#formati-scelte').innerHTML = FORMATI.map((f) => `<label class="scelta"><input type="checkbox" value="${esc(f)}"> ${esc(f)}</label>`).join('');
{
  const scelte = () => [...$('#formati-scelte').querySelectorAll('input')];
  Object.defineProperty(fd.formato, 'value', {
    get: () => scelte().filter((c) => c.checked).map((c) => c.value).join(', '),
    set: (v) => { const l = formatiDi(v); for (const c of scelte()) c.checked = l.includes(c.value); },
  });
}
fd.condizioni.innerHTML = opts(CONDIZIONI, '—');
fd.stato_acquisto.innerHTML = opts(STATO_ACQUISTO, '—');
fd.stato.innerHTML = opts(STATI);
let editingDisco = null;
let newCoverBlob = null;
let removeCover = false;

// ---- Scheda in sola lettura: si entra in modifica solo con "Modifica" ----
let viewing = null;
function viewDisco(d) {
  if (!d) return;
  viewing = d;
  const fmtPrezzo = (n) => (n == null ? '' : n.toLocaleString('it-IT', { style: 'currency', currency: 'EUR' }));
  const fmtData = (s) => (s ? parseDate(s).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' }) : '');
  $('#view-cover').innerHTML = coverHTML(d);
  $('#view-artista').textContent = d.artista;
  $('#view-titolo').textContent = d.titolo;
  $('#view-sub').textContent = [d.anno, d.genere].filter(Boolean).join(' · ');
  $('#view-tags').innerHTML = [
    tagFormati(d),
    d.stato && d.stato !== 'Acquistato' ? `<span class="tag">${esc(d.stato)}</span>` : '',
    d.condizioni ? `<span class="tag">${esc(d.condizioni)}</span>` : '',
    d.stato_acquisto ? `<span class="tag">${esc(d.stato_acquisto)}</span>` : '',
  ].join('');
  // Righe della scheda: ogni gruppo va a capo
  const righe = [
    [['Edizione', d.stampa], ['Etichetta', d.etichetta], ['Stato', d.stato]],
    [['Acquistato il', fmtData(d.data_acquisto)], ['N. catalogo', d.numero_catalogo], ['Posizione', d.posizione]],
    [['Prezzo\nacquisto', fmtPrezzo(d.prezzo)], ['Prezzo riferimento Amazon', fmtPrezzo(d.prezzo_amazon)], ['Prezzo stimato Discogs', fmtPrezzo(d.prezzo_discogs)]],
  ]; // tutti i campi sempre al loro posto: se vuoti mostrano —
  $('#view-dl').innerHTML = righe.map((r) => `<div class="riga">${r.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd${v ? '' : ' class="muted"'}>${esc(v || '—')}</dd></div>`).join('')}</div>`).join('');
  $('#view-note-box').hidden = !d.note;
  $('#view-note').textContent = d.note ?? '';
  $('#view-annot-box').hidden = !d.annotazioni;
  $('#view-annot').textContent = d.annotazioni ?? '';
  $('#view-tracce-box').hidden = !d.tracce?.length;
  $('#view-tracce').innerHTML = d.tracce?.length ? tabellaTracce(d.tracce, true) : '';
  aggiornaStreaming();
  mostraInfoAscolta();
  if (servizioScelto() === 'spotify') linkSpotifyDisco(d); // pronto prima del clic
  const dlg = $('#dlg-view');
  dlg.showModal();
  dlg.scrollTop = 0; // parte dall'alto (copertina), anche su telefono
}
$('#view-edit').addEventListener('click', () => {
  const d = viewing;
  $('#dlg-view').close();
  openDisco(d);
});

// Chiudendo la modifica di un disco esistente (Annulla, Esc o Salva) si torna alla sua scheda aggiornata.
let skipReturnToView = false;
$('#dlg-disco').addEventListener('close', () => {
  const back = !skipReturnToView && editingDisco && dischi.find((x) => x.id === editingDisco.id);
  skipReturnToView = false;
  if (back) viewDisco(back);
});

function setCoverPreview(html) { $('#cover-preview').innerHTML = html; }

function openDisco(d) {
  editingDisco = d;
  skipReturnToView = false;
  newCoverBlob = null;
  removeCover = false;
  fd.reset();
  $('#disco-msg').textContent = '';
  $('#dlg-disco-title').textContent = d ? 'Modifica disco' : 'Nuovo disco';
  for (const el of fd.elements) if (el.name && d) el.value = d[el.name] ?? '';
  if (!d) { fd.formato.value = 'Vinile LP'; fd.stato.value = 'Acquistato'; }
  impostaDataAcquisto(d?.data_acquisto ?? '');
  fd.tracce.value = tracceTesto(d?.tracce);
  setCoverPreview(d ? coverHTML(d) : vinylSVG('nuovo'));
  $('#cover-remove').hidden = !d?.copertina_path;
  webBox(false);
  web.asin = '';
  resetDelete('#del-disco', !d);
  $('#dlg-disco').showModal();
}

$('#cover-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    newCoverBlob = await resizeImage(file, 800);
    removeCover = false;
    setCoverPreview(`<img src="${URL.createObjectURL(newCoverBlob)}" alt="">`);
    $('#cover-remove').hidden = false;
  } catch { toast('Immagine non leggibile.'); }
});
// ---------- Dal web: copertina (iTunes / Apple Music) e dati dell'edizione (MusicBrainz) ----------
// 1) copertine da iTunes  2) edizioni da MusicBrainz (etichetta, N. catalogo, anno, formato)
// 3) riepilogo: scegli quali campi del disco compilare.
const web = { itunes: [], mb: [], album: null, edizione: null, mbTimer: 0, mbUltima: 0, spunte: {}, discogs: {}, tracce: {}, asin: '' };
const normTxt = (s) => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const webBox = (on) => { $('#itunes-box').hidden = !on; if (!on) { $('#itunes-grid').innerHTML = ''; $('#mb-list').innerHTML = ''; $('#web-dati').innerHTML = ''; } };
const webMsg = (sel, t) => { $(sel).textContent = t; };

async function cercaItunes(paese, termine) {
  const url = `https://itunes.apple.com/search?entity=album&limit=30&country=${paese}&term=${encodeURIComponent(termine)}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(r.status);
  return ((await r.json()).results ?? []).filter((x) => x.artworkUrl100);
}
// Titolo "pulito": senza (2016 Remaster), (Deluxe Edition), - EP, - Single…
const titoloPulito = (s) => (s || '')
  .replace(/\s*[([][^)\]]*(remaster|deluxe|edition|version|anniversary|expanded|bonus|mix|live)[^)\]]*[)\]]/gi, '')
  .replace(/\s+-\s+(EP|Single)$/i, '').trim();
// Etichetta ricavata dalla riga dei diritti di iTunes ("℗ 1979 Pink Floyd Music Ltd")
const etichettaItunes = (c) => {
  if (!c) return '';
  const m = c.match(/licen[cs]e (?:to|with)\s+([^,;]+)/i) || c.match(/owned by\s+([^,;]+)/i);
  const nome = (m ? m[1] : c).replace(/[℗©]|\(P\)|\(C\)/gi, '').replace(/\b(19|20)\d{2}\b/g, '')
    .replace(/^[\s,.-]+|[\s,.]+$/g, '').trim();
  return nome.length <= 40 && !/copyright|recording|rights/i.test(nome) ? nome : ''; // se è una frase, niente
};

async function cercaMusicBrainz(artista, titolo) {
  const q = (s) => s.replace(/["\\]/g, ' ').trim();
  const parti = [titolo && `release:"${q(titolo)}"`, artista && `artist:"${q(artista)}"`].filter(Boolean).join(' AND ');
  const url = `https://musicbrainz.org/ws/2/release?fmt=json&limit=40&query=${encodeURIComponent(parti)}`;
  return ((await mbFetch(url, '#mb-msg')).releases ?? []).filter((x) => x.status !== 'Withdrawn');
}
async function mbFetch(url, msg) {
  // MusicBrainz accetta al massimo 1 richiesta al secondo e, quando è carico, risponde 503:
  // in quel caso riprova da solo, aspettando un po' di più ogni volta.
  for (let tentativo = 0; ; tentativo++) {
    // Prenota il proprio turno: due richieste insieme non partono mai nello stesso secondo
    const quando = Math.max(Date.now(), web.mbUltima + 1100 + tentativo * 1500);
    web.mbUltima = quando;
    if (quando > Date.now()) await new Promise((r) => setTimeout(r, quando - Date.now()));
    let r;
    try { r = await fetch(url, { signal: AbortSignal.timeout(15000) }); } catch (e) { if (tentativo >= 4) throw e; continue; }
    if (r.ok) return r.json();
    if (tentativo >= 4 || (r.status !== 503 && r.status !== 429 && r.status < 500)) throw new Error(r.status);
    if (msg) webMsg(msg, `MusicBrainz è occupato, riprovo… (${tentativo + 2}/5)`);
  }
}
const mbFormato = (r) => {
  const f = (r.media ?? []).map((m) => m.format || '').join(' ');
  const tipo = r['release-group']?.['primary-type'];
  if (/7"/.test(f)) return 'Vinile 7"';
  if (/Vinyl/i.test(f)) return tipo === 'Album' || !/12"/.test(f) ? 'Vinile LP' : 'Vinile 12"';
  if (/CD/i.test(f)) return 'CD';
  if (/Cassette/i.test(f)) return 'Cassetta';
  if (/Digital Media/i.test(f)) return 'Digitale';
  return '';
};
// Stampa dall'edizione MusicBrainz: "1ª stampa inglese (1973)", "Ristampa europea (2016)"
const PAESI_MB = { GB: 'inglese', XE: 'europea', US: 'americana', IT: 'italiana', DE: 'tedesca', FR: 'francese', JP: 'giapponese',
  NL: 'olandese', CA: 'canadese', ES: 'spagnola', AU: 'australiana', NZ: 'neozelandese', SE: 'svedese', NO: 'norvegese', DK: 'danese',
  FI: 'finlandese', BE: 'belga', AT: 'austriaca', CH: 'svizzera', PT: 'portoghese', GR: 'greca', IE: 'irlandese', BR: 'brasiliana',
  AR: 'argentina', MX: 'messicana', KR: 'coreana', TW: 'taiwanese', RU: 'russa', SU: 'sovietica', PL: 'polacca', YU: 'jugoslava',
  IL: 'israeliana', ZA: 'sudafricana', XW: 'mondiale' };
function mbStampa(ed, tutte = []) {
  const anno = Number(ed?.date?.slice(0, 4));
  if (!anno) return '';
  const rg = ed['release-group']?.id;
  // anno della prima uscita: la più vecchia tra le edizioni trovate dello stesso album
  const anni = tutte.filter((r) => rg && r['release-group']?.id === rg).map((r) => Number(r.date?.slice(0, 4))).filter(Boolean);
  const primo = Number(ed['release-group']?.['first-release-date']?.slice(0, 4)) || (anni.length ? Math.min(...anni) : 0);
  const paese = ed.country ? ` ${PAESI_MB[ed.country] ?? ed.country}` : '';
  const remaster = /remaster/i.test(ed.disambiguation || '');
  if (/reissue|repress|ristampa/i.test(ed.disambiguation || '') || remaster || (primo && anno > primo)) {
    return `Ristampa${paese}${remaster ? ' rimasterizzata' : ''} (${anno})`;
  }
  return primo && anno === primo ? `1ª stampa${paese} (${anno})` : `Stampa${paese} (${anno})`;
}
const mbEtichetta = (r) => [...new Set((r['label-info'] ?? []).map((l) => l.label?.name).filter(Boolean))].join(' / ');
// ---------- Tracce: [{ n: 'A1', titolo: 'Speak to Me', durata: 68 }] (durata in secondi) ----------
const durataTesto = (s) => (s == null || s === '' ? '' : s >= 3600
  ? `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
  : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
function leggiDurata(t) {
  const p = (t || '').trim().split(/[:.']/).map(Number);
  if (!t?.trim() || p.some((x) => !Number.isFinite(x)) || p.length > 3) return null;
  return p.reduce((a, x) => a * 60 + x, 0);
}
const durataTotale = (tr) => tr.reduce((a, t) => a + (t.durata || 0), 0);
// Nel modulo le tracce si scrivono una per riga: "A1 | Speak to Me | 1:08"
const tracceTesto = (tr) => (Array.isArray(tr) ? tr.map((t) => [t.n, t.titolo, durataTesto(t.durata)].join(' | ').replace(/( \| )+$/, '')).join('\n') : '');
function leggiTracce(testo) {
  const righe = (testo || '').split('\n').map((r) => r.trim()).filter(Boolean);
  const tr = righe.map((r, i) => {
    let p = r.split('|').map((x) => x.trim());
    if (p.length === 1) p = [String(i + 1), p[0], ''];
    else if (p.length === 2) p = leggiDurata(p[1]) != null && !/^\d+$/.test(p[1]) ? [String(i + 1), p[0], p[1]] : [p[0], p[1], ''];
    const [n, titolo, ...resto] = p;
    const t = { n: n || String(i + 1), titolo: titolo || '' };
    const d = leggiDurata(resto.join(':'));
    if (d) t.durata = d;
    return t;
  });
  return tr.length ? tr : null;
}
// Tracce dell'edizione MusicBrainz (A1, B2… per i vinili; con più dischi "1.01", "2.01"…)
async function tracceMB(ed) {
  const j = await mbFetch(`https://musicbrainz.org/ws/2/release/${encodeURIComponent(ed.id)}?inc=recordings&fmt=json`);
  const media = j.media ?? [];
  return media.flatMap((m) => (m.tracks ?? []).map((t) => {
    const num = t.number || String(t.position);
    const n = media.length > 1 && /^\d+$/.test(num) ? `${m.position}.${num.padStart(2, '0')}` : num;
    const x = { n, titolo: t.title || t.recording?.title || '' };
    const ms = t.length ?? t.recording?.length;
    if (ms) x.durata = Math.round(ms / 1000);
    return x;
  }));
}
// Tracce dell'album iTunes (versione digitale)
async function tracceItunes(al) {
  const paese = al.collectionViewUrl?.match(/apple\.com\/(\w\w)\//)?.[1] || 'it';
  const r = await fetch(`https://itunes.apple.com/lookup?id=${al.collectionId}&entity=song&country=${paese}`);
  if (!r.ok) throw new Error(r.status);
  const brani = ((await r.json()).results ?? []).filter((x) => x.wrapperType === 'track')
    .sort((a, b) => a.discNumber - b.discNumber || a.trackNumber - b.trackNumber);
  const piuDischi = brani.some((x) => x.discCount > 1);
  return brani.map((x) => {
    const t = { n: piuDischi ? `${x.discNumber}.${String(x.trackNumber).padStart(2, '0')}` : String(x.trackNumber), titolo: x.trackName };
    if (x.trackTimeMillis) t.durata = Math.round(x.trackTimeMillis / 1000);
    return t;
  });
}
// Carica le tracce per la scelta attuale: edizione MusicBrainz, altrimenti (o se non ne ha) album iTunes
async function caricaTracce() {
  const ed = web.edizione, al = web.album;
  const chiave = ed ? `mb:${ed.id}` : al ? `it:${al.collectionId}` : null;
  if (!chiave || web.tracce[chiave]) return;
  web.tracce[chiave] = { stato: 'carico' };
  let tr = [], fonte = '';
  try {
    if (ed?.dc) { await dettagliDc(ed); tr = ed.det?.tracce ?? []; fonte = 'Discogs'; }
    else if (ed) { tr = await tracceMB(ed); fonte = 'MusicBrainz'; }
  } catch { /* provo iTunes */ }
  if (!tr.length && al) { try { tr = await tracceItunes(al); fonte = 'iTunes'; } catch { /* niente */ } }
  web.tracce[chiave] = tr.length ? { stato: 'ok', tracce: tr, fonte } : { stato: 'no' };
  if ((web.edizione ? `mb:${web.edizione.id}` : web.album ? `it:${web.album.collectionId}` : null) === chiave) mostraDati(false);
}
// Con "ascolta" ogni riga ha il pulsante ▶ che apre la canzone nel servizio di streaming scelto
const tabellaTracce = (tr, ascolta = false) => `<table class="tracce"><thead><tr>${ascolta ? '<th class="play"></th>' : ''}<th>N.</th><th>Titolo</th><th class="num">Durata</th></tr></thead><tbody>
  ${tr.map((t, i) => `<tr>${ascolta ? `<td class="play"><button type="button" class="play-traccia" data-i="${i}" title="Ascolta “${esc(t.titolo)}”" aria-label="Ascolta ${esc(t.titolo)}">▶</button></td>` : ''}<td>${esc(t.n)}</td><td>${esc(t.titolo)}</td><td class="num">${esc(durataTesto(t.durata))}</td></tr>`).join('')}</tbody>
  ${durataTotale(tr) ? `<tfoot><tr>${ascolta ? '<td></td>' : ''}<td></td><td>Durata totale</td><td class="num">${esc(durataTesto(durataTotale(tr)))}</td></tr></tfoot>` : ''}</table>`;

// ---------- Ascolta: apre album o canzone nel servizio di streaming preferito ----------
// Apple Music: album o canzone esatti (cercati con iTunes); Spotify: esatti tramite la funzione
// "spotify-link" su Supabase; gli altri: pagina di ricerca del servizio.
const SERVIZI = {
  spotify: { nome: 'Spotify', url: (q) => `https://open.spotify.com/search/${encodeURIComponent(q)}` },
  apple: { nome: 'Apple Music', url: (q) => `https://music.apple.com/it/search?term=${encodeURIComponent(q)}` },
  youtube: { nome: 'YouTube Music', url: (q) => `https://music.youtube.com/search?q=${encodeURIComponent(q)}` },
  tidal: { nome: 'Tidal', url: (q) => `https://listen.tidal.com/search?q=${encodeURIComponent(q)}` },
  qobuz: { nome: 'Qobuz', url: (q) => `https://play.qobuz.com/search?q=${encodeURIComponent(q)}` },
  amazon: { nome: 'Amazon Music', url: (q) => `https://music.amazon.it/search/${encodeURIComponent(q)}` },
};
const servizioScelto = () => (SERVIZI[localStorage.getItem('streaming')] ? localStorage.getItem('streaming') : 'spotify');
$('#servizio').innerHTML = Object.entries(SERVIZI).map(([k, s]) => `<option value="${k}">${esc(s.nome)}</option>`).join('');
$('#servizio').value = servizioScelto();
$('#servizio').addEventListener('change', (e) => localStorage.setItem('streaming', e.target.value));

// Link esatto di Apple Music dall'archivio iTunes (album o canzone), null se non lo trova
async function linkAppleMusic(artista, album, canzone) {
  const a = normTxt(artista), t = normTxt(canzone || album);
  const tipo = canzone ? 'song' : 'album';
  for (const paese of ['it', 'us']) {
    const r = await fetch(`https://itunes.apple.com/search?entity=${tipo}&limit=25&country=${paese}&term=${encodeURIComponent(`${artista} ${canzone || album}`)}`);
    if (!r.ok) continue;
    const ris = (await r.json()).results ?? [];
    const nome = (x) => normTxt(canzone ? x.trackName : titoloPulito(x.collectionName));
    const punti = (x) => (normTxt(x.artistName).includes(a) ? 2 : 0) + (nome(x) === t ? 3 : nome(x).includes(t) ? 1 : 0)
      + (canzone && album && normTxt(titoloPulito(x.collectionName)) === normTxt(album) ? 1 : 0);
    const migliore = ris.map((x) => [x, punti(x)]).filter(([, p]) => p >= 4).sort((p, q) => q[1] - p[1])[0]?.[0];
    if (migliore) return canzone ? migliore.trackViewUrl : migliore.collectionViewUrl;
  }
  return null;
}

async function ascolta(d, traccia) {
  const k = servizioScelto(), s = SERVIZI[k];
  const titolo = titoloPulito(d.titolo) || d.titolo;
  const q = traccia ? `${d.artista} ${traccia.titolo}` : `${d.artista} ${titolo}`;
  if (k === 'spotify') return ascoltaSpotify(d, traccia);
  if (k !== 'apple') return window.open(s.url(q), '_blank', 'noopener');
  // La finestra si apre subito (altrimenti Safari la blocca), l'indirizzo esatto arriva dopo la ricerca
  const w = window.open('', '_blank');
  let url = null;
  try { url = await linkAppleMusic(d.artista, titolo, traccia?.titolo); } catch { /* uso la ricerca */ }
  url = url || s.url(q);
  if (w) { w.opener = null; w.location = url; } else window.open(url, '_blank', 'noopener');
}
// ---------- Spotify: album e tracce esatti, riproduzione con "Collega Spotify" (Premium) ----------
const spotify = { utente: undefined, link: new Map() };
const chiaveSpotify = (d) => `${d.id}|${d.artista}|${d.titolo}|${(d.tracce ?? []).map((t) => t.titolo).join('|')}`;
// Album e tracce del disco su Spotify, cercati una volta sola (all'apertura della scheda)
function linkSpotifyDisco(d) {
  const k = chiaveSpotify(d);
  if (!spotify.link.has(k)) {
    const voce = { risultato: undefined };
    voce.promessa = sb.functions.invoke('spotify-link', { body: {
      azione: 'cerca', artista: d.artista, album: titoloPulito(d.titolo) || d.titolo, tracce: (d.tracce ?? []).map((t) => t.titolo),
    } }).then(({ data, error }) => {
      if (error) throw error;
      if (data?.errore) console.warn('Spotify:', data.messaggio || data.errore);
      return (voce.risultato = data?.album || data?.tracce ? data : null);
    }).catch(() => { spotify.link.delete(k); return (voce.risultato = null); });
    spotify.link.set(k, voce);
  }
  return spotify.link.get(k);
}
async function statoSpotify() {
  if (spotify.utente === undefined) {
    const { data } = await sb.from('impostazioni').select('spotify_utente').maybeSingle();
    spotify.utente = data?.spotify_utente ?? null;
  }
  return spotify.utente;
}
// Messaggio sotto "▶ Ascolta" nella scheda del disco (vuoto = nascosto)
function mostraInfoAscolta(testo) {
  const el = $('#ascolta-info');
  el.hidden = !testo;
  el.innerHTML = testo || '';
}
// Barra dei filtri: servizio scelto e, per Spotify, "Collega Spotify" oppure con chi è collegato
async function aggiornaStreaming() {
  const k = servizioScelto();
  $('#servizio').value = k;
  $('#ascolta-album').textContent = `▶ Ascolta su ${SERVIZI[k].nome}`;
  const el = $('#spotify-stato');
  if (k !== 'spotify') { el.hidden = true; return; }
  const u = await statoSpotify().catch(() => null);
  if (servizioScelto() !== 'spotify') return;
  el.hidden = false;
  el.innerHTML = u
    ? `<span class="s-ok" title="Collegato${u !== 'collegato' ? ` come ${esc(u)}` : ''}: ▶ fa partire la musica dove Spotify è aperto">● Collegato</span> · <button type="button" class="link" id="spotify-scollega">Scollega</button>`
    : `<button type="button" class="link" id="spotify-collega" title="Con Spotify Premium ▶ fa partire la musica direttamente">Collega Spotify</button>`;
}
// Apre l'app Spotify sulla pagina dell'album o del brano; se non si apre, propone il sito
function apriAppSpotify(uri, url) {
  location.href = uri;
  setTimeout(() => {
    if (document.visibilityState === 'visible' && document.hasFocus() && url) {
      mostraInfoAscolta(`Spotify non si è aperto? <a href="${esc(url)}" target="_blank" rel="noopener">Apri nel browser</a>`);
    }
  }, 1600);
}
async function ascoltaSpotify(d, traccia) {
  const voce = linkSpotifyDisco(d);
  // Se la ricerca non è ancora pronta apro subito una finestra (altrimenti Safari la blocca): servirà solo per la ricerca
  // (con Spotify collegato non serve: la musica parte dall'account)
  let w = voce.risultato === undefined && !spotify.utente ? window.open('', '_blank') : null;
  const chiudi = () => { if (w) { w.close(); w = null; } };
  const L = await voce.promessa;
  const i = traccia ? (d.tracce ?? []).indexOf(traccia) : -1;
  const tr = i >= 0 ? L?.tracce?.[i] : null;
  // 1) Account collegato: fa partire la musica (album dall'inizio o dalla traccia scelta)
  if ((L?.album || tr) && await statoSpotify().catch(() => null)) {
    const corpo = L?.album ? { azione: 'riproduci', uri: L.album.uri, traccia: tr?.uri } : { azione: 'riproduci', uri: tr.uri };
    const { data } = await sb.functions.invoke('spotify-link', { body: corpo }).catch(() => ({ data: null }));
    if (data?.ok) {
      chiudi();
      toast(`▶ In riproduzione${data.dispositivo ? ` su ${data.dispositivo}` : ''}`);
      mostraInfoAscolta();
      // Mostra anche l'album nell'app Spotify: elenco delle tracce, con quella in riproduzione evidenziata
      const pagina = L?.album ?? tr;
      if (pagina?.uri) setTimeout(() => apriAppSpotify(pagina.uri, pagina.url), 300);
      return;
    }
    if (data?.errore === 'nessun_dispositivo') {
      // Spotify è chiuso o "addormentato": lo apro sull'album e ritento finché è pronto (fino a ~15 secondi)
      chiudi();
      const pagina = L?.album ?? tr;
      if (pagina?.uri) apriAppSpotify(pagina.uri, pagina.url);
      toast('Apro Spotify: la musica parte appena è pronto…');
      for (let n = 0; n < 10; n++) {
        await new Promise((r) => setTimeout(r, 1500));
        const { data: d2 } = await sb.functions.invoke('spotify-link', { body: corpo }).catch(() => ({ data: null }));
        if (d2?.ok) { toast(`▶ In riproduzione${d2.dispositivo ? ` su ${d2.dispositivo}` : ''}`); mostraInfoAscolta(); return; }
        if (d2?.errore && d2.errore !== 'nessun_dispositivo') { if (d2.messaggio) toast(d2.messaggio); return; }
      }
      toast('Spotify non è pronto: premi di nuovo ▶ quando si è aperto.');
      return;
    }
    if (data?.errore === 'non_collegato') { spotify.utente = null; aggiornaStreaming(); }
    if (data?.messaggio) toast(data.messaggio);
  }
  // 2) Apre l'app Spotify sulla pagina dell'album (o del brano)
  const meta = traccia ? tr : L?.album;
  if (meta?.uri) { chiudi(); apriAppSpotify(meta.uri, meta.url); mostraInfoAscolta(); return; }
  // 3) Non trovato: ricerca su Spotify
  const q = `${d.artista} ${traccia ? traccia.titolo : titoloPulito(d.titolo) || d.titolo}`;
  const url = SERVIZI.spotify.url(q);
  if (w) w.location = url; else if (!window.open(url, '_blank', 'noopener')) toast('Disco non trovato su Spotify.');
}
async function collegaSpotify() {
  const fin = window.open('about:blank', 'spotify', 'width=520,height=760');
  try {
    const ritorno = new URL('spotify-collegato.html', location.href).href;
    const { data, error } = await sb.functions.invoke('spotify-collega', { body: { azione: 'inizia', ritorno } });
    if (error || !data?.url) throw new Error(data?.messaggio || 'Spotify non risponde: riprova tra poco.');
    if (fin) fin.location.href = data.url; else location.href = data.url;
  } catch (e) { fin?.close(); toast(e.message); }
}
function esitoSpotify(d) {
  if (!d?.spotify) return;
  if (d.spotify === 'ok') { spotify.utente = d.utente || 'collegato'; toast(d.utente ? `Spotify collegato (${d.utente}).` : 'Spotify collegato.'); }
  else toast(d.spotify === 'annullato' ? 'Collegamento a Spotify annullato.' : 'Collegamento a Spotify non riuscito: riprova.');
  aggiornaStreaming();
}
try { new BroadcastChannel('spotify').onmessage = (e) => esitoSpotify(e.data); } catch {}
window.addEventListener('storage', (e) => { if (e.key === 'spotify-esito' && e.newValue) esitoSpotify(JSON.parse(e.newValue)); });
$('#spotify-stato').addEventListener('click', async (e) => {
  if (e.target.id === 'spotify-collega') collegaSpotify();
  if (e.target.id === 'spotify-scollega') {
    await sb.functions.invoke('spotify-collega', { body: { azione: 'scollega' } }).catch(() => {});
    spotify.utente = null; toast('Spotify scollegato.'); aggiornaStreaming();
  }
});
$('#servizio').addEventListener('change', () => { aggiornaStreaming(); mostraInfoAscolta(); });

$('#ascolta-album').addEventListener('click', () => viewing && ascolta(viewing));
$('#view-tracce').addEventListener('click', (e) => {
  const b = e.target.closest('.play-traccia');
  if (b && viewing?.tracce) ascolta(viewing, viewing.tracce[+b.dataset.i]);
});
const mbCatalogo = (r) => [...new Set((r['label-info'] ?? []).map((l) => l['catalog-number']).filter((c) => c && c !== '[none]'))].join(' / ');

async function mostraEdizioni(artista, titolo) {
  const mia = web.mbRicerca = (web.mbRicerca || 0) + 1; // vale solo l'ultima ricerca
  web.mb = []; web.edizione = null;
  $('#mb-list').innerHTML = '';
  webMsg('#mb-msg', 'Cerco le edizioni su MusicBrainz…');
  try {
    const ris = await cercaMusicBrainz(artista, titolo);
    if (mia !== web.mbRicerca) return;
    // Prima le edizioni con artista e titolo uguali, poi in ordine di data
    const a = normTxt(artista), t = normTxt(titolo);
    const punti = (x) => (a && normTxt(x['artist-credit']?.map((c) => c.name).join(' ')).includes(a) ? 2 : 0) + (t && normTxt(x.title) === t ? 3 : 0);
    web.mb = ris.map((x, i) => [x, punti(x), i]).sort((p, q) => q[1] - p[1] || (p[0].date || '9999').localeCompare(q[0].date || '9999') || p[2] - q[2]).map((p) => p[0]);
    webMsg('#mb-msg', web.mb.length ? 'Scegli la tua edizione (facoltativo):' : 'Nessuna edizione trovata su MusicBrainz.');
    $('#mb-list').innerHTML = htmlEdizioni();
  } catch {
    if (mia !== web.mbRicerca) return;
    // MusicBrainz occupato: cerco le stesse edizioni su Discogs (account collegato)
    webMsg('#mb-msg', 'MusicBrainz non risponde: cerco le edizioni su Discogs…');
    const riprova = '<button type="button" class="ghost" id="mb-riprova">Riprova MusicBrainz</button>';
    try {
      const { data, error } = await sb.functions.invoke('discogs-collezione', { body: { azione: 'cerca', testo: [artista, titolo].filter(Boolean).join(' ') } });
      if (mia !== web.mbRicerca) return;
      if (error || data?.errore) throw new Error(data?.messaggio || 'Discogs non risponde');
      web.mb = (data.risultati ?? []).map(edizioneDaDiscogs);
      webMsg('#mb-msg', web.mb.length ? 'MusicBrainz non risponde: ecco le edizioni di Discogs. Scegli la tua (facoltativo):'
        : 'MusicBrainz non risponde e su Discogs non ho trovato edizioni.');
      $('#mb-list').innerHTML = htmlEdizioni() + riprova;
    } catch (e) {
      if (mia !== web.mbRicerca) return;
      webMsg('#mb-msg', `MusicBrainz non risponde (è spesso occupato) e nemmeno Discogs: ${e.message}`);
      $('#mb-list').innerHTML = riprova;
    }
  }
  mostraDati();
}
// Edizione trovata su Discogs, con gli stessi nomi di quelle di MusicBrainz dove serve
const edizioneDaDiscogs = (x) => ({ dc: true, id: `dc${x.release}`, release: x.release, title: x.titolo, artista: x.artista,
  date: x.anno ? String(x.anno) : '', country: x.paese || '', formatoDc: x.formato || '', etichettaDc: x.etichetta || '', catnoDc: x.catno || '', copertina: x.copertina || '' });
const htmlEdizioni = () => web.mb.map((r, i) => `
      <button type="button" class="mb-item" data-i="${i}">
        <img src="${esc(r.dc ? r.copertina : `https://coverartarchive.org/release/${r.id}/front-250`)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
        <span class="mb-txt"><b>${esc(r.title)}</b> <span class="muted">${esc(r.dc ? r.artista || '' : r['artist-credit']?.map((c) => c.name).join(', ') || '')}</span><br>
        ${esc((r.dc ? [r.date, r.country, r.formatoDc, r.etichettaDc, r.catnoDc]
          : [r.date?.slice(0, 4), r.country, (r.media ?? []).map((m) => m.format).filter(Boolean).join(' + '), mbEtichetta(r), mbCatalogo(r)]).filter(Boolean).join(' · '))}</span>
      </button>`).join('');
// Dati completi dell'edizione Discogs (tracce, edizione, formati, genere): una sola richiesta
function dettagliDc(ed) {
  ed.detP ??= sb.functions.invoke('discogs-collezione', { body: { azione: 'release', release: ed.release } })
    .then(({ data, error }) => { ed.det = !error && data && !data.errore ? data : {}; })
    .catch(() => { ed.det = {}; })
    .finally(() => { if (web.edizione === ed) mostraDati(false); });
  return ed.detP;
}

// Riepilogo dei campi: spuntati quelli vuoti, gli altri si spuntano per sovrascriverli
// Prezzo stimato Discogs dell'edizione: prezzo suggerito da Discogs per la condizione del disco
// (Near Mint se non è indicata), senza centesimi (funzione su Supabase)
async function prezzoDiscogs(ed) {
  if (web.discogs[ed.id]) return;
  web.discogs[ed.id] = { stato: 'carico' };
  try {
    const { data, error } = await sb.functions.invoke('discogs-prezzo', {
      body: ed.dc
        ? { release: ed.release, artista: ed.artista || fd.artista.value.trim(), titolo: ed.title, catno: ed.catnoDc, condizione: 'Near Mint' }
        : { mbid: ed.id, artista: ed['artist-credit']?.[0]?.name || fd.artista.value.trim(), titolo: ed.title,
            catno: mbCatalogo(ed), barcode: ed.barcode || '', formato: mbFormato(ed), condizione: 'Near Mint' },
    });
    if (error) throw error;
    web.discogs[ed.id] = data?.prezzo != null ? { stato: 'ok', ...data } : { stato: 'no', ...data };
  } catch { web.discogs[ed.id] = { stato: 'no', messaggio: 'Discogs non risponde: riprova più tardi.' }; }
  if (web.edizione === ed) mostraDati(false);
}

// La prima volta (o se Discogs la rifiuta) l'app chiede la chiave personale Discogs
// e la salva nella tabella "impostazioni", leggibile solo dal tuo account.
const CHIEDI_CHIAVE = ['manca_chiave', 'chiave_non_valida'];
const formChiaveDiscogs = (dc) => `
  <div class="discogs-chiave">
    <p><b>Prezzo Discogs:</b> ${dc.errore === 'manca_chiave' ? 'collega il tuo account Discogs (solo la prima volta).' : esc(dc.messaggio)}</p>
    <button type="button" class="primary" id="discogs-collega">Collega il tuo account Discogs</button>
    <p class="muted web-nota">Si apre Discogs: accedi con il tuo account (la password la vede solo Discogs) e premi <b>Authorize</b>.
      Poi, se non l’hai già fatto, in <a href="https://www.discogs.com/settings/seller" target="_blank" rel="noopener">Seller Settings</a> scegli la valuta <b>EUR</b>: senza, Discogs non dà i prezzi suggeriti (non devi vendere nulla).</p>
    <details><summary class="muted">Oppure usa una chiave personale Discogs</summary>
      <p class="muted web-nota">Su <a href="https://www.discogs.com/settings/developers" target="_blank" rel="noopener">Settings → Developers</a> premi <b>Generate new token</b>, copia la chiave e incollala qui.</p>
      <div class="con-pulsante"><input type="password" id="discogs-token" placeholder="Incolla qui la chiave Discogs" autocomplete="off" spellcheck="false"><button type="button" class="ghost" id="discogs-salva">Salva chiave</button></div>
    </details>
  </div>`;

// ---------- Collega Discogs (accesso ufficiale su discogs.com, OAuth) ----------
async function collegaDiscogs() {
  // La finestra va aperta subito (al clic), altrimenti il browser la blocca
  const fin = window.open('about:blank', 'discogs', 'width=620,height=760');
  const btn = $('#discogs-collega'); if (btn) { btn.disabled = true; btn.textContent = 'Apro Discogs…'; }
  try {
    const ritorno = new URL('discogs-collegato.html', location.href).href;
    const { data, error } = await sb.functions.invoke('discogs-collega', { body: { azione: 'inizia', ritorno } });
    if (error || !data?.url) throw new Error(data?.messaggio || 'Discogs non risponde: riprova tra poco.');
    if (fin) fin.location.href = data.url; else location.href = data.url;
  } catch (e) {
    fin?.close();
    toast(e.message);
    if (btn) { btn.disabled = false; btn.textContent = 'Collega il tuo account Discogs'; }
  }
}
// La pagina di ritorno avvisa qui (stessa origine): BroadcastChannel o, in mancanza, localStorage
function esitoCollegamento(d) {
  if (!d?.discogs) return;
  if (d.discogs === 'ok') {
    toast(d.utente ? `Discogs collegato come ${d.utente}.` : 'Discogs collegato.');
    for (const k of Object.keys(web.discogs)) if (web.discogs[k].stato === 'no') delete web.discogs[k];
    if (web.edizione) mostraDati(false); // ricalcola subito il prezzo
  } else {
    toast(d.discogs === 'annullato' ? 'Collegamento a Discogs annullato.' : 'Collegamento a Discogs non riuscito: riprova.');
    const btn = $('#discogs-collega'); if (btn) { btn.disabled = false; btn.textContent = 'Collega il tuo account Discogs'; }
  }
}
try { new BroadcastChannel('discogs').onmessage = (e) => esitoCollegamento(e.data); } catch {}
window.addEventListener('storage', (e) => { if (e.key === 'discogs-esito' && e.newValue) esitoCollegamento(JSON.parse(e.newValue)); });
async function salvaChiaveDiscogs() {
  const v = $('#discogs-token')?.value.trim();
  if (!v) return;
  const btn = $('#discogs-salva'); btn.disabled = true; btn.textContent = 'Salvo…';
  const { error } = await sb.from('impostazioni').upsert({ user_id: user.id, discogs_token: v, updated_at: new Date().toISOString() });
  if (error) { toast('Non sono riuscito a salvare la chiave.'); btn.disabled = false; btn.textContent = 'Salva chiave'; return; }
  toast('Chiave Discogs salvata.');
  for (const k of Object.keys(web.discogs)) if (web.discogs[k].stato === 'no') delete web.discogs[k];
  mostraDati(false); // riprova subito con la chiave nuova
}

function mostraDati(nuovaScelta = true) {
  const al = web.album, ed = web.edizione;
  if (nuovaScelta) web.spunte = {};
  if (!al && !ed) { $('#web-dati').innerHTML = ''; return; }
  if (ed) prezzoDiscogs(ed);
  if (ed?.dc) dettagliDc(ed);
  caricaTracce();
  const tc = web.tracce[ed ? `mb:${ed.id}` : `it:${al.collectionId}`];
  const dc = ed ? web.discogs[ed.id] : null;
  // Sempre il prezzo Near Mint: valore di un disco in ottime condizioni, qualunque sia la condizione della copia
  const cond = 'Near Mint';
  const condPrezzo = dc?.prezzi?.[cond] != null ? cond : dc?.condizione;
  const nuovo = !editingDisco;
  const v = {
    titolo: ed?.title || titoloPulito(al?.collectionName),
    anno: ed?.date?.slice(0, 4) || al?.releaseDate?.slice(0, 4) || '',
    etichetta: ed?.dc ? ed.det?.etichetta || ed.etichettaDc : ed ? mbEtichetta(ed) : etichettaItunes(al?.copyright),
    numero_catalogo: ed?.dc ? ed.det?.catno || ed.catnoDc : ed ? mbCatalogo(ed) : '',
    formato: ed?.dc ? (ed.det?.formati ?? []).join(', ') : ed ? mbFormato(ed) : '',
    stampa: ed?.dc ? ed.det?.stampa || '' : ed ? mbStampa(ed, web.mb) : '',
    genere: al?.primaryGenreName || (ed?.dc ? ed.det?.genere || '' : ''),
    prezzo_discogs: dc?.stato === 'ok' ? String(dc.prezzi?.[condPrezzo] ?? dc.prezzo) : '',
    tracce: tc?.stato === 'ok' ? tracceTesto(tc.tracce) : '',
  };
  const nomi = { titolo: 'Titolo', anno: 'Anno', etichetta: 'Etichetta', numero_catalogo: 'N. catalogo', formato: 'Formato', stampa: 'Edizione', genere: 'Genere', prezzo_discogs: 'Prezzo stimato Discogs', tracce: 'Tracce' };
  const righe = Object.entries(v).filter(([, x]) => x).map(([k, x]) => {
    const ora = fd[k].value.trim();
    const uguale = ora === String(x);
    // Spuntato se il campo è vuoto o cambia solo maiuscole/accenti; altrimenti lo spunti tu per sovrascrivere
    const spunta = web.spunte[k] ?? (!ora || normTxt(ora) === normTxt(String(x)) || (k === 'formato' && nuovo));
    const mostra = k === 'tracce'
      ? `${tc.tracce.length} brani${durataTotale(tc.tracce) ? ` · ${durataTesto(durataTotale(tc.tracce))}` : ''} <span class="muted">(da ${tc.fonte})</span>
         <details class="web-tracce"><summary>vedi</summary>${tabellaTracce(tc.tracce)}</details>`
      : k === 'prezzo_discogs' ? `${x} € <span class="muted">(prezzo suggerito da Discogs per un disco Near Mint, in ottime condizioni)</span> <a href="${esc(dc.url)}" target="_blank" rel="noopener">vedi su Discogs</a>` : esc(x);
    return `<label class="web-campo"><input type="checkbox" data-k="${k}" value="${esc(x)}" ${spunta && !uguale ? 'checked' : ''} ${uguale ? 'disabled' : ''}>
      <span><b>${nomi[k]}:</b> ${mostra}${ora && !uguale ? ` <span class="muted">(ora: ${esc(k === 'tracce' ? `${ora.split('\n').length} brani` : ora)})</span>` : ''}${uguale ? ' <span class="muted">(già così)</span>' : ''}</span></label>`;
  });
  const copEd = ed && !web.copertinaScelta
    ? `<label class="web-campo"><input type="checkbox" id="web-cop-ed" checked><span><b>Copertina:</b> quella di questa edizione (se disponibile)</span></label>` : '';
  $('#web-dati').innerHTML = `
    <p class="web-tit">Dati da inserire nel disco</p>
    ${righe.join('')}${copEd}
    ${dc?.stato === 'carico' ? '<p class="muted web-nota">Cerco il prezzo su Discogs…</p>' : ''}
    ${tc?.stato === 'carico' ? '<p class="muted web-nota">Cerco le tracce…</p>' : ''}
    ${ed?.dc && !ed.det ? '<p class="muted web-nota">Prendo i dati dell’edizione da Discogs…</p>' : ''}
    ${tc?.stato === 'no' ? '<p class="muted web-nota">Tracce non disponibili per questa scelta.</p>' : ''}
    ${dc?.stato === 'no' && !CHIEDI_CHIAVE.includes(dc.errore) ? `<p class="muted web-nota">Prezzo Discogs: ${esc(dc.messaggio || 'non disponibile.')}${dc.errore === 'impostazioni_venditore'
      ? ` <a href="${esc(dc.url)}" target="_blank" rel="noopener">Apri le impostazioni venditore</a> <button type="button" class="link" id="discogs-riprova">Riprova</button>`
      : dc.url ? ` <a href="${esc(dc.url)}" target="_blank" rel="noopener">vedi su Discogs</a>` : ''}</p>` : ''}
    ${dc?.stato === 'no' && CHIEDI_CHIAVE.includes(dc.errore) ? formChiaveDiscogs(dc) : ''}
    <p class="muted web-nota">${ed ? `Dati dell’edizione scelta su ${ed.dc ? 'Discogs' : 'MusicBrainz'}` : 'Dati di iTunes: l’etichetta è ricavata dai diritti, controllala'}${al?.primaryGenreName && ed ? ' · genere da iTunes' : ''}.</p>
    <button type="button" class="primary" id="web-applica">Inserisci i dati selezionati</button>`;
}

$('#cover-search').addEventListener('click', async () => {
  const artista = fd.artista.value.trim(), titolo = fd.titolo.value.trim();
  webBox(true);
  web.album = null; web.edizione = null; web.copertinaScelta = false; $('#web-dati').innerHTML = '';
  if (!artista && !titolo) { webMsg('#itunes-msg', 'Scrivi prima artista e titolo dell’album.'); webMsg('#mb-msg', ''); return; }
  webMsg('#itunes-msg', 'Cerco su iTunes…');
  const btn = $('#cover-search'); btn.disabled = true;
  mostraEdizioni(artista, titolo);
  try {
    const termine = `${artista} ${titolo}`.trim();
    const a = normTxt(artista), t = normTxt(titolo);
    const punti = (x) => (a && normTxt(x.artistName).includes(a) ? 2 : 0) + (t && normTxt(x.collectionName).includes(t) ? 3 : 0);
    let ris = await cercaItunes('it', termine);
    // Se nel negozio italiano manca l'album giusto, cerca anche in quello USA
    if (!ris.some((x) => punti(x) >= (t ? 3 : 2))) {
      const visti = new Set(ris.map((x) => x.collectionId));
      ris = ris.concat((await cercaItunes('us', termine)).filter((x) => !visti.has(x.collectionId)));
    }
    // Prima gli album con titolo e artista uguali a quelli scritti
    web.itunes = ris.map((x, i) => [x, punti(x), i]).sort((p, q) => q[1] - p[1] || p[2] - q[2]).map((p) => p[0]);
    webMsg('#itunes-msg', web.itunes.length ? 'Scegli la copertina:' : 'Nessuna copertina su iTunes: puoi usare quella di un’edizione MusicBrainz qui sotto.');
    $('#itunes-grid').innerHTML = web.itunes.map((x, i) => `
      <button type="button" class="itunes-item" data-i="${i}" title="${esc(x.artistName)} – ${esc(x.collectionName)}">
        <img src="${esc(x.artworkUrl100.replace('100x100bb', '200x200bb'))}" alt="" loading="lazy">
        <span class="it-alb">${esc(x.collectionName)}</span>
        <span class="it-art">${esc(x.artistName)}${x.releaseDate ? ' · ' + esc(x.releaseDate.slice(0, 4)) : ''}</span>
      </button>`).join('');
  } catch {
    webMsg('#itunes-msg', 'iTunes non risponde. Controlla la connessione e riprova.');
  } finally { btn.disabled = false; }
});

async function usaCopertina(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(r.status);
  newCoverBlob = await resizeImage(await r.blob(), 800);
  removeCover = false;
  setCoverPreview(`<img src="${URL.createObjectURL(newCoverBlob)}" alt="">`);
  $('#cover-remove').hidden = false;
}


$('#mb-list').addEventListener('click', (e) => {
  if (e.target.id === 'mb-riprova') mostraEdizioni(fd.artista.value.trim(), fd.titolo.value.trim());
});

$('#itunes-grid').addEventListener('click', async (e) => {
  const b = e.target.closest('.itunes-item');
  if (!b) return;
  const x = web.itunes[+b.dataset.i];
  webMsg('#itunes-msg', 'Scarico la copertina…');
  try {
    await usaCopertina(x.artworkUrl100.replace('100x100bb', '1000x1000bb'));
    web.album = x; web.copertinaScelta = true;
    for (const el of $('#itunes-grid').children) el.classList.toggle('scelto', el === b);
    webMsg('#itunes-msg', '✓ Copertina impostata. Puoi sceglierne un’altra.');
    // Cerca le edizioni dell'album scelto (titolo e artista come su iTunes)
    mostraEdizioni(x.artistName, titoloPulito(x.collectionName));
  } catch { webMsg('#itunes-msg', 'Non sono riuscito a scaricare la copertina. Riprova.'); }
});

$('#mb-list').addEventListener('click', (e) => {
  const b = e.target.closest('.mb-item');
  if (!b) return;
  const r = web.mb[+b.dataset.i];
  web.edizione = web.edizione === r ? null : r; // secondo clic: deseleziona
  if (web.edizione?.asin) web.asin = web.edizione.asin; // per "Apri su Amazon"
  for (const el of $('#mb-list').children) el.classList.toggle('scelto', web.edizione && el === b);
  mostraDati();
  $('#web-dati').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
});

$('#web-dati').addEventListener('click', async (e) => {
  if (e.target.id === 'discogs-salva') return salvaChiaveDiscogs();
  if (e.target.id === 'discogs-collega') return collegaDiscogs();
  if (e.target.id === 'discogs-riprova') { if (web.edizione) delete web.discogs[web.edizione.id]; return mostraDati(false); }
  if (e.target.id !== 'web-applica') return;
  const btn = e.target;
  for (const c of $('#web-dati').querySelectorAll('input[data-k]:checked')) fd[c.dataset.k].value = c.value;
  if ($('#web-cop-ed')?.checked && web.edizione) {
    btn.disabled = true; btn.textContent = 'Scarico la copertina…';
    try {
      const ed = web.edizione;
      if (ed.dc) {
        const url = ed.det?.copertina || ed.copertina;
        if (!url) throw new Error('nessuna');
        const { data } = await sb.functions.invoke('discogs-collezione', { body: { azione: 'copertina', url } });
        if (!(data instanceof Blob)) throw new Error('copertina');
        newCoverBlob = await resizeImage(data, 800);
        removeCover = false;
        setCoverPreview(`<img src="${URL.createObjectURL(newCoverBlob)}" alt="">`);
        $('#cover-remove').hidden = false;
      } else await usaCopertina(`https://coverartarchive.org/release/${ed.id}/front-500`);
    }
    catch { toast('Copertina dell’edizione non disponibile: usa iTunes o “Dal dispositivo”.'); }
  }
  webBox(false);
  toast('Dati inseriti: controlla e premi Salva.');
});
$('#itunes-close').addEventListener('click', () => webBox(false));
// Le spunte cambiate a mano restano anche quando arriva il prezzo Discogs
// Invio nel campo della chiave: salva la chiave (non il disco)
$('#web-dati').addEventListener('keydown', (e) => { if (e.target.id === 'discogs-token' && e.key === 'Enter') { e.preventDefault(); salvaChiaveDiscogs(); } });
$('#web-dati').addEventListener('change', (e) => { if (e.target.dataset?.k) web.spunte[e.target.dataset.k] = e.target.checked; });

// ---------- Apri su Amazon (il prezzo lo scrivi tu: Amazon non permette di leggerlo) ----------
$('#amazon-apri').addEventListener('click', () => {
  const parola = { 'Vinile LP': 'vinile', 'Vinile 7"': 'vinile 7', 'Vinile 12"': 'vinile', CD: 'cd', Cassetta: 'musicassetta' }[formatiDi(fd.formato.value)[0]] || '';
  const url = web.asin
    ? `https://www.amazon.it/dp/${encodeURIComponent(web.asin)}`
    : `https://www.amazon.it/s?k=${encodeURIComponent([fd.artista.value, fd.titolo.value, parola].map((s) => s.trim()).filter(Boolean).join(' '))}`;
  window.open(url, '_blank', 'noopener');
});

$('#cover-remove').addEventListener('click', () => {
  newCoverBlob = null;
  removeCover = true;
  $('#cover-file').value = '';
  setCoverPreview(vinylSVG('nuovo'));
  $('#cover-remove').hidden = true;
});

async function resizeImage(file, max) {
  const bmp = await createImageBitmap(file);
  const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * s);
  c.height = Math.round(bmp.height * s);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej()), 'image/jpeg', 0.85));
}

// Data acquisto: si scrive a mano (gg/mm/aaaa) oppure con "Oggi" o il calendario;
// nel campo nascosto "data_acquisto" resta la data nel formato del database (aaaa-mm-gg).
function impostaDataAcquisto(iso) {
  fd.data_acquisto.value = iso || '';
  $('#data-acq').value = scriviData(iso);
  $('#data-acq').setCustomValidity('');
}
$('#data-acq').addEventListener('input', (e) => {
  const iso = leggiData(e.target.value);
  fd.data_acquisto.value = iso ?? '';
  e.target.setCustomValidity(iso === null ? 'Data non valida: scrivila come gg/mm/aaaa (es. 12/05/2024).' : '');
});
$('#data-acq').addEventListener('blur', (e) => { const iso = leggiData(e.target.value); if (iso) e.target.value = scriviData(iso); });
$('#data-oggi').addEventListener('click', () => impostaDataAcquisto(todayISO()));
$('#data-cal').addEventListener('click', () => {
  const cal = $('#data-cal-in');
  cal.value = fd.data_acquisto.value || todayISO();
  try { cal.showPicker(); } catch { cal.style.pointerEvents = 'auto'; cal.focus(); cal.click(); }
});
$('#data-cal-in').addEventListener('change', (e) => { if (e.target.value) impostaDataAcquisto(e.target.value); });

function formValues(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    const v = el.value.trim();
    out[el.name] = v === '' ? null : el.type === 'number' ? Number(v) : v;
  }
  return out;
}

fd.addEventListener('submit', async (e) => {
  e.preventDefault();
  const row = formValues(fd);
  if (!row.formato) { toast('Scegli almeno un formato.'); $('#formati-scelte input')?.focus(); return; }
  row.tracce = leggiTracce(fd.tracce.value); // dal testo "N | Titolo | Durata" alla lista
  const btn = fd.querySelector('[type=submit]');
  btn.disabled = true;
  try {
    const old = editingDisco?.copertina_path ?? null;
    if (newCoverBlob) {
      const path = `${user.id}/${crypto.randomUUID()}.jpg`;
      const { error } = await sb.storage.from('copertine').upload(path, newCoverBlob, { contentType: 'image/jpeg' });
      if (error) throw error;
      row.copertina_path = path;
    } else if (removeCover) {
      row.copertina_path = null;
    }
    const q = editingDisco
      ? sb.from('dischi').update(row).eq('id', editingDisco.id).select().single()
      : sb.from('dischi').insert(row).select().single();
    const { data, error } = await q;
    if (error) throw error;
    if (old && (newCoverBlob || removeCover)) await sb.storage.from('copertine').remove([old]);
    if (editingDisco) dischi = dischi.map((x) => (x.id === data.id ? data : x));
    else dischi.push(data);
    await refreshCoverUrls();
    renderDischi();
    $('#dlg-disco').close();
    toast(editingDisco ? 'Disco aggiornato' : 'Disco aggiunto');
  } catch (err) {
    $('#disco-msg').textContent = errText(err);
  } finally {
    btn.disabled = false;
  }
});

// Eliminazione in due clic (niente confirm(), funziona ovunque)
function resetDelete(sel, hide) {
  const b = $(sel);
  b.hidden = hide;
  b.dataset.armed = '';
  b.textContent = 'Elimina';
}
function armedDelete(sel) {
  const b = $(sel);
  if (b.dataset.armed) return true;
  b.dataset.armed = '1';
  b.textContent = 'Conferma eliminazione';
  return false;
}

$('#del-disco').addEventListener('click', async () => {
  if (!armedDelete('#del-disco')) return;
  const d = editingDisco;
  skipReturnToView = true;
  const { error } = await sb.from('dischi').delete().eq('id', d.id);
  if (error) { $('#disco-msg').textContent = errText(error); return; }
  if (d.copertina_path) await sb.storage.from('copertine').remove([d.copertina_path]);
  dischi = dischi.filter((x) => x.id !== d.id);
  renderDischi();
  $('#dlg-disco').close();
  toast('Disco eliminato');
});

// ---------------- Concerti ----------------
const fc = $('#form-concerto');
fc.biglietto.innerHTML = opts(BIGLIETTO);
let editingConcerto = null;

function gigHTML(c) {
  const d = parseDate(c.data);
  const days = Math.round((d - parseDate(todayISO())) / 86400000);
  const when = days === 0 ? 'Oggi' : days === 1 ? 'Domani' : days > 1 && days <= 60 ? `Tra ${days} giorni` : '';
  const cls = c.biglietto === 'Acquistato' ? 'ok' : c.biglietto === 'Da comprare' ? 'todo' : 'na';
  const where = [c.luogo, c.citta].filter(Boolean).join(', ');
  const ora = c.ora ? ' · ore ' + c.ora.slice(0, 5) : '';
  return `<li><button class="gig" data-id="${esc(c.id)}">
    <div class="date"><b>${d.getDate()}</b><span>${esc(d.toLocaleDateString('it-IT', { month: 'short', year: 'numeric' }))}</span></div>
    <div>
      ${when ? `<div class="days">${esc(when)}</div>` : ''}
      <div class="a">${esc(c.artista)}</div>
      <div class="where">${esc(where || 'Luogo da definire')}${esc(ora)}</div>
      ${c.note ? `<div class="n">${esc(c.note)}</div>` : ''}
    </div>
    <span class="ticket ${cls}">${esc(c.biglietto)}</span>
  </button></li>`;
}

function renderConcerti() {
  fillSuggestions();
  const today = todayISO();
  const next = concerti.filter((c) => c.data >= today).sort((a, b) => (a.data + (a.ora ?? '')).localeCompare(b.data + (b.ora ?? '')));
  const past = concerti.filter((c) => c.data < today).sort((a, b) => b.data.localeCompare(a.data));
  $('#n-concerti').textContent = next.length || '';
  $('#concerti-next').innerHTML = next.map(gigHTML).join('');
  $('#concerti-past').innerHTML = past.map(gigHTML).join('');
  $('#concerti-empty').hidden = next.length > 0;
  $('#past-box').hidden = past.length === 0;
  $('#n-past').textContent = `(${past.length})`;
}

$('#tab-concerti').addEventListener('click', (e) => {
  const g = e.target.closest('.gig');
  if (g) viewConcerto(concerti.find((c) => c.id === g.dataset.id));
});

// ---- Scheda concerto in sola lettura: si entra in modifica solo con "Modifica" ----
let viewingConcerto = null;
function viewConcerto(c) {
  if (!c) return;
  viewingConcerto = c;
  const d = parseDate(c.data);
  const days = Math.round((d - parseDate(todayISO())) / 86400000);
  const when = days === 0 ? 'Oggi' : days === 1 ? 'Domani' : days > 1 ? `Tra ${days} giorni` : days === -1 ? 'Ieri' : `${-days} giorni fa`;
  const cls = c.biglietto === 'Acquistato' ? 'ok' : c.biglietto === 'Da comprare' ? 'todo' : 'na';
  $('#vc-date').innerHTML = `<span>${esc(d.toLocaleDateString('it-IT', { weekday: 'long' }))}</span>
    <b>${d.getDate()}</b><span>${esc(d.toLocaleDateString('it-IT', { month: 'long', year: 'numeric' }))}</span>
    ${c.ora ? `<span class="ora">ore ${esc(c.ora.slice(0, 5))}</span>` : ''}`;
  $('#vc-when').textContent = when;
  $('#vc-artista').textContent = c.artista;
  $('#vc-where').textContent = [c.luogo, c.citta].filter(Boolean).join(', ') || 'Luogo da definire';
  $('#vc-tags').innerHTML = `<span class="ticket ${cls}">Biglietto: ${esc(c.biglietto)}</span>`;
  const campi = [
    ['Data', d.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })],
    ['Ora', c.ora ? c.ora.slice(0, 5) : ''], ['Luogo', c.luogo], ['Città', c.citta],
    ['Prezzo', c.prezzo == null ? '' : c.prezzo.toLocaleString('it-IT', { style: 'currency', currency: 'EUR' })],
  ].filter(([, v]) => v);
  $('#vc-dl').innerHTML = campi.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('');
  $('#vc-note-box').hidden = !c.note;
  $('#vc-note').textContent = c.note ?? '';
  const dlg = $('#dlg-view-concerto');
  dlg.showModal();
  dlg.scrollTop = 0;
}
$('#vc-edit').addEventListener('click', () => {
  const c = viewingConcerto;
  $('#dlg-view-concerto').close();
  openConcerto(c);
});

// Chiudendo la modifica di un concerto esistente (Annulla, Esc o Salva) si torna alla sua scheda aggiornata.
let skipReturnToConcerto = false;
$('#dlg-concerto').addEventListener('close', () => {
  const back = !skipReturnToConcerto && editingConcerto && concerti.find((x) => x.id === editingConcerto.id);
  skipReturnToConcerto = false;
  if (back) viewConcerto(back);
});
$('#add-concerto').addEventListener('click', () => openConcerto(null));

function openConcerto(c) {
  editingConcerto = c;
  skipReturnToConcerto = false;
  fc.reset();
  $('#concerto-msg').textContent = '';
  $('#dlg-concerto-title').textContent = c ? 'Modifica concerto' : 'Nuovo concerto';
  for (const el of fc.elements) if (el.name && c) el.value = el.name === 'ora' ? (c.ora ?? '').slice(0, 5) : c[el.name] ?? '';
  resetDelete('#del-concerto', !c);
  $('#dlg-concerto').showModal();
}

fc.addEventListener('submit', async (e) => {
  e.preventDefault();
  const row = formValues(fc);
  const btn = fc.querySelector('[type=submit]');
  btn.disabled = true;
  try {
    const q = editingConcerto
      ? sb.from('concerti').update(row).eq('id', editingConcerto.id).select().single()
      : sb.from('concerti').insert(row).select().single();
    const { data, error } = await q;
    if (error) throw error;
    if (editingConcerto) concerti = concerti.map((x) => (x.id === data.id ? data : x));
    else concerti.push(data);
    renderConcerti();
    $('#dlg-concerto').close();
    toast(editingConcerto ? 'Concerto aggiornato' : 'Concerto aggiunto');
  } catch (err) {
    $('#concerto-msg').textContent = errText(err);
  } finally {
    btn.disabled = false;
  }
});

$('#del-concerto').addEventListener('click', async () => {
  if (!armedDelete('#del-concerto')) return;
  skipReturnToConcerto = true;
  const { error } = await sb.from('concerti').delete().eq('id', editingConcerto.id);
  if (error) { $('#concerto-msg').textContent = errText(error); return; }
  concerti = concerti.filter((x) => x.id !== editingConcerto.id);
  renderConcerti();
  $('#dlg-concerto').close();
  toast('Concerto eliminato');
});

// Chiudi dialog
for (const b of document.querySelectorAll('[data-close]')) b.addEventListener('click', () => b.closest('dialog').close());

// Mostra il login se non c'è sessione
const { data: { session } } = await sb.auth.getSession();
if (!session) $('#auth').hidden = false;

// ---------- Importa da Discogs ----------
// Legge la collezione dell'account collegato ("Collega Discogs") e la confronta con i dischi presenti:
//  - disco nuovo → lo aggiunge (dati, formato, tracce, copertina);
//  - disco già presente → aggiunge solo i formati mancanti e, se mancano, le tracce (e la copertina);
//  - altrimenti lo lascia com'è.
// Discogs permette circa 60 richieste al minuto: una chiamata ogni 1,1 secondi.
const imp = { gruppi: [], stop: false, inCorso: false, ultima: 0 };
const chiaveAlbum = (artista, titolo) =>
  `${normTxt(artista).replace(/^the /, '')}|${normTxt(titoloPulito(titolo) || titolo).replace(/^the /, '')}`;
async function turnoDiscogs(ms = 1100) {
  const attesa = imp.ultima + ms - Date.now();
  if (attesa > 0) await new Promise((r) => setTimeout(r, attesa));
  imp.ultima = Date.now();
}
async function chiamaDiscogs(body) {
  const { data, error } = await sb.functions.invoke('discogs-collezione', { body });
  if (error) throw new Error('Discogs non risponde: riprova tra poco.');
  if (data?.errore) throw new Error(data.messaggio || data.errore);
  return data;
}
const ordinaFormati = (lista) => FORMATI.filter((f) => lista.includes(f));
function statoImport(testo, fatti, totale) {
  $('#imp-stato').textContent = testo;
  const b = $('#imp-barra');
  b.hidden = totale == null;
  if (totale != null) { b.max = Math.max(totale, 1); b.value = fatti; }
}
function riepilogoImport() {
  const g = imp.gruppi;
  const nuovi = g.filter((x) => !x.esistente), agg = g.filter((x) => x.esistente && (x.mancanti.length || x.senzaTracce || x.senzaStampa));
  const pres = g.filter((x) => x.esistente && !x.mancanti.length && !x.senzaTracce && !x.senzaStampa);
  const voce = (x, extra = '') => `<li><b>${esc(x.artista)}</b> – ${esc(x.titolo)} <span class="muted">${esc(extra)}</span></li>`;
  const lista = (titolo, el, fn, aperta) => (el.length ? `<details${aperta ? ' open' : ''}><summary>${titolo} (${el.length})</summary><ul>${el.map(fn).join('')}</ul></details>` : '');
  $('#imp-riepilogo').innerHTML =
    lista('Nuovi da aggiungere', nuovi, (x) => voce(x, x.formati.join(', ')), true) +
    lista('Già presenti: da completare', agg, (x) => voce(x, [x.mancanti.length ? `+ ${x.mancanti.join(', ')}` : '', x.senzaTracce ? '+ tracce' : '', x.senzaStampa ? '+ edizione' : ''].filter(Boolean).join(' · ')), true) +
    lista('Già presenti e completi', pres, (x) => voce(x), false);
  return { nuovi: nuovi.length, agg: agg.length, pres: pres.length };
}
async function apriImport() {
  if (imp.inCorso) { $('#dlg-import').showModal(); return; }
  imp.gruppi = []; imp.stop = false;
  $('#imp-riepilogo').innerHTML = ''; $('#imp-via').hidden = true; $('#imp-opzioni').hidden = $('#imp-backup-box').hidden = true;
  $('#imp-conferma').hidden = true; imp.confermato = false; $('#imp-via').classList.remove('rischio');
  $('#imp-chiudi').textContent = 'Chiudi';
  $('#dlg-import').showModal();
  imp.inCorso = true;
  try {
    // 1) Legge tutta la collezione (100 dischi per pagina)
    const tutti = [];
    let p = 1, pagine = 1;
    do {
      statoImport(`Leggo la collezione Discogs… pagina ${p}${pagine > 1 ? ` di ${pagine}` : ''}`, p - 1, pagine);
      await turnoDiscogs(2500); // ogni pagina fa più richieste a Discogs
      const j = await chiamaDiscogs({ azione: 'pagina', pagina: p });
      pagine = j.pagine; tutti.push(...j.dischi);
      p++;
    } while (p <= pagine && !imp.stop && $('#dlg-import').open);
    if (imp.stop || !$('#dlg-import').open) { statoImport('Importazione annullata.'); return; }
    // 2) Confronta con i dischi presenti (stesso artista e titolo, anche se cambia il formato)
    const presenti = new Map();
    for (const d of dischi) { const k = chiaveAlbum(d.artista, d.titolo); if (!presenti.has(k)) presenti.set(k, d); }
    const gruppi = new Map();
    for (const x of tutti) {
      const k = chiaveAlbum(x.artista, x.titolo);
      if (!gruppi.has(k)) gruppi.set(k, { ...x, edizioni: [], formati: [], esistente: presenti.get(k) ?? null });
      const g = gruppi.get(k);
      g.edizioni.push(x);
      g.formati = ordinaFormati([...new Set([...g.formati, ...x.formati])]);
    }
    imp.gruppi = [...gruppi.values()].map((g) => ({
      ...g,
      mancanti: g.esistente ? g.formati.filter((f) => !formatiDi(g.esistente.formato).includes(f)) : [],
      senzaTracce: !!g.esistente && !g.esistente.tracce?.length,
      senzaStampa: !!g.esistente && !g.esistente.stampa?.trim(),
    }));
    const n = riepilogoImport();
    statoImport(`Su Discogs ci sono ${tutti.length} dischi: ${n.nuovi} nuovi, ${n.agg} già presenti da completare, ${n.pres} già presenti e completi.`);
    if (n.nuovi + n.agg) {
      $('#imp-via').hidden = false; $('#imp-opzioni').hidden = $('#imp-backup-box').hidden = false;
      $('#imp-via').textContent = `Importa (${n.nuovi + n.agg})`;
      const min = Math.ceil((n.nuovi + n.agg) * 2.4 / 60);
      $('#imp-stato').textContent += ` Ci vorranno circa ${min} minut${min === 1 ? 'o' : 'i'}: tieni aperta questa finestra.`;
    }
  } catch (e) {
    statoImport(e.message);
  } finally {
    imp.inCorso = false;
  }
}
async function copertinaDiscogs(url) {
  if (!url || /spacer\.gif/.test(url)) return null;
  const { data, error } = await sb.functions.invoke('discogs-collezione', { body: { azione: 'copertina', url } });
  if (error || !(data instanceof Blob)) return null;
  const blob = await resizeImage(data, 800);
  const path = `${user.id}/${crypto.randomUUID()}.jpg`;
  const up = await sb.storage.from('copertine').upload(path, blob, { contentType: 'image/jpeg' });
  return up.error ? null : path;
}
async function eseguiImport() {
  const lavoro = imp.gruppi.filter((g) => !g.esistente || g.mancanti.length || g.senzaTracce || g.senzaStampa);
  const copertine = $('#imp-copertine').checked;
  $('#imp-via').hidden = true; $('#imp-opzioni').hidden = $('#imp-backup-box').hidden = true; $('#imp-conferma').hidden = true;
  imp.confermato = false; $('#imp-via').classList.remove('rischio');
  if ($('#imp-backup-prima').checked) {
    statoImport('Scarico il Backup di quello che c’è ora…');
    if (!(await scaricaBackup())) {
      statoImport('Il Backup non è riuscito, quindi non ho importato niente. Riprova.');
      $('#imp-via').hidden = false; $('#imp-opzioni').hidden = $('#imp-backup-box').hidden = false; $('#imp-via').textContent = `Importa (${lavoro.length})`;
      return;
    }
  }
  imp.inCorso = true; imp.stop = false;
  $('#imp-chiudi').textContent = 'Interrompi';
  let aggiunti = 0, aggiornati = 0;
  const errori = [];
  try {
    for (let i = 0; i < lavoro.length && !imp.stop; i++) {
      const g = lavoro[i];
      statoImport(`${i + 1} di ${lavoro.length}: ${g.artista} – ${g.titolo}`, i, lavoro.length);
      try {
        // Tracce e stampa: per i nuovi e per i presenti che non le hanno
        let tracce = null, stampa = null;
        if (!g.esistente || g.senzaTracce || g.senzaStampa) {
          await turnoDiscogs(2200); // edizione + album originale = 2 richieste a Discogs
          ({ tracce, stampa } = await chiamaDiscogs({ azione: 'tracce', release: g.release }));
        }
        if (!g.esistente) {
          const row = {
            artista: g.artista, titolo: g.titolo, anno: g.anno, formato: g.formati.join(', '),
            etichetta: g.etichetta, numero_catalogo: g.catno, genere: g.genere, stato: 'Acquistato',
            condizioni: CONDIZIONI.includes(g.condizioni) ? g.condizioni : null,
            annotazioni: g.note, tracce: tracce?.length ? tracce : null, stampa: stampa || null,
          };
          if (copertine) row.copertina_path = await copertinaDiscogs(g.copertina);
          const { error } = await sb.from('dischi').insert(row);
          if (error) throw error;
          aggiunti++;
        } else {
          const d = g.esistente, mod = {};
          if (g.mancanti.length) mod.formato = ordinaFormati([...formatiDi(d.formato), ...g.mancanti]).join(', ');
          if (g.senzaTracce && tracce?.length) mod.tracce = tracce;
          if (g.senzaStampa && stampa) mod.stampa = stampa;
          if (copertine && !d.copertina_path) { const c = await copertinaDiscogs(g.copertina); if (c) mod.copertina_path = c; }
          if (Object.keys(mod).length) {
            const { error } = await sb.from('dischi').update(mod).eq('id', d.id);
            if (error) throw error;
            aggiornati++;
          }
        }
      } catch (e) {
        errori.push(`${g.artista} – ${g.titolo}: ${errText(e)}`);
        if (/ricollega|Collega prima/i.test(e.message)) break;
      }
    }
  } finally {
    imp.inCorso = false;
    $('#imp-chiudi').textContent = 'Chiudi';
    statoImport(`${imp.stop ? 'Importazione interrotta. ' : 'Importazione finita. '}Aggiunti ${aggiunti} dischi, completati ${aggiornati}.` +
      (errori.length ? ` Non riusciti: ${errori.length}.` : ''), 1, 1);
    $('#imp-riepilogo').innerHTML = errori.length
      ? `<details open><summary>Non riusciti (${errori.length})</summary><ul>${errori.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>` : '';
    await loadAll();
  }
}
$('#importa-discogs').addEventListener('click', apriImport);
$('#imp-via').addEventListener('click', () => {
  if (imp.confermato) return eseguiImport();
  // seconda conferma, con i numeri
  const g = imp.gruppi;
  const nuovi = g.filter((x) => !x.esistente).length;
  const agg = g.filter((x) => x.esistente && (x.mancanti.length || x.senzaTracce || x.senzaStampa)).length;
  const min = Math.ceil((nuovi + agg) * 2.4 / 60);
  $('#imp-conferma-testo').innerHTML = `<b>Sei sicuro?</b> Aggiungo ${esc(nDischi(nuovi))} ${nuovi === 1 ? 'nuovo' : 'nuovi'} e ne completo ${agg} già ${agg === 1 ? 'presente' : 'presenti'}. ` +
    `Ci vorranno circa ${min} minut${min === 1 ? 'o' : 'i'}.`;
  $('#imp-conferma').hidden = false; imp.confermato = true;
  $('#imp-via').textContent = 'Sì, importa';
});
$('#imp-chiudi').addEventListener('click', () => {
  if (imp.inCorso) { imp.stop = true; $('#imp-chiudi').textContent = 'Interrompo…'; return; }
  $('#dlg-import').close();
});
$('#dlg-import').addEventListener('cancel', (e) => { if (imp.inCorso) { e.preventDefault(); imp.stop = true; } });

// ---------------- Importa libreria (Backup zip, backup.json o un file CSV) ----------------
// Regole come per Discogs: un album già presente non si duplica; si aggiungono i formati
// mancanti e si riempiono solo i campi vuoti (quello che hai già scritto non cambia mai).
const lib = { dischi: [], concerti: [], zip: null, scartati: [], stop: false, inCorso: false };
const CAMPI_DISCO = ['artista', 'titolo', 'anno', 'genere', 'formato', 'stampa', 'etichetta', 'stato', 'stato_acquisto', 'condizioni',
  'data_acquisto', 'prezzo', 'prezzo_amazon', 'prezzo_discogs', 'note', 'numero_catalogo', 'posizione', 'annotazioni', 'tracce'];
const CAMPI_CONCERTO = ['artista', 'data', 'ora', 'luogo', 'citta', 'biglietto', 'prezzo', 'note'];
const NOMI_CAMPI = Object.fromEntries([...COLONNE_DISCHI, ['tracce', 'Tracce']]);
const NOMI_CAMPI_CONCERTO = Object.fromEntries(COLONNE_CONCERTI);
// Nomi di colonna riconosciuti (in italiano, in inglese e quelli dell'esportazione CSV di Discogs)
const SINONIMI_DISCO = {
  artista: ['artista', 'artist', 'artists', 'autore', 'interprete', 'band', 'gruppo'],
  titolo: ['album', 'titolo', 'title', 'titolo album', 'album title', 'disco', 'release'],
  anno: ['anno', 'year', 'released', 'anno uscita', 'anno di uscita', 'release year', 'uscita'],
  genere: ['genere', 'genre', 'genres', 'stile', 'style'],
  formato: ['formato', 'format', 'formati', 'supporto', 'media', 'tipo'],
  stampa: ['edizione', 'stampa', 'pressing', 'edition'],
  etichetta: ['etichetta', 'label', 'labels', 'casa discografica'],
  stato: ['stato', 'status'],
  stato_acquisto: ['nuovo usato', 'nuovo o usato', 'new used'],
  condizioni: ['condizioni', 'condizione', 'condition', 'media condition', 'collection media condition', 'grading', 'valutazione'],
  data_acquisto: ['data acquisto', 'data di acquisto', 'acquistato il', 'purchase date', 'date purchased'],
  prezzo: ['prezzo acquisto', 'prezzo di acquisto', 'prezzo', 'price', 'costo', 'pagato', 'purchase price'],
  prezzo_amazon: ['prezzo riferimento amazon', 'prezzo amazon', 'amazon'],
  prezzo_discogs: ['prezzo stimato discogs', 'prezzo discogs', 'valore', 'valore stimato', 'value'],
  note: ['luogo acquisto', 'luogo di acquisto', 'luogo', 'negozio', 'acquistato da', 'shop', 'store'],
  numero_catalogo: ['n catalogo', 'numero catalogo', 'numero di catalogo', 'catalogo', 'catalog', 'catalog number', 'catno', 'cat no'],
  posizione: ['posizione', 'collocazione', 'scaffale', 'location', 'cartella'],
  annotazioni: ['note', 'notes', 'annotazioni', 'commenti', 'collection notes'],
  file_copertina: ['file copertina'],
};
const SINONIMI_CONCERTO = {
  artista: ['artista', 'artist', 'band', 'gruppo'],
  data: ['data', 'date', 'giorno'],
  ora: ['ora', 'orario', 'time'],
  luogo: ['luogo', 'locale', 'venue', 'arena'],
  citta: ['citta', 'city'],
  biglietto: ['biglietto', 'ticket'],
  prezzo: ['prezzo', 'price', 'costo'],
  note: ['note', 'notes'],
};

/** Legge un CSV: separatore ; , o tabulazione (scelto dalla prima riga), virgolette come Excel. */
function leggiCSV(testo) {
  testo = testo.replace(/^\uFEFF/, '');
  const prima = testo.split(/\r?\n/, 1)[0];
  const sep = [';', '\t', ','].map((c) => [c, prima.split(c).length]).sort((a, b) => b[1] - a[1])[0][0];
  const righe = [];
  let riga = [], campo = '', virg = false;
  for (let i = 0; i < testo.length; i++) {
    const c = testo[i];
    if (virg) {
      if (c === '"') { if (testo[i + 1] === '"') { campo += '"'; i++; } else virg = false; }
      else campo += c;
    } else if (c === '"' && campo === '') virg = true;
    else if (c === sep) { riga.push(campo); campo = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && testo[i + 1] === '\n') i++;
      riga.push(campo); campo = '';
      if (riga.some((x) => x.trim())) righe.push(riga);
      riga = [];
    } else campo += c;
  }
  riga.push(campo);
  if (riga.some((x) => x.trim())) righe.push(riga);
  return righe;
}

/** Abbina le intestazioni del CSV ai campi: { indici:{campo:n}, usate:[[intestazione,campo]], ignorate:[…] } */
function abbinaColonne(intest, sinonimi) {
  const indici = {}, usate = [], ignorate = [];
  intest.forEach((h, i) => {
    const n = normTxt(h);
    const campo = n && Object.keys(sinonimi).find((k) => !(k in indici) && sinonimi[k].includes(n));
    if (campo) { indici[campo] = i; usate.push([h.trim(), campo]); } else if (h.trim()) ignorate.push(h.trim());
  });
  return { indici, usate, ignorate };
}

// ---- Conversione dei valori ----
function numeroLib(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v).replace(/[^\d,.-]/g, '');
  if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else s = s.replace(',', '.');
  const n = parseFloat(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}
function annoLib(v) {
  const m = String(v ?? '').match(/\b(18[89]\d|19\d\d|20\d\d|2100)\b/);
  return m ? Number(m[1]) : null;
}
function dataLib(v) {
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  let a, me, g;
  if (m) [, a, me, g] = m;
  else if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b/))) { [, g, me, a] = m; if (a.length === 2) a = (+a > 50 ? '19' : '20') + a; }
  else return null;
  const d = new Date(Date.UTC(+a, +me - 1, +g));
  return d.getUTCMonth() === +me - 1 && +a >= 1880 ? d.toISOString().slice(0, 10) : null;
}
function oraLib(v) {
  const m = String(v ?? '').match(/\b(\d{1,2})[:.](\d{2})/);
  return m && +m[1] < 24 && +m[2] < 60 ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
}
/** Testo libero ("LP, Album, RE", "2xCD", "Vinile LP, CD") → formati dell'app */
function formatiLib(v) {
  let s = String(v ?? '').trim();
  if (!s) return [];
  const esatti = s.split(/\s*[,;/+]\s*/).map((x) => FORMATI.find((f) => normTxt(f) === normTxt(x)) || null);
  if (esatti.every(Boolean)) return ordinaFormati(esatti);
  const out = new Set();
  s = s.replace(/\b\d+\s*x\s*/gi, ' '); // "2xCD" → "CD"
  if (/7\s*("|''|”|inch|pollici)/i.test(s)) out.add('Vinile 7"');
  if (/12\s*("|''|”|inch|pollici)/i.test(s) && !/\bLP\b/i.test(s)) out.add('Vinile 12"');
  if (/\bLP\b|vinyl|vinile|\b33\b/i.test(s) && !out.size) out.add('Vinile LP');
  if (/\bCD|SACD|compact disc/i.test(s)) out.add('CD');
  if (/cass|musicassetta|\bMC\b/i.test(s)) out.add('Cassetta');
  if (/box/i.test(s)) out.add('Box set');
  if (/digital|digitale|\bfile\b|mp3|flac/i.test(s)) out.add('Digitale');
  if (/streaming/i.test(s)) out.add('Streaming');
  return out.size ? ordinaFormati([...out]) : ['Altro'];
}
function condizioniLib(v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  const esatta = CONDIZIONI.find((c) => c.toLowerCase() === s.toLowerCase());
  if (esatta) return esatta;
  if (/near mint|\(NM|M-|^NM\b/i.test(s)) return 'Near Mint';
  if (/^mint|\(M\)|^M$/i.test(s)) return 'Mint';
  if (/VG\+|very good plus/i.test(s)) return 'VG+';
  if (/\bVG\b|very good/i.test(s)) return 'VG';
  if (/good|\(G\+?\)|^G\+?$/i.test(s)) return 'Good';
  if (/fair|^F$/i.test(s)) return 'Fair';
  if (/poor|^P$/i.test(s)) return 'Poor';
  return null;
}
const scegli = (v, lista) => lista.find((x) => normTxt(x) === normTxt(v)) ?? null;
const testoLib = (v) => (v == null ? null : String(v).trim() || null);

/** Una riga (da CSV o da backup.json) → disco pronto per il database (null se manca artista o album) */
function discoDaRiga(r) {
  const artista = testoLib(r.artista)?.replace(/\s+\(\d+\)$/, ''), titolo = testoLib(r.titolo); // "Genesis (2)" di Discogs → "Genesis"
  if (!artista || !titolo) return null;
  const stato = scegli(r.stato, STATI) ?? (/desider|wish/i.test(r.stato ?? '') ? 'Desiderato' : 'Acquistato');
  let tracce = Array.isArray(r.tracce) ? r.tracce.filter((t) => t && t.titolo) : null;
  return {
    artista, titolo,
    anno: annoLib(r.anno),
    genere: testoLib(r.genere),
    formati: formatiLib(r.formato),
    stampa: testoLib(r.stampa),
    etichetta: testoLib(r.etichetta),
    stato,
    stato_acquisto: scegli(r.stato_acquisto, STATO_ACQUISTO) ?? (/^new$/i.test(r.stato_acquisto ?? '') ? 'Nuovo' : /^used$/i.test(r.stato_acquisto ?? '') ? 'Usato' : null),
    condizioni: condizioniLib(r.condizioni),
    data_acquisto: dataLib(r.data_acquisto),
    prezzo: numeroLib(r.prezzo),
    prezzo_amazon: numeroLib(r.prezzo_amazon),
    prezzo_discogs: numeroLib(r.prezzo_discogs),
    note: testoLib(r.note),
    numero_catalogo: testoLib(r.numero_catalogo),
    posizione: testoLib(r.posizione),
    annotazioni: testoLib(r.annotazioni),
    tracce: tracce?.length ? tracce : null,
    file_copertina: testoLib(r.file_copertina),
  };
}
function concertoDaRiga(r) {
  const artista = testoLib(r.artista), data = dataLib(r.data);
  if (!artista || !data) return null;
  return {
    artista, data, ora: oraLib(r.ora), luogo: testoLib(r.luogo), citta: testoLib(r.citta),
    biglietto: scegli(r.biglietto, ['Da comprare', 'Acquistato', 'Non serve']) ?? 'Da comprare',
    prezzo: numeroLib(r.prezzo), note: testoLib(r.note),
  };
}
const vuoto = (v) => v == null || v === '' || (Array.isArray(v) && !v.length);

/** CSV → righe con i nomi dei campi; capisce da solo se sono dischi o concerti */
function righeDaCSV(testo, tipo) {
  const [intest = [], ...dati] = leggiCSV(testo);
  if (!tipo) {
    const d = abbinaColonne(intest, SINONIMI_DISCO).indici;
    tipo = 'titolo' in d ? 'dischi' : 'data' in abbinaColonne(intest, SINONIMI_CONCERTO).indici ? 'concerti' : 'dischi';
  }
  const ab = abbinaColonne(intest, tipo === 'dischi' ? SINONIMI_DISCO : SINONIMI_CONCERTO);
  const righe = dati.map((r) => Object.fromEntries(Object.entries(ab.indici).map(([k, i]) => [k, r[i] ?? ''])));
  return { tipo, righe, ...ab };
}

function statoLib(testo, fatti, totale) {
  $('#lib-stato').textContent = testo;
  const b = $('#lib-barra');
  b.hidden = totale == null;
  if (totale != null) { b.max = Math.max(totale, 1); b.value = fatti; }
}

async function leggiFileLib(file) {
  lib.dischi = []; lib.concerti = []; lib.zip = null; lib.scartati = []; lib.colonne = []; lib.haDischi = false; lib.haConcerti = false;
  const nome = file.name.toLowerCase();
  let grezziD = [], grezziC = [];
  const daCSV = (testo, tipo, etichetta) => {
    const x = righeDaCSV(testo, tipo);
    lib.colonne.push({ file: etichetta, tipo: x.tipo, usate: x.usate, ignorate: x.ignorate });
    (x.tipo === 'dischi' ? grezziD : grezziC).push(...x.righe);
    if (x.tipo === 'dischi') lib.haDischi = true; else lib.haConcerti = true;
  };
  if (nome.endsWith('.zip') || file.type === 'application/zip') {
    const { default: JSZip } = await import('./vendor/jszip.js');
    const zip = await JSZip.loadAsync(file);
    lib.zip = zip;
    const json = zip.file(/(^|\/)backup\.json$/i)[0];
    if (json) {
      const j = JSON.parse(await json.async('string'));
      grezziD = j.dischi ?? []; grezziC = j.concerti ?? [];
      lib.haDischi = Array.isArray(j.dischi); lib.haConcerti = Array.isArray(j.concerti);
      lib.origine = `Backup${j.creato ? ` del ${new Date(j.creato).toLocaleDateString('it-IT')}` : ''}`;
    } else {
      const csv = zip.file(/\.csv$/i);
      if (!csv.length) throw new Error('Nel file zip non trovo né backup.json né file CSV.');
      for (const f of csv) daCSV(await f.async('string'), /concert/i.test(f.name) ? 'concerti' : /dischi|disc|album/i.test(f.name) ? 'dischi' : null, f.name);
      lib.origine = 'File zip';
    }
  } else if (nome.endsWith('.json')) {
    const j = JSON.parse(await file.text());
    grezziD = Array.isArray(j) ? j : j.dischi ?? []; grezziC = j.concerti ?? [];
    lib.haDischi = Array.isArray(j) || Array.isArray(j.dischi); lib.haConcerti = Array.isArray(j.concerti);
    lib.origine = 'File backup.json (senza copertine)';
  } else {
    daCSV(await file.text(), null, file.name);
    lib.origine = 'File CSV';
  }

  // Dischi: uno per album (stesso artista e titolo), unendo i formati e i campi delle righe doppie
  const presenti = new Map();
  for (const d of dischi) { const k = chiaveAlbum(d.artista, d.titolo); if (!presenti.has(k)) presenti.set(k, d); }
  const gruppi = new Map();
  for (const r of grezziD) {
    const d = discoDaRiga(r);
    if (!d) { lib.scartati.push(`Disco senza artista o album: ${[r.artista, r.titolo].filter(Boolean).join(' – ') || '(riga vuota)'}`); continue; }
    const k = chiaveAlbum(d.artista, d.titolo);
    const g = gruppi.get(k);
    if (!g) { gruppi.set(k, d); continue; }
    g.formati = ordinaFormati([...new Set([...g.formati, ...d.formati])]);
    for (const c of [...CAMPI_DISCO, 'file_copertina']) if (vuoto(g[c]) && !vuoto(d[c])) g[c] = d[c];
  }
  for (const [k, d] of gruppi) {
    if (!d.formati.length) d.formati = ['Altro'];
    const e = presenti.get(k) ?? null;
    const x = { ...d, esistente: e, mod: {} };
    if (e) {
      const mancanti = d.formati.filter((f) => f !== 'Altro' && !formatiDi(e.formato).includes(f));
      if (mancanti.length) x.mod.formato = ordinaFormati([...formatiDi(e.formato), ...mancanti]).join(', ');
      for (const c of CAMPI_DISCO) if (!['artista', 'titolo', 'formato', 'stato'].includes(c) && vuoto(e[c]) && !vuoto(d[c])) x.mod[c] = d[c];
      x.mancanti = mancanti;
      x.copertina = !e.copertina_path && !!copertinaZip(d.file_copertina);
    } else x.copertina = !!copertinaZip(d.file_copertina);
    lib.dischi.push(x);
  }

  // Concerti: stesso artista nello stesso giorno = stesso concerto
  const chiaveConc = (c) => `${normTxt(c.artista)}|${c.data}`;
  const concPresenti = new Map(concerti.map((c) => [chiaveConc(c), c]));
  const visti = new Set();
  for (const r of grezziC) {
    const c = concertoDaRiga(r);
    if (!c) { lib.scartati.push(`Concerto senza artista o data valida: ${[r.artista, r.data].filter(Boolean).join(' – ') || '(riga vuota)'}`); continue; }
    const k = chiaveConc(c);
    if (visti.has(k)) continue;
    visti.add(k);
    const e = concPresenti.get(k) ?? null, mod = {};
    if (e) for (const f of CAMPI_CONCERTO) if (f !== 'biglietto' && vuoto(e[f]) && !vuoto(c[f])) mod[f] = c[f];
    lib.concerti.push({ ...c, esistente: e, mod });
  }
}
const copertinaZip = (path) => (lib.zip && path ? lib.zip.file(path) : null);

const modoLib = () => document.querySelector('input[name="lib-modo"]:checked')?.value ?? 'completa';
const nDischi = (n) => `${n} ${n === 1 ? 'disco' : 'dischi'}`, nConcerti = (n) => `${n} ${n === 1 ? 'concerto' : 'concerti'}`;
function riepilogoSostituisci() {
  const D = lib.dischi, C = lib.concerti;
  const conCop = D.filter((x) => copertinaZip(x.file_copertina)).length;
  const voce = (a, b, extra = '') => `<li><b>${esc(a)}</b> – ${esc(b)} <span class="muted">${esc(extra)}</span></li>`;
  const lista = (titolo, el, fn, aperta) => (el.length ? `<details${aperta ? ' open' : ''}><summary>${titolo} (${el.length})</summary><ul>${el.map(fn).join('')}</ul></details>` : '');
  const dataIt = (s) => new Date(s + 'T12:00').toLocaleDateString('it-IT');
  const via = [lib.haDischi ? `<b>${nDischi(dischi.length)}</b>` : '', lib.haConcerti ? `<b>${nConcerti(concerti.length)}</b>` : ''].filter(Boolean).join(' e ');
  const su = [lib.haDischi ? `${nDischi(D.length)}${conCop ? ` (${conCop} con copertina)` : ''}` : '', lib.haConcerti ? `${nConcerti(C.length)}` : ''].filter(Boolean).join(' e ');
  const resta = !lib.haConcerti && concerti.length ? ' I concerti non sono nel file e restano come sono.' : !lib.haDischi && dischi.length ? ' I dischi non sono nel file e restano come sono.' : '';
  const senzaCop = lib.haDischi && !lib.zip && dischi.some((d) => d.copertina_path) ? ' <b>Attenzione:</b> questo file non contiene copertine, quindi le copertine attuali andranno perse.' : '';
  $('#lib-riepilogo').innerHTML = `<p class="lib-avviso">Elimino ${via || 'niente'} presenti ora e carico ${su || 'niente'} dal file.${resta}${senzaCop}</p>` +
    lista('Dischi che verranno caricati', D, (x) => voce(x.artista, x.titolo, x.formati.join(', ')), false) +
    lista('Concerti che verranno caricati', C, (x) => voce(x.artista, dataIt(x.data), x.luogo || x.citta || ''), false) +
    lista('Righe scartate', lib.scartati.map((t) => ({ t })), (x) => `<li class="muted">${esc(x.t)}</li>`, false);
  return D.length + C.length + (lib.haDischi ? dischi.length : 0) + (lib.haConcerti ? concerti.length : 0);
}
/** Ridisegna il riepilogo e il pulsante secondo la modalità scelta */
function aggiornaLib() {
  $('#lib-conferma').hidden = true; lib.confermato = false;
  const via = $('#lib-via');
  $('#lib-backup-c-box').hidden = $('#lib-modo').hidden;
  via.classList.remove('rischio');
  if (modoLib() === 'sostituisci') {
    const n = riepilogoSostituisci();
    via.hidden = !n; via.textContent = 'Sostituisci tutto…';
  } else {
    const n = riepilogoLib();
    const tot = n.nD + n.aD + n.nC + n.aC;
    via.hidden = !tot; via.textContent = `Importa (${tot})`;
  }
}
function riepilogoLib() {
  const D = lib.dischi, C = lib.concerti;
  const da = (x) => Object.keys(x.mod).length || (x.esistente && x.copertina);
  const nD = D.filter((x) => !x.esistente), aD = D.filter((x) => x.esistente && da(x)), pD = D.filter((x) => x.esistente && !da(x));
  const nC = C.filter((x) => !x.esistente), aC = C.filter((x) => x.esistente && Object.keys(x.mod).length), pC = C.filter((x) => x.esistente && !Object.keys(x.mod).length);
  const voce = (a, b, extra = '') => `<li><b>${esc(a)}</b> – ${esc(b)} <span class="muted">${esc(extra)}</span></li>`;
  const lista = (titolo, el, fn, aperta) => (el.length ? `<details${aperta ? ' open' : ''}><summary>${titolo} (${el.length})</summary><ul>${el.map(fn).join('')}</ul></details>` : '');
  const campiD = (x) => [x.mancanti?.length ? `+ ${x.mancanti.join(', ')}` : '',
    ...Object.keys(x.mod).filter((k) => k !== 'formato').map((k) => `+ ${(NOMI_CAMPI[k] || k).toLowerCase()}`), x.copertina ? '+ copertina' : ''].filter(Boolean).join(' · ');
  const campiC = (x) => Object.keys(x.mod).map((k) => `+ ${(NOMI_CAMPI_CONCERTO[k] || k).toLowerCase()}`).join(' · ');
  const dataIt = (s) => new Date(s + 'T12:00').toLocaleDateString('it-IT');
  const colonne = (lib.colonne ?? []).map((c) => `<details><summary>Colonne di ${esc(c.file)} (${c.tipo})</summary><ul>
      ${c.usate.map(([h, k]) => `<li>${esc(h)} → <b>${esc((c.tipo === 'dischi' ? NOMI_CAMPI : NOMI_CAMPI_CONCERTO)[k] || k)}</b></li>`).join('')}
      ${c.ignorate.length ? `<li class="muted">Ignorate: ${esc(c.ignorate.join(', '))}</li>` : ''}</ul></details>`).join('');
  $('#lib-riepilogo').innerHTML = colonne +
    lista('Dischi nuovi da aggiungere', nD, (x) => voce(x.artista, x.titolo, x.formati.join(', ') + (x.copertina ? ' · copertina' : '')), true) +
    lista('Dischi già presenti: da completare', aD, (x) => voce(x.artista, x.titolo, campiD(x)), true) +
    lista('Dischi già presenti e completi', pD, (x) => voce(x.artista, x.titolo), false) +
    lista('Concerti nuovi da aggiungere', nC, (x) => voce(x.artista, dataIt(x.data), x.luogo || x.citta || ''), true) +
    lista('Concerti già presenti: da completare', aC, (x) => voce(x.artista, dataIt(x.data), campiC(x)), true) +
    lista('Concerti già presenti e completi', pC, (x) => voce(x.artista, dataIt(x.data)), false) +
    lista('Righe scartate', lib.scartati.map((t) => ({ t })), (x) => `<li class="muted">${esc(x.t)}</li>`, false);
  return { nD: nD.length, aD: aD.length, pD: pD.length, nC: nC.length, aC: aC.length, pC: pC.length };
}

$('#importa-libreria').addEventListener('click', () => {
  if (lib.inCorso) { $('#dlg-libreria').showModal(); return; }
  $('#lib-file').value = '';
  $('#lib-file').click();
});
$('#lib-altro').addEventListener('click', () => { if (!lib.inCorso) { $('#lib-file').value = ''; $('#lib-file').click(); } });
$('#lib-file').addEventListener('change', async () => {
  const file = $('#lib-file').files[0];
  if (!file) return;
  $('#lib-riepilogo').innerHTML = ''; $('#lib-via').hidden = true; $('#lib-altro').hidden = false;
  $('#lib-modo').hidden = true; $('#lib-conferma').hidden = true; $('#lib-backup-c-box').hidden = true;
  $('#lib-chiudi').textContent = 'Chiudi';
  if (!$('#dlg-libreria').open) $('#dlg-libreria').showModal();
  statoLib(`Leggo ${file.name}…`);
  try {
    await leggiFileLib(file);
    document.querySelector('input[name="lib-modo"][value="completa"]').checked = true;
    const n = riepilogoLib();
    const tot = n.nD + n.aD + n.nC + n.aC;
    const parti = [];
    if (lib.dischi.length) parti.push(`${nDischi(lib.dischi.length)} (${n.nD} nuovi, ${n.aD} da completare, ${n.pD} già completi)`);
    if (lib.concerti.length) parti.push(`${lib.concerti.length} concerti (${n.nC} nuovi, ${n.aC} da completare, ${n.pC} già completi)`);
    statoLib(`${lib.origine}: ${parti.join(' e ') || 'nessun disco o concerto riconosciuto'}.` +
      (lib.scartati.length ? ` ${lib.scartati.length} righe scartate.` : '') + (tot ? '' : ' Non c’è niente da importare.'));
    $('#lib-modo').hidden = !(lib.dischi.length + lib.concerti.length);
    aggiornaLib();
  } catch (e) {
    statoLib(`Non riesco a leggere il file: ${errText(e)}`);
  }
});

async function caricaCopertinaZip(path) {
  const f = copertinaZip(path);
  if (!f) return null;
  try {
    const blob = await resizeImage(await f.async('blob'), 800);
    const p = `${user.id}/${crypto.randomUUID()}.jpg`;
    const up = await sb.storage.from('copertine').upload(p, blob, { contentType: 'image/jpeg' });
    return up.error ? null : p;
  } catch { return null; }
}
const rigaDisco = (x) => {
  const r = Object.fromEntries(CAMPI_DISCO.filter((c) => c !== 'formato').map((c) => [c, x[c] ?? null]));
  r.formato = x.formati.join(', ');
  return r;
};

$('#lib-modo').addEventListener('change', aggiornaLib);
$('#lib-via').addEventListener('click', () => {
  if (modoLib() !== 'sostituisci') return importaCompleta();
  if (!lib.confermato) {
    // seconda conferma
    const via = [lib.haDischi ? `${nDischi(dischi.length)}` : '', lib.haConcerti ? `${nConcerti(concerti.length)}` : ''].filter(Boolean).join(' e ');
    $('#lib-conferma-testo').innerHTML = `<b>Sei sicuro?</b> Verranno eliminati definitivamente ${esc(via)} presenti ora, compresi prezzi, note, tracce e copertine, e sostituiti con quelli del file. Non si può annullare.`;
    $('#lib-conferma').hidden = false; lib.confermato = true;
    $('#lib-via').textContent = 'Sì, elimina e sostituisci'; $('#lib-via').classList.add('rischio');
    return;
  }
  importaSostituisci();
});
async function importaCompleta() {
  const lavoroD = lib.dischi.filter((x) => !x.esistente || Object.keys(x.mod).length || x.copertina);
  const lavoroC = lib.concerti.filter((x) => !x.esistente || Object.keys(x.mod).length);
  const tot = lavoroD.length + lavoroC.length;
  $('#lib-via').hidden = true; $('#lib-altro').hidden = true; $('#lib-modo').hidden = true; $('#lib-backup-c-box').hidden = true;
  if ($('#lib-backup-c').checked) {
    statoLib('Scarico il Backup di quello che c’è ora…');
    if (!(await scaricaBackup())) {
      statoLib('Il Backup non è riuscito, quindi non ho importato niente. Riprova.');
      $('#lib-modo').hidden = false; $('#lib-altro').hidden = false; aggiornaLib();
      return;
    }
  }
  lib.inCorso = true; lib.stop = false;
  $('#lib-chiudi').textContent = 'Interrompi';
  let fatti = 0, aggiunti = 0, completati = 0;
  const errori = [];
  const nome = (x) => `${x.artista} – ${x.titolo ?? new Date(x.data + 'T12:00').toLocaleDateString('it-IT')}`;
  const prova = async (x, fn) => {
    try { await fn(); } catch (e) { errori.push(`${nome(x)}: ${errText(e)}`); }
    statoLib(`Importo… ${++fatti} di ${tot}`, fatti, tot);
  };
  try {
    // Dischi nuovi: a gruppi di 50 (con le copertine uno alla volta)
    const nuovi = lavoroD.filter((x) => !x.esistente);
    for (let i = 0; i < nuovi.length && !lib.stop; i += 50) {
      const blocco = nuovi.slice(i, i + 50), righe = [];
      for (const x of blocco) {
        const r = rigaDisco(x);
        if (x.copertina) r.copertina_path = await caricaCopertinaZip(x.file_copertina);
        righe.push(r);
        statoLib(`Preparo i dischi… ${nome(x)}`, fatti, tot);
      }
      const { error } = await sb.from('dischi').insert(righe);
      if (!error) { aggiunti += blocco.length; fatti += blocco.length; statoLib(`Importo… ${fatti} di ${tot}`, fatti, tot); continue; }
      // il gruppo non è passato: uno alla volta, per sapere quale disco dà problemi
      for (let j = 0; j < blocco.length; j++) {
        await prova(blocco[j], async () => { const r = await sb.from('dischi').insert(righe[j]); if (r.error) throw r.error; aggiunti++; });
      }
    }
    for (const x of lavoroD.filter((y) => y.esistente)) {
      if (lib.stop) break;
      await prova(x, async () => {
        const mod = { ...x.mod };
        if (x.copertina) { const c = await caricaCopertinaZip(x.file_copertina); if (c) mod.copertina_path = c; }
        if (!Object.keys(mod).length) return;
        const r = await sb.from('dischi').update(mod).eq('id', x.esistente.id);
        if (r.error) throw r.error;
        completati++;
      });
    }
    const nuoviC = lavoroC.filter((x) => !x.esistente);
    if (nuoviC.length && !lib.stop) {
      const righe = nuoviC.map((x) => Object.fromEntries(CAMPI_CONCERTO.map((c) => [c, x[c] ?? null])));
      const { error } = await sb.from('concerti').insert(righe);
      if (!error) { aggiunti += righe.length; fatti += righe.length; }
      else for (let j = 0; j < nuoviC.length; j++) {
        await prova(nuoviC[j], async () => { const r = await sb.from('concerti').insert(righe[j]); if (r.error) throw r.error; aggiunti++; });
      }
    }
    for (const x of lavoroC.filter((y) => y.esistente)) {
      if (lib.stop) break;
      await prova(x, async () => { const r = await sb.from('concerti').update(x.mod).eq('id', x.esistente.id); if (r.error) throw r.error; completati++; });
    }
  } finally {
    lib.inCorso = false;
    $('#lib-chiudi').textContent = 'Chiudi'; $('#lib-altro').hidden = false;
    statoLib(`${lib.stop ? 'Importazione interrotta. ' : 'Importazione finita. '}Aggiunti ${aggiunti}, completati ${completati}.` +
      (errori.length ? ` Non riusciti: ${errori.length}.` : ''), 1, 1);
    $('#lib-riepilogo').innerHTML = errori.length
      ? `<details open><summary>Non riusciti (${errori.length})</summary><ul>${errori.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>` : '';
    await loadAll();
  }
}

/** Sostituisci tutto: prima carico i dati del file; solo se è andato tutto bene elimino quelli vecchi.
 *  Se qualcosa non va (o premi Interrompi) tolgo quello che avevo caricato: i tuoi dati restano com'erano. */
async function importaSostituisci() {
  lib.inCorso = true; lib.stop = false;
  $('#lib-via').hidden = true; $('#lib-altro').hidden = true; $('#lib-modo').hidden = true; $('#lib-conferma').hidden = true;
  $('#lib-chiudi').textContent = 'Interrompi';
  const nuoviD = [], nuoviC = [], copNuove = [];
  let fine = '', errore = null;
  try {
    if ($('#lib-backup-c').checked) {
      statoLib('Scarico il Backup di quello che c’è ora…');
      if (!(await scaricaBackup())) throw new Error('il Backup di sicurezza non è riuscito, quindi non ho eliminato niente');
    }
    // dati attuali, freschi dal database
    const [vd, vc] = await Promise.all([
      lib.haDischi ? sb.from('dischi').select('id,copertina_path') : { data: [] },
      lib.haConcerti ? sb.from('concerti').select('id') : { data: [] },
    ]);
    if (vd.error || vc.error) throw vd.error || vc.error;
    const tot = lib.dischi.length + lib.concerti.length;
    let fatti = 0;
    // 1) carico i dischi del file (a gruppi di 50)
    for (let i = 0; i < lib.dischi.length; i += 50) {
      if (lib.stop) throw new Error('interrotta');
      const blocco = lib.dischi.slice(i, i + 50), righe = [];
      for (const x of blocco) {
        const r = rigaDisco(x);
        if (copertinaZip(x.file_copertina)) { r.copertina_path = await caricaCopertinaZip(x.file_copertina); if (r.copertina_path) copNuove.push(r.copertina_path); }
        righe.push(r);
        statoLib(`Carico i dati del file… ${x.artista} – ${x.titolo}`, fatti, tot);
      }
      const { data, error } = await sb.from('dischi').insert(righe).select('id');
      if (error) throw error;
      nuoviD.push(...data.map((d) => d.id));
      fatti += blocco.length; statoLib(`Carico i dati del file… ${fatti} di ${tot}`, fatti, tot);
    }
    if (lib.concerti.length) {
      if (lib.stop) throw new Error('interrotta');
      const righe = lib.concerti.map((x) => Object.fromEntries(CAMPI_CONCERTO.map((c) => [c, x[c] ?? null])));
      const { data, error } = await sb.from('concerti').insert(righe).select('id');
      if (error) throw error;
      nuoviC.push(...data.map((d) => d.id));
    }
    // 2) tutto caricato: elimino i dati vecchi (da qui non si interrompe più)
    $('#lib-chiudi').disabled = true;
    statoLib('Elimino i dati vecchi…', tot, tot);
    const aGruppi = async (ids, tabella) => {
      for (let i = 0; i < ids.length; i += 200) {
        const { error } = await sb.from(tabella).delete().in('id', ids.slice(i, i + 200));
        if (error) throw error;
      }
    };
    await aGruppi(vd.data.map((d) => d.id), 'dischi');
    await aGruppi(vc.data.map((c) => c.id), 'concerti');
    const vecchieCop = vd.data.map((d) => d.copertina_path).filter(Boolean);
    for (let i = 0; i < vecchieCop.length; i += 100) await sb.storage.from('copertine').remove(vecchieCop.slice(i, i + 100));
    fine = `Sostituzione finita: ora hai ${[lib.haDischi ? `${nDischi(nuoviD.length)}` : '', lib.haConcerti ? `${nConcerti(nuoviC.length)}` : ''].filter(Boolean).join(' e ')} presi dal file.`;
  } catch (e) {
    errore = e;
    // annullo: tolgo quello che avevo caricato
    if (nuoviD.length || nuoviC.length || copNuove.length) {
      statoLib('Annullo e rimetto tutto com’era…');
      for (let i = 0; i < nuoviD.length; i += 200) await sb.from('dischi').delete().in('id', nuoviD.slice(i, i + 200));
      for (let i = 0; i < nuoviC.length; i += 200) await sb.from('concerti').delete().in('id', nuoviC.slice(i, i + 200));
      for (let i = 0; i < copNuove.length; i += 100) await sb.storage.from('copertine').remove(copNuove.slice(i, i + 100));
    }
    fine = e.message === 'interrotta'
      ? 'Sostituzione interrotta: non ho cambiato niente, i tuoi dati sono come prima.'
      : `Sostituzione non riuscita (${errText(e)}). Non ho eliminato niente: i tuoi dati sono come prima.`;
  } finally {
    lib.inCorso = false; lib.confermato = false;
    $('#lib-chiudi').disabled = false; $('#lib-chiudi').textContent = 'Chiudi'; $('#lib-altro').hidden = false;
    $('#lib-via').classList.remove('rischio');
    statoLib(fine, 1, 1);
    if (!errore) $('#lib-riepilogo').innerHTML = '';
    await loadAll();
  }
}
$('#lib-chiudi').addEventListener('click', () => {
  if (lib.inCorso) { lib.stop = true; statoLib('Mi fermo dopo questo…'); return; }
  $('#dlg-libreria').close();
});

// ---------------- Unisci doppioni ----------------
// Trova i dischi che sono probabilmente lo stesso album (anche con l'artista scritto male o il titolo
// un po' diverso: "Unplugged" / "MTV Unplugged"). Per ogni gruppo scegli quale disco tenere e i nomi;
// al disco tenuto si aggiungono i formati degli altri e si riempiono solo i campi vuoti, poi gli altri si eliminano.
const dop = { gruppi: [], confermato: false, inCorso: false };
function somiglianzaTesto(a, b) {
  if (a === b) return 1;
  const m = a.length, n = b.length;
  if (!m || !n) return 0;
  let prec = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prec[j] + 1, cur[j - 1] + 1, prec[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prec = cur;
  }
  return 1 - prec[n] / Math.max(m, n);
}
const artistaNorm = (s) => normTxt(String(s || '').replace(/\s+\(\d+\)$/, '')).replace(/^the /, '').replace(/ and /g, ' ');
const titoloNorm = (s) => normTxt(titoloPulito(s) || s).replace(/^the /, '');
const NUMERALI = /^(i|ii|iii|iv|v|vi|vii|viii|ix|x|\d+|vol|volume|part|parte)$/;
function stessoAlbum(a, b) {
  const aa = artistaNorm(a.artista), ab = artistaNorm(b.artista);
  if (!(aa === ab || somiglianzaTesto(aa, ab) >= 0.75 || (aa.length > 3 && ab.length > 3 && (aa.includes(ab) || ab.includes(aa))))) return false;
  const ta = titoloNorm(a.titolo), tb = titoloNorm(b.titolo);
  if (!ta || !tb) return false;
  if (ta === tb || (Math.min(ta.length, tb.length) > 5 && somiglianzaTesto(ta, tb) >= 0.85)) {
    // "Use Your Illusion I" e "II" non sono lo stesso album
    const na = ta.split(' ').filter((w) => NUMERALI.test(w)).join(), nb = tb.split(' ').filter((w) => NUMERALI.test(w)).join();
    return na === nb;
  }
  // un titolo contenuto nell'altro a parole intere ("Alchemy" / "Alchemy Dire Straits Live"),
  // ma non se la differenza è solo un numero ("Led Zeppelin" / "Led Zeppelin II")
  const [corto, lungo] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  if (corto.length < 4 || corto === aa || corto === ab || !` ${lungo} `.includes(` ${corto} `)) return false; // album omonimo: no
  const extra = ` ${lungo} `.replace(` ${corto} `, ' ').trim().split(' ').filter(Boolean);
  return extra.length > 0 && !extra.some((w) => NUMERALI.test(w));
}
const CAMPI_UNIONE = ['anno', 'genere', 'stampa', 'etichetta', 'numero_catalogo', 'stato_acquisto', 'condizioni', 'data_acquisto',
  'prezzo', 'prezzo_amazon', 'prezzo_discogs', 'note', 'posizione', 'annotazioni', 'tracce', 'copertina_path'];
const campiPieni = (d) => CAMPI_UNIONE.filter((c) => !vuoto(d[c])).length;
function trovaDoppioni() {
  const padre = dischi.map((_, i) => i);
  const radice = (i) => (padre[i] === i ? i : (padre[i] = radice(padre[i])));
  for (let i = 0; i < dischi.length; i++) for (let j = i + 1; j < dischi.length; j++) {
    if (stessoAlbum(dischi[i], dischi[j])) padre[radice(j)] = radice(i);
  }
  const mappa = new Map();
  dischi.forEach((d, i) => { const r = radice(i); if (!mappa.has(r)) mappa.set(r, []); mappa.get(r).push(d); });
  return [...mappa.values()].filter((g) => g.length > 1).map((g) => {
    // di partenza tengo il disco più completo (a parità, quello inserito per primo)
    const ord = [...g].sort((a, b) => campiPieni(b) - campiPieni(a) || String(a.created_at).localeCompare(String(b.created_at)));
    return { dischi: ord, tieni: ord[0].id, artista: ord[0].artista, titolo: ord[0].titolo, si: true };
  });
}
/** Cosa diventa il disco tenuto: { mod, aggiunte:[…] } */
function unione(g) {
  const k = g.dischi.find((d) => d.id === g.tieni), altri = g.dischi.filter((d) => d.id !== g.tieni);
  const mod = {}, aggiunte = [];
  if (g.artista !== k.artista) { mod.artista = g.artista; aggiunte.push(`artista “${g.artista}”`); }
  if (g.titolo !== k.titolo) { mod.titolo = g.titolo; aggiunte.push(`album “${g.titolo}”`); }
  const formati = ordinaFormati([...new Set([k, ...altri].flatMap((d) => formatiDi(d.formato)))]);
  const nuoviF = formati.filter((f) => !formatiDi(k.formato).includes(f));
  if (nuoviF.length) { mod.formato = formati.join(', '); aggiunte.push(`+ ${nuoviF.join(', ')}`); }
  for (const c of CAMPI_UNIONE) {
    if (!vuoto(k[c])) continue;
    const da = altri.find((d) => !vuoto(d[c]));
    if (da) { mod[c] = da[c]; aggiunte.push(`+ ${c === 'copertina_path' ? 'copertina' : (NOMI_CAMPI[c] || c).toLowerCase()}`); }
  }
  return { k, altri, mod, aggiunte };
}
function mostraDoppioni() {
  const opz = (valori, scelto) => [...new Set(valori)].map((v) => `<option${v === scelto ? ' selected' : ''}>${esc(v)}</option>`).join('');
  $('#dop-elenco').innerHTML = dop.gruppi.map((g, i) => {
    const u = unione(g);
    const art = new Set(g.dischi.map((d) => d.artista)), tit = new Set(g.dischi.map((d) => d.titolo));
    return `<fieldset class="dop-gruppo${g.si ? '' : ' spento'}">
      <label class="imp-opz dop-si"><input type="checkbox" data-g="${i}" data-a="si" ${g.si ? 'checked' : ''}> <b>Unisci questi ${g.dischi.length} dischi</b></label>
      ${g.dischi.map((d) => {
        const url = d.copertina_path && coverUrls.get(d.copertina_path);
        return `<label class="imp-opz dop-disco"><input type="radio" name="dop-t-${i}" data-g="${i}" data-a="tieni" value="${esc(d.id)}" ${d.id === g.tieni ? 'checked' : ''}>
          ${url ? `<img src="${esc(url)}" alt="">` : '<span class="dop-nocop"></span>'}
          <span><b>${esc(d.artista)}</b> – ${esc(d.titolo)}<br><span class="muted">${esc([d.formato, d.anno, d.stampa, d.prezzo != null ? `${fmtEuro(d.prezzo)}` : ''].filter(Boolean).join(' · '))} · ${campiPieni(d)} campi compilati${d.id === g.tieni ? ' · <b>da tenere</b>' : ''}</span></span></label>`;
      }).join('')}
      ${art.size > 1 ? `<label class="dop-nome">Artista <select data-g="${i}" data-a="artista">${opz([...art], g.artista)}</select></label>` : ''}
      ${tit.size > 1 ? `<label class="dop-nome">Album <select data-g="${i}" data-a="titolo">${opz([...tit], g.titolo)}</select></label>` : ''}
      <p class="muted dop-esito">${u.aggiunte.length ? `Al disco tenuto: ${esc(u.aggiunte.join(' · '))}.` : 'Il disco tenuto ha già tutto.'} ${u.altri.length === 1 ? 'L’altro viene eliminato.' : `Gli altri ${u.altri.length} vengono eliminati.`}</p>
    </fieldset>`;
  }).join('');
  const n = dop.gruppi.filter((g) => g.si).length;
  $('#dop-via').hidden = !n; $('#dop-via').textContent = `Unisci (${n})`; $('#dop-via').classList.remove('rischio');
  $('#dop-backup-box').hidden = !dop.gruppi.length;
  $('#dop-conferma').hidden = true; dop.confermato = false;
}
const fmtEuro = (v) => `${Number(v).toFixed(2).replace('.', ',')} €`;

$('#unisci-doppioni').addEventListener('click', () => {
  if (dop.inCorso) { $('#dlg-doppioni').showModal(); return; }
  dop.gruppi = trovaDoppioni();
  $('#dop-chiudi').textContent = 'Chiudi';
  $('#dop-stato').textContent = dop.gruppi.length
    ? `Ho trovato ${dop.gruppi.length} ${dop.gruppi.length === 1 ? 'probabile doppione' : 'probabili doppioni'}. Controlla ogni gruppo: togli la spunta se non sono lo stesso album, e scegli quale disco tenere.`
    : 'Non ho trovato doppioni: ogni album compare una volta sola.';
  mostraDoppioni();
  $('#dlg-doppioni').showModal();
});
$('#dop-elenco').addEventListener('change', (e) => {
  const t = e.target, g = dop.gruppi[+t.dataset.g];
  if (!g) return;
  if (t.dataset.a === 'si') g.si = t.checked;
  if (t.dataset.a === 'tieni') g.tieni = t.value;
  if (t.dataset.a === 'artista') g.artista = t.value;
  if (t.dataset.a === 'titolo') g.titolo = t.value;
  mostraDoppioni();
});
$('#dop-via').addEventListener('click', async () => {
  const scelti = dop.gruppi.filter((g) => g.si);
  if (!dop.confermato) {
    const via = scelti.reduce((n, g) => n + g.dischi.length - 1, 0);
    $('#dop-conferma-testo').innerHTML = `<b>Sei sicuro?</b> Unisco ${scelti.length} ${scelti.length === 1 ? 'gruppo' : 'gruppi'} ed elimino ${esc(nDischi(via))} ${via === 1 ? 'doppione' : 'doppioni'}: i loro dati che mancano al disco tenuto vengono copiati prima. Non si può annullare.`;
    $('#dop-conferma').hidden = false; dop.confermato = true;
    $('#dop-via').textContent = 'Sì, unisci'; $('#dop-via').classList.add('rischio');
    return;
  }
  $('#dop-via').hidden = true; $('#dop-conferma').hidden = true; $('#dop-backup-box').hidden = true;
  if ($('#dop-backup').checked) {
    $('#dop-stato').textContent = 'Scarico il Backup di quello che c’è ora…';
    if (!(await scaricaBackup())) { $('#dop-stato').textContent = 'Il Backup non è riuscito, quindi non ho unito niente. Riprova.'; mostraDoppioni(); return; }
  }
  dop.inCorso = true; $('#dop-chiudi').disabled = true;
  let fatti = 0;
  const errori = [];
  for (const g of scelti) {
    $('#dop-stato').textContent = `Unisco… ${fatti + 1} di ${scelti.length}`;
    try {
      const { k, altri, mod } = unione(g);
      if (Object.keys(mod).length) {
        const r = await sb.from('dischi').update(mod).eq('id', k.id);
        if (r.error) throw r.error;
      }
      const r = await sb.from('dischi').delete().in('id', altri.map((d) => d.id));
      if (r.error) throw r.error;
      // copertine dei doppioni non più usate
      const tenuta = mod.copertina_path ?? k.copertina_path;
      const via = altri.map((d) => d.copertina_path).filter((p) => p && p !== tenuta);
      if (via.length) await sb.storage.from('copertine').remove(via);
      fatti++;
    } catch (e) {
      errori.push(`${g.artista} – ${g.titolo}: ${errText(e)}`);
    }
  }
  dop.inCorso = false; $('#dop-chiudi').disabled = false;
  $('#dop-stato').textContent = `Fatto: ${fatti} ${fatti === 1 ? 'gruppo unito' : 'gruppi uniti'}.` + (errori.length ? ` Non riusciti: ${errori.length}.` : '');
  $('#dop-elenco').innerHTML = errori.length ? `<ul>${errori.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
  await loadAll();
});
$('#dop-chiudi').addEventListener('click', () => { if (!dop.inCorso) $('#dlg-doppioni').close(); });

// ---------------- Scansiona: codice a barre o testo → Discogs → modulo "Aggiungi disco" ----------------
// 1) codice a barre letto dalla fotocamera (dal vivo o da una foto)
// 2) senza codice (dischi vecchi): "Leggi il testo" legge le scritte di etichetta, retro o copertina
//    e cerca il numero di catalogo (es. "SHVL 804") o artista e titolo
// 3) si sceglie l'edizione tra quelle trovate su Discogs e il modulo si riempie da solo
const scan = { stream: null, timer: null, lettore: null, ultimo: '', ocr: null, risultati: [], fotoIA: false };
async function lettoreCodici() {
  if (!scan.lettore) {
    let BD = 'BarcodeDetector' in window ? window.BarcodeDetector : null;
    const formats = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];
    if (BD) { const ok = await BD.getSupportedFormats().catch(() => []); if (!formats.some((f) => ok.includes(f))) BD = null; }
    if (!BD) {
      const m = await import('./vendor/barcode.js');
      m.prepareZXingModule({ overrides: { locateFile: (p, prefix) => (p.endsWith('.wasm') ? new URL('./vendor/zxing_reader.wasm', location.href).href : prefix + p) } });
      BD = m.BarcodeDetector;
    }
    scan.lettore = new BD({ formats });
  }
  return scan.lettore;
}
const statoScan = (t) => { $('#scan-stato').textContent = t; };
function fermaCamera() {
  clearInterval(scan.timer); scan.timer = null;
  scan.stream?.getTracks().forEach((t) => t.stop()); scan.stream = null;
  $('#scan-video').srcObject = null;
}
async function avviaCamera() {
  $('#scan-video-box').hidden = false;
  try {
    scan.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
  } catch {
    $('#scan-video-box').hidden = true;
    statoScan('Non posso usare la fotocamera (permesso negato o non disponibile). Usa “Usa una foto” oppure scrivi il codice qui sotto.');
    return;
  }
  const v = $('#scan-video');
  v.srcObject = scan.stream;
  await v.play().catch(() => {});
  statoScan('Inquadra il codice a barre sul retro del disco. Se non c’è, inquadra la copertina e premi “Riconosci copertina (IA)”, oppure inquadra l’etichetta o il retro e premi “Leggi il testo”.');
  const lettore = await lettoreCodici().catch(() => null);
  if (!lettore) { statoScan('La lettura del codice a barre non è disponibile: usa “Leggi il testo” o scrivi il codice.'); return; }
  let occupato = false;
  scan.timer = setInterval(async () => {
    if (occupato || !scan.stream || v.readyState < 2) return;
    occupato = true;
    try {
      const [c] = await lettore.detect(v);
      if (c?.rawValue && c.rawValue !== scan.ultimo) codiceTrovato(c.rawValue);
    } catch { /* fotogramma non leggibile */ }
    occupato = false;
  }, 350);
}
function codiceTrovato(codice) {
  scan.ultimo = codice;
  navigator.vibrate?.(60);
  $('#scan-q').value = codice;
  statoScan(`Codice a barre letto: ${codice}`);
  cercaScan(codice);
}
/** Testo letto → righe da proporre e la ricerca più probabile (prima il numero di catalogo) */
function analizzaTesto(testo) {
  const righe = [...new Set(testo.split(/\n+/).map((r) => r.replace(/[|_~«»"“”]+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((r) => r.length >= 3 && /[a-z0-9]{2}/i.test(r) && (r.match(/[a-z0-9]/gi) || []).length / r.replace(/[ .]/g, '').length > 0.6))].slice(0, 16);
  // codice a barre stampato in cifre (es. "7 243 8 45599 2 0")
  const codici = [];
  for (const m of testo.match(/(?<![\d])(?:\d[ -]?){11,15}\d(?![\d])/g) || []) {
    const d = m.replace(/\D/g, '');
    for (const c of [d, d.slice(-13), d.slice(-12), d.slice(0, 13), d.slice(0, 12)]) if ((c.length === 12 || c.length === 13) && !codici.includes(c)) codici.push(c);
  }
  const NO = /^(STEREO|MONO|SIDE|LATO|DISC|DISCO|CD|VOL|PART|PARTE|TRACK|TOTAL|LP|TIME|TEL|FAX)\b/;
  const catno = [...(testo.match(/\b\d?[A-Z]{1,6}[ .-]?\d{2,7}(?:[ .-]\d{1,5})?\b/g) || []), ...(testo.match(/\b[A-Z]{3,6}[ .-]?\d{1,2}\b/g) || [])]
    .filter((x) => /[A-Z]/.test(x) && !/^(19|20)\d\d$/.test(x.replace(/\D/g, '')) && !NO.test(x));
  // per la ricerca: niente elenco brani, durate e scritte legali
  const utile = (r) => !/^\s*(\d{1,2}|[A-D]\d)[.)\s]/.test(r) && !/\b\d{1,2}[:.]\d\d\b/.test(r) &&
    !/(\(P\)|\(C\)|©|℗|made in|ltd|all rights|records|printed|manufactured|distributed|www\.|\.com)/i.test(r);
  return { righe, utili: righe.filter(utile), catno: [...new Set(catno)].slice(0, 4), codici: codici.slice(0, 4) };
}
/** Prepara l'immagine per la lettura: dimensione giusta, bianco e nero, contrasto pieno (e, se serve, colori invertiti) */
function preparaPerTesto(sorgente, invertita) {
  const w0 = sorgente.width || sorgente.videoWidth, h0 = sorgente.height || sorgente.videoHeight;
  const k = Math.min(1, 1800 / Math.max(w0, h0));
  const c = document.createElement('canvas');
  c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(sorgente, 0, 0, c.width, c.height);
  const img = g.getImageData(0, 0, c.width, c.height), p = img.data;
  // grigio + livelli automatici (scarto l'1% più scuro e più chiaro)
  const isto = new Uint32Array(256), grigio = new Uint8Array(p.length / 4);
  for (let i = 0, n = 0; i < p.length; i += 4, n++) { const v = (p[i] * 299 + p[i + 1] * 587 + p[i + 2] * 114) / 1000 | 0; grigio[n] = v; isto[v]++; }
  const tot = grigio.length; let basso = 0, alto = 255, acc = 0;
  for (let v = 0; v < 256; v++) { acc += isto[v]; if (acc > tot * 0.01) { basso = v; break; } }
  acc = 0;
  for (let v = 255; v >= 0; v--) { acc += isto[v]; if (acc > tot * 0.01) { alto = v; break; } }
  const scala = 255 / Math.max(1, alto - basso);
  for (let i = 0, n = 0; i < p.length; i += 4, n++) {
    let v = Math.max(0, Math.min(255, (grigio[n] - basso) * scala));
    if (invertita) v = 255 - v;
    p[i] = p[i + 1] = p[i + 2] = v;
  }
  g.putImageData(img, 0, 0);
  return c;
}
/** Righe lette con buona sicurezza (dalla struttura blocchi → paragrafi → righe di Tesseract) */
function righeSicure(data) {
  const out = [];
  for (const b of data.blocks ?? []) for (const par of b.paragraphs ?? []) for (const l of par.lines ?? []) {
    const parole = (l.words ?? []).filter((w) => w.confidence >= 55 && /[a-z0-9]/i.test(w.text));
    if (parole.length) out.push({ testo: parole.map((w) => w.text).join(' '), conf: parole.reduce((a, w) => a + w.confidence, 0) / parole.length, h: (l.bbox?.y1 ?? 0) - (l.bbox?.y0 ?? 0) });
  }
  if (!out.length && data.text) out.push(...data.text.split('\n').map((t) => ({ testo: t, conf: data.confidence ?? 0 })));
  return out;
}
async function leggiTestoImmagine(sorgente) {
  statoScan('Leggo il testo… (la prima volta ci vuole qualche secondo in più)');
  $('#scan-testo').disabled = true;
  try {
    if (!scan.ocr) {
      const { default: Tesseract } = await import('./vendor/tesseract.js');
      scan.ocr = await Tesseract.createWorker('eng');
      // "testo sparso": scritte sparse su un'immagine (copertine), non righe di un documento
      await scan.ocr.setParameters({ tessedit_pageseg_mode: '11' });
    }
    // due letture: normale e a colori invertiti (scritte chiare su fondo scuro)
    const letture = [];
    for (const inv of [false, true]) {
      const { data } = await scan.ocr.recognize(preparaPerTesto(sorgente, inv), {}, { text: true, blocks: true });
      letture.push(...righeSicure(data));
    }
    letture.sort((a, b) => (b.h ?? 0) - (a.h ?? 0) || b.conf - a.conf); // le scritte più grandi (artista, titolo) prima
    const { righe, utili, catno, codici } = analizzaTesto(letture.map((l) => l.testo).join('\n'));
    // codice a barre stampato in cifre: provo le letture possibili e tengo quella che Discogs conosce
    for (const c of codici) {
      const j = await chiamaDiscogsScan({ azione: 'cerca', barcode: c }).catch(() => null);
      if (j?.risultati?.length) { $('#scan-righe').innerHTML = ''; codiceTrovato(c); return; }
    }
    if (!righe.length && !catno.length) { statoScan('Non riesco a leggere scritte: avvicina il disco, con più luce e senza riflessi, e riprova. Oppure scrivi artista e titolo qui sotto.'); return; }
    $('#scan-righe').innerHTML = `<span class="muted">Tocca una scritta per cercarla:</span>` +
      [...catno.map((c) => `<button type="button" class="scan-riga catno" data-q="${esc(c)}" data-tipo="catno">N. catalogo ${esc(c)}</button>`),
        ...[...utili, ...righe.filter((r) => !utili.includes(r))].map((r) => `<button type="button" class="scan-riga" data-q="${esc(r)}">${esc(r)}</button>`)].join('');
    const q = catno[0] || (utili.length ? utili : righe).slice(0, 2).join(' ');
    $('#scan-q').value = q;
    statoScan(catno.length ? `Ho letto il numero di catalogo ${catno[0]}: lo cerco su Discogs.` : 'Ho letto queste scritte: le cerco su Discogs (puoi toccarne un’altra o correggerle).');
    cercaScan(q, catno.length ? 'catno' : 'testo');
  } catch (e) {
    statoScan(`Lettura del testo non riuscita: ${errText(e)}`);
  } finally {
    $('#scan-testo').disabled = false;
  }
}
/** Riconosci copertina (IA): la foto va alla funzione "riconosci-copertina" (Claude), poi cerco su Discogs */
function jpegBase64(sorgente, lato = 1024) {
  const w = sorgente.videoWidth || sorgente.width, h = sorgente.videoHeight || sorgente.height;
  const k = Math.min(1, lato / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d').drawImage(sorgente, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.85).split(',')[1];
}
async function riconosciCopertinaIA(sorgente) {
  statoScan('Riconosco la copertina con l’IA…');
  $('#scan-ia').disabled = true;
  try {
    const { data, error } = await sb.functions.invoke('riconosci-copertina', { body: { immagine: jpegBase64(sorgente) } });
    if (error) throw new Error('Il riconoscimento non risponde: riprova tra poco.');
    if (data?.errore) throw new Error(data.messaggio || data.errore);
    if (!data.titolo && !data.artista) {
      statoScan('L’IA non ha riconosciuto questo disco: prova con più luce e la copertina intera nell’inquadratura, oppure scrivi artista e titolo qui sotto.');
      return;
    }
    const q = [data.artista, data.titolo].filter(Boolean).join(' ');
    $('#scan-q').value = q;
    statoScan(`L’IA dice: ${[data.artista, data.titolo].filter(Boolean).join(' – ')}${data.anno ? ` (${data.anno})` : ''}${data.sicurezza === 'bassa' ? ' – non ne è sicura' : ''}. Cerco le edizioni su Discogs.`);
    cercaScan(q, 'testo');
  } catch (e) {
    statoScan(`Riconoscimento non riuscito: ${errText(e)}`);
  } finally {
    $('#scan-ia').disabled = false;
  }
}
function fotogramma() {
  const v = $('#scan-video'), c = document.createElement('canvas');
  c.width = v.videoWidth; c.height = v.videoHeight;
  c.getContext('2d').drawImage(v, 0, 0);
  return c;
}
async function chiamaDiscogsScan(body) {
  const { data, error } = await sb.functions.invoke('discogs-collezione', { body });
  if (error) throw new Error('Discogs non risponde: riprova tra poco.');
  if (data?.errore) throw new Error(data.messaggio || data.errore);
  return data;
}
/** tipo: 'barcode' | 'catno' | 'testo' (se manca lo capisco dal testo) */
async function cercaScan(q, tipo) {
  q = String(q || '').trim();
  if (!q) return;
  const cifre = q.replace(/[\s-]/g, '');
  tipo ??= /^\d{8,14}$/.test(cifre) ? 'barcode' : (/\d/.test(q) && /[a-z]/i.test(q) && q.length <= 20 && q.split(' ').length <= 3) ? 'catno' : 'testo';
  $('#scan-risultati').innerHTML = '<p class="muted">Cerco su Discogs…</p>';
  modoElencoScan(true);
  try {
    let j = await chiamaDiscogsScan({ azione: 'cerca', ...(tipo === 'barcode' ? { barcode: cifre } : tipo === 'catno' ? { catno: q } : { testo: q }) });
    if (!j.risultati.length && tipo !== 'testo') j = await chiamaDiscogsScan({ azione: 'cerca', testo: q }); // riprovo come testo libero
    scan.risultati = j.risultati;
    $('#scan-risultati').innerHTML = j.risultati.length
      ? `<p class="muted">${j.totale > j.risultati.length ? `Le prime ${j.risultati.length} di ${j.totale} edizioni` : `${j.risultati.length} ${j.risultati.length === 1 ? 'edizione trovata' : 'edizioni trovate'}`}: scegli la tua.</p>` +
        j.risultati.map((x, i) => `<button type="button" class="scan-ris" data-i="${i}">
          ${x.copertina ? `<img src="${esc(x.copertina)}" alt="" loading="lazy">` : '<span class="dop-nocop"></span>'}
          <span><b>${esc(x.artista)}</b> – ${esc(x.titolo)}<br><span class="muted">${esc([x.paese, x.anno, x.formato].filter(Boolean).join(' · '))}<br>${esc([x.etichetta, x.catno].filter(Boolean).join(' · '))}</span></span></button>`).join('')
      : `<p class="muted">Nessuna edizione trovata su Discogs per “${esc(q)}”. Prova un’altra scritta o scrivi artista e titolo.</p>`;
  } catch (e) {
    $('#scan-risultati').innerHTML = `<p class="muted">${esc(e.message)}</p>`;
  }
}
/** Riempie il modulo con l'edizione scelta (se modifichi un disco, solo i campi vuoti) */
async function usaEdizioneScan(x) {
  $('#scan-risultati').innerHTML = '<p class="muted">Prendo i dati dell’edizione da Discogs…</p>';
  try {
    const r = await chiamaDiscogsScan({ azione: 'release', release: x.release });
    const solo = !!editingDisco;
    const metti = (campo, valore) => {
      if (valore == null || valore === '') return;
      if (solo && fd[campo].value.trim()) return;
      fd[campo].value = valore;
    };
    metti('artista', r.artista); metti('titolo', r.titolo); metti('anno', r.anno);
    metti('etichetta', r.etichetta); metti('numero_catalogo', r.catno); metti('genere', r.genere); metti('stampa', r.stampa);
    if (r.formati?.length) fd.formato.value = solo ? ordinaFormati([...new Set([...formatiDi(fd.formato.value), ...r.formati])]).join(', ') : r.formati.join(', ');
    if (r.tracce?.length) metti('tracce', tracceTesto(r.tracce));
    const haCopertina = newCoverBlob || (editingDisco?.copertina_path && !removeCover);
    if (r.copertina && !haCopertina) {
      const { data } = await sb.functions.invoke('discogs-collezione', { body: { azione: 'copertina', url: r.copertina } });
      if (data instanceof Blob) {
        newCoverBlob = await resizeImage(data, 800);
        removeCover = false;
        setCoverPreview(`<img src="${URL.createObjectURL(newCoverBlob)}" alt="">`);
        $('#cover-remove').hidden = false;
      }
    }
    chiudiScan();
    toast('Dati presi da Discogs: controlla (condizioni, prezzo…) e premi Salva.');
  } catch (e) {
    $('#scan-risultati').innerHTML = `<p class="muted">${esc(e.message)}</p>`;
  }
}
function chiudiScan() { fermaCamera(); $('#dlg-scan').close(); }
/** In elenco: fotocamera chiusa, la lista delle edizioni occupa tutta la finestra */
function modoElencoScan(si) {
  if (si) fermaCamera();
  $('#scan-video-box').hidden = si;
  $('#scan-testo').hidden = si; $('#scan-ia').hidden = si; $('#scan-foto').closest('label').hidden = si;
  $('#scan-ancora').hidden = !si;
  $('#scan-righe').hidden = si && !$('#scan-righe').children.length;
}

$('#scan-apri').addEventListener('click', () => {
  scan.ultimo = ''; scan.risultati = [];
  $('#scan-q').value = ''; $('#scan-righe').innerHTML = ''; $('#scan-risultati').innerHTML = '';
  modoElencoScan(false);
  statoScan('Accendo la fotocamera…');
  $('#dlg-scan').showModal();
  avviaCamera();
});
$('#scan-ancora').addEventListener('click', () => {
  scan.ultimo = ''; scan.risultati = [];
  $('#scan-righe').innerHTML = ''; $('#scan-risultati').innerHTML = '';
  modoElencoScan(false);
  statoScan('Accendo la fotocamera…');
  avviaCamera();
});
$('#scan-chiudi').addEventListener('click', chiudiScan);
$('#dlg-scan').addEventListener('close', fermaCamera);
$('#scan-testo').addEventListener('click', () => {
  if (!scan.stream) { $('#scan-foto').click(); return; } // senza fotocamera: da una foto
  leggiTestoImmagine(fotogramma());
});
$('#scan-ia').addEventListener('click', () => {
  if (!scan.stream) { $('#scan-foto').click(); scan.fotoIA = true; return; } // senza fotocamera: da una foto
  riconosciCopertinaIA(fotogramma());
});
$('#scan-foto').closest('label').addEventListener('click', () => { scan.fotoIA = false; });
$('#scan-foto').addEventListener('change', async () => {
  const f = $('#scan-foto').files[0];
  if (!f) return;
  $('#scan-foto').value = '';
  if (scan.fotoIA) {
    scan.fotoIA = false;
    try { await riconosciCopertinaIA(await createImageBitmap(f)); } catch (e) { statoScan(`Non riesco a leggere la foto: ${errText(e)}`); }
    return;
  }
  statoScan('Cerco il codice a barre nella foto…');
  try {
    const img = await createImageBitmap(f);
    const lettore = await lettoreCodici().catch(() => null);
    const [c] = lettore ? await lettore.detect(img).catch(() => []) : [];
    if (c?.rawValue) { codiceTrovato(c.rawValue); return; }
    const cv = document.createElement('canvas');
    cv.width = img.width; cv.height = img.height; cv.getContext('2d').drawImage(img, 0, 0);
    await leggiTestoImmagine(cv); // nessun codice a barre: leggo le scritte
  } catch (e) {
    statoScan(`Non riesco a leggere la foto: ${errText(e)}`);
  }
});
$('#scan-righe').addEventListener('click', (e) => {
  const b = e.target.closest('.scan-riga');
  if (!b) return;
  $('#scan-q').value = b.dataset.q;
  cercaScan(b.dataset.q, b.dataset.tipo);
});
$('#scan-cerca').addEventListener('submit', (e) => { e.preventDefault(); cercaScan($('#scan-q').value); });
$('#scan-risultati').addEventListener('click', (e) => {
  const b = e.target.closest('.scan-ris');
  if (b) usaEdizioneScan(scan.risultati[+b.dataset.i]);
});

// ---------------- Ricalcola i prezzi Discogs (Near Mint) di tutti i dischi ----------------
const pz = { inCorso: false, stop: false };
const euroPz = (n) => (n == null || n === '' ? '' : Number(n).toLocaleString('it-IT', { style: 'currency', currency: 'EUR' }));
function apriPrezzi() {
  const n = dischi.length;
  $('#pz-stato').textContent = n
    ? `Ricalcolo il prezzo stimato Discogs di ${nDischi(n)}: sempre il prezzo Near Mint (disco in ottime condizioni), arrotondato all’euro. `
      + `Cerco ogni disco su Discogs con N. catalogo, artista, titolo e formato. Ci vuole ${((m) => (m === 1 ? 'circa un minuto' : `circa ${m} minuti`))(Math.max(1, Math.round(n * 2.4 / 60)))}: puoi interrompere quando vuoi.`
    : 'Non hai ancora dischi.';
  $('#pz-riepilogo').innerHTML = '';
  $('#pz-barra').hidden = true;
  $('#pz-backup-box').hidden = !n;
  $('#pz-via').hidden = !n; $('#pz-via').textContent = 'Ricalcola'; $('#pz-via').disabled = false;
  $('#dlg-prezzi').showModal();
}
async function ricalcolaPrezzi() {
  pz.inCorso = true; pz.stop = false;
  const via = $('#pz-via');
  via.textContent = 'Interrompi';
  $('#pz-backup-box').hidden = true;
  const barra = $('#pz-barra');
  try {
    if ($('#pz-backup').checked) {
      $('#pz-stato').textContent = 'Scarico il Backup…';
      if (!(await scaricaBackup())) throw new Error('il Backup non è riuscito, quindi non ho cambiato niente');
    }
    const elenco = [...dischi];
    barra.max = elenco.length; barra.value = 0; barra.hidden = false;
    const cambiati = [], nonTrovati = [];
    let uguali = 0;
    for (const d of elenco) {
      if (pz.stop) break;
      $('#pz-stato').textContent = `${barra.value + 1} di ${elenco.length}: ${d.artista} – ${d.titolo}`;
      await turnoDiscogs(2400); // fino a 3 richieste a Discogs per disco
      const { data, error } = await sb.functions.invoke('discogs-prezzo', {
        body: { artista: d.artista, titolo: d.titolo, catno: d.numero_catalogo || '', formato: d.formato || '', condizione: 'Near Mint' },
      });
      if (error) { nonTrovati.push(d); barra.value++; continue; }
      if (['manca_chiave', 'chiave_non_valida', 'impostazioni_venditore'].includes(data?.errore)) throw new Error(data.messaggio);
      const nuovo = data?.prezzi?.['Near Mint'] ?? data?.prezzo;
      if (nuovo == null) { nonTrovati.push(d); barra.value++; continue; }
      if (Number(d.prezzo_discogs) === Number(nuovo)) uguali++;
      else {
        const { error: e2 } = await sb.from('dischi').update({ prezzo_discogs: nuovo }).eq('id', d.id);
        if (e2) throw new Error(errText(e2));
        cambiati.push({ d, prima: d.prezzo_discogs, dopo: nuovo });
        d.prezzo_discogs = nuovo;
      }
      barra.value++;
    }
    renderDischi();
    $('#pz-stato').textContent = `${pz.stop ? 'Interrotto' : 'Fatto'}: ${cambiati.length} prezzi aggiornati, ${uguali} già giusti, ${nonTrovati.length} non trovati su Discogs.`;
    $('#pz-riepilogo').innerHTML =
      (cambiati.length ? `<details open><summary>Aggiornati (${cambiati.length})</summary><ul>${cambiati.map((c) => `<li>${esc(c.d.artista)} – ${esc(c.d.titolo)}: ${esc(euroPz(c.prima) || '—')} → <b>${esc(euroPz(c.dopo))}</b></li>`).join('')}</ul></details>` : '')
      + (nonTrovati.length ? `<details><summary>Non trovati (${nonTrovati.length}): il prezzo è rimasto com’era</summary><ul>${nonTrovati.map((d) => `<li>${esc(d.artista)} – ${esc(d.titolo)}</li>`).join('')}</ul></details>` : '');
  } catch (e) {
    renderDischi();
    $('#pz-stato').textContent = `Ricalcolo interrotto: ${e.message}`;
  } finally {
    pz.inCorso = false;
    via.hidden = true;
  }
}
$('#ricalcola-discogs').addEventListener('click', apriPrezzi);
$('#pz-via').addEventListener('click', () => {
  if (pz.inCorso) { pz.stop = true; $('#pz-via').disabled = true; $('#pz-via').textContent = 'Interrompo…'; return; }
  ricalcolaPrezzi();
});
$('#pz-chiudi').addEventListener('click', () => { pz.stop = true; $('#dlg-prezzi').close(); });

// ---------------- Finestre spostabili: Nuovo / Modifica disco e scheda del disco ----------------
// Su schermi grandi con mouse o trackpad; doppio clic sul titolo la rimette al centro.
function finestraMobile(dlg, barra) {
  const puoi = () => matchMedia('(min-width: 700px) and (pointer: fine)').matches;
  const alCentro = () => { for (const k of ['margin', 'left', 'top', 'right', 'bottom', 'maxHeight']) dlg.style[k] = ''; };
  let inizio = null;
  barra.addEventListener('pointerdown', (e) => {
    if (!puoi() || e.button !== 0) return;
    const r = dlg.getBoundingClientRect();
    Object.assign(dlg.style, { margin: '0', left: `${r.left}px`, top: `${r.top}px`, right: 'auto', bottom: 'auto' });
    inizio = { x: e.clientX, y: e.clientY, left: r.left, top: r.top, w: r.width, h: r.height };
    barra.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  barra.addEventListener('pointermove', (e) => {
    if (!inizio) return;
    // resta sempre almeno un pezzo di titolo dentro lo schermo, per poterla riprendere
    const left = Math.min(Math.max(inizio.left + e.clientX - inizio.x, 80 - inizio.w), innerWidth - 80);
    const top = Math.min(Math.max(inizio.top + e.clientY - inizio.y, 0), innerHeight - 48);
    dlg.style.left = `${left}px`; dlg.style.top = `${top}px`;
    dlg.style.maxHeight = `${Math.max(240, innerHeight - Math.max(top, 0) - 12)}px`; // resta tutta visibile in basso
  });
  const fine = () => { inizio = null; };
  barra.addEventListener('pointerup', fine);
  barra.addEventListener('pointercancel', fine);
  barra.addEventListener('dblclick', alCentro);
  dlg.addEventListener('close', alCentro);
}
finestraMobile($('#dlg-disco'), $('#dlg-disco-title'));
finestraMobile($('#dlg-view'), $('#view-maniglia'));
