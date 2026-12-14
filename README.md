# Libreria musicale

Collezione di dischi fisici + concerti programmati, con note.
Un unico database nel cloud (Supabase), usato da:

- **web app** (cartella `docs/`): si apre da qualsiasi browser, anche su PC Windows;
- **app Apple** (cartella `apple/`): un'unica app SwiftUI per macOS, iOS e iPadOS.

Ognuno vede solo i propri dati (Row Level Security attiva).

```
supabase/schema.sql     tabelle dischi e concerti, sicurezza, spazio per le copertine
docs/                    web app (HTML + JS, nessuna installazione)
apple/LibreriaMusicale/ codice Swift dell'app per Mac, iPhone e iPad
```

---

## 1. Preparare il database (una volta sola, 2 minuti)

1. Apri il tuo progetto su **supabase.com**.
2. Menu a sinistra → **SQL Editor** → **New query**.
3. Incolla tutto il contenuto di `supabase/schema.sql` e premi **Run**.
   Deve comparire “Success. No rows returned”.
4. *(Consigliato per uso personale)* **Authentication → Sign In / Providers → Email**:
   disattiva **Confirm email**, così ti registri e accedi subito senza aspettare l'email.
   Se la lasci attiva, vai in **Authentication → URL Configuration** e metti come
   **Site URL** l'indirizzo dove pubblicherai la web app.

## 2. Web app (browser, anche da PC)

**Provarla sul tuo computer** (serve un piccolo server locale; non basta aprire il file con doppio clic):

```bash
cd web
python3 -m http.server 8000
```

poi apri http://localhost:8000 e scegli **Registrati**.

**Metterla online gratis** (per aprirla da qualsiasi PC), la via più semplice:

1. Vai su **app.netlify.com/drop**.
2. Trascina la cartella `docs` nella pagina.
3. Ti dà un indirizzo tipo `https://nome-a-caso.netlify.app`: è la tua web app.
   (Puoi crearti un account Netlify gratuito per tenerla e darle un nome.)

In alternativa vanno benissimo anche Vercel, Cloudflare Pages o GitHub Pages.

## 3. App per Mac, iPhone e iPad (serve un Mac con Xcode 15 o successivo)

1. Xcode → **File → New → Project… → Multiplatform → App**.
   Nome prodotto: `LibreriaMusicale`, Interface: SwiftUI, Storage: **None**.
2. Nella cartella del progetto creato, **elimina** `ContentView.swift` e `LibreriaMusicaleApp.swift`
   generati da Xcode (Move to Trash).
3. Trascina in Xcode tutti i file `.swift` di `apple/LibreriaMusicale/`
   (spunta “Copy items if needed” e il target LibreriaMusicale).
4. **File → Add Package Dependencies…** → incolla
   `https://github.com/supabase/supabase-swift` → Dependency Rule “Up to Next Major Version” `2.0.0`
   → aggiungi il prodotto **Supabase** al target.
5. Target **LibreriaMusicale → Signing & Capabilities**:
   - scegli il tuo **Team** (Apple ID);
   - sezione **App Sandbox** (solo macOS): spunta **Outgoing Connections (Client)**.
     Senza questa spunta l'app su Mac non riesce a collegarsi a Supabase.
6. **Minimum Deployments**: iOS 17.0 e macOS 14.0.
7. Scegli la destinazione in alto (My Mac, un iPhone o un simulatore) e premi **▶︎ Run**.

Per installarla sul tuo iPhone/iPad basta un Apple ID gratuito (l'app scade dopo 7 giorni e va
reinstallata da Xcode). Con l'**Apple Developer Program** (99 $/anno) puoi usare TestFlight
e non scade.

## Cosa fa

**Dischi**: artista, titolo, anno, formato (LP, 7", 12", CD, cassetta, box set), etichetta,
numero di catalogo, genere, condizioni (Mint → Poor), posizione sullo scaffale, prezzo pagato,
data di acquisto, copertina (foto ridimensionata e salvata nel cloud), note.
Ricerca su tutti i campi, filtro per formato, ordinamento per artista, data di aggiunta o anno.

**Concerti**: artista, data, ora, luogo, città, stato del biglietto
(Da comprare / Acquistato / Non serve), prezzo, note. Mostra i prossimi in ordine di data con il
conto alla rovescia (“Tra 6 giorni”) e tiene da parte quelli passati.

## Sicurezza

- `config.js` e `Supabase.swift` contengono solo l'URL e la chiave **publishable**: sono fatti
  per stare nelle app e non permettono di leggere i dati di nessuno senza login.
- Non inserire mai in questi file la **service_role / secret key** o la password del database.
