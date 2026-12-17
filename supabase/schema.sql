-- =====================================================================
--  Libreria musicale — schema Supabase
--  Incolla tutto nel SQL Editor di Supabase e premi "Run".
--  Si può rieseguire senza errori.
-- =====================================================================

-- ---------- Dischi (collezione fisica) ----------
create table if not exists public.dischi (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null default auth.uid() references auth.users(id) on delete cascade,
  artista          text not null,
  titolo           text not null,
  anno             int  check (anno between 1880 and 2100),
  formato          text not null default 'Vinile LP'
                   check (formato in ('Vinile LP','Vinile 7"','Vinile 12"','CD','Cassetta','Box set','Digitale','Streaming','Altro')),
  etichetta        text,
  numero_catalogo  text,
  genere           text,
  condizioni       text check (condizioni in ('Mint','Near Mint','VG+','VG','Good','Fair','Poor')),
  posizione        text,                     -- dove è riposto (es. "Scaffale A, ripiano 2")
  prezzo           numeric(10,2),
  data_acquisto    date,
  stato_acquisto   text check (stato_acquisto in ('Nuovo','Usato')),
  copertina_path   text,                     -- percorso nel bucket "copertine"
  note             text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- aggiunta dopo la prima versione (per database già creati)
alter table public.dischi add column if not exists stato_acquisto text
  check (stato_acquisto in ('Nuovo','Usato'));

-- Stato del disco: in collezione, nella lista dei desideri o solo tenuto d'occhio
alter table public.dischi add column if not exists stato text not null default 'Acquistato'
  check (stato in ('Acquistato','Desiderato','Osservato'));

-- Prezzi di riferimento (inseriti a mano): Amazon e stima Discogs
alter table public.dischi add column if not exists prezzo_amazon numeric(10,2) check (prezzo_amazon >= 0);
alter table public.dischi add column if not exists prezzo_discogs numeric(10,2) check (prezzo_discogs >= 0);

create index if not exists dischi_user_idx    on public.dischi (user_id);
create index if not exists dischi_artista_idx on public.dischi (user_id, artista);

-- ---------- Concerti programmati ----------
create table if not exists public.concerti (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  artista     text not null,
  data        date not null,
  ora         time,
  luogo       text,                          -- locale / arena
  citta       text,
  biglietto   text not null default 'Da comprare'
              check (biglietto in ('Da comprare','Acquistato','Non serve')),
  prezzo      numeric(10,2),
  note        text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists concerti_user_data_idx on public.concerti (user_id, data);

-- ---------- updated_at automatico ----------
create or replace function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists dischi_updated_at   on public.dischi;
drop trigger if exists concerti_updated_at on public.concerti;
create trigger dischi_updated_at   before update on public.dischi   for each row execute function public.set_updated_at();
create trigger concerti_updated_at before update on public.concerti for each row execute function public.set_updated_at();

-- ---------- Sicurezza: ognuno vede solo i propri dati ----------
-- I progetti Supabase recenti non danno più i permessi in automatico alle nuove tabelle.
grant select, insert, update, delete on public.dischi, public.concerti to authenticated;
revoke truncate, trigger, references on public.dischi, public.concerti from anon, authenticated;

alter table public.dischi   enable row level security;
alter table public.concerti enable row level security;

drop policy if exists "dischi: solo proprietario"   on public.dischi;
drop policy if exists "concerti: solo proprietario" on public.concerti;

create policy "dischi: solo proprietario" on public.dischi
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "concerti: solo proprietario" on public.concerti
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- ---------- Copertine (Storage) ----------
-- Bucket privato; ogni utente scrive solo nella cartella <suo user_id>/...
insert into storage.buckets (id, name, public)
values ('copertine', 'copertine', false)
on conflict (id) do nothing;

drop policy if exists "copertine: lettura propria"    on storage.objects;
drop policy if exists "copertine: scrittura propria"  on storage.objects;
drop policy if exists "copertine: modifica propria"   on storage.objects;
drop policy if exists "copertine: cancella propria"   on storage.objects;

create policy "copertine: lettura propria" on storage.objects
  for select to authenticated
  using (bucket_id = 'copertine' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "copertine: scrittura propria" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'copertine' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "copertine: modifica propria" on storage.objects
  for update to authenticated
  using (bucket_id = 'copertine' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "copertine: cancella propria" on storage.objects
  for delete to authenticated
  using (bucket_id = 'copertine' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Impostazioni personali (es. chiave Discogs chiesta dall'app la prima volta). Leggibili solo dal proprietario.
create table if not exists public.impostazioni (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  discogs_token text,
  updated_at timestamptz not null default now()
);
alter table public.impostazioni enable row level security;
grant select, insert, update, delete on public.impostazioni to authenticated;
drop policy if exists "impostazioni proprie" on public.impostazioni;
create policy "impostazioni proprie" on public.impostazioni
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- "Collega Discogs" (OAuth): collegamento salvato per utente
alter table public.impostazioni add column if not exists discogs_oauth_token text;
alter table public.impostazioni add column if not exists discogs_oauth_secret text;
alter table public.impostazioni add column if not exists discogs_utente text;
-- Collegamenti in corso (pochi minuti), usati solo dalla funzione discogs-collega con la chiave di servizio
create table if not exists public.discogs_collegamenti (
  req_token text primary key,
  req_secret text not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  ritorno text not null,
  created_at timestamptz not null default now()
);
alter table public.discogs_collegamenti enable row level security;
revoke all on public.discogs_collegamenti from anon, authenticated;

-- La funzione discogs-collega usa la chiave di servizio: servono i permessi espliciti
grant select, insert, update, delete on public.discogs_collegamenti to service_role;
grant select, insert, update, delete on public.impostazioni to service_role;

-- Note libere sul disco. La colonna "note" contiene il Luogo acquisto (così si chiama nelle app).
alter table public.dischi add column if not exists annotazioni text;
comment on column public.dischi.note is 'Luogo di acquisto (nelle app: "Luogo acquisto")';
comment on column public.dischi.annotazioni is 'Note libere sul disco (nelle app: "Note")';

-- Lista tracce del disco: [{"n":"A1","titolo":"Speak to Me","durata":68}] (durata in secondi, facoltativa)
alter table public.dischi add column if not exists tracce jsonb
  check (tracce is null or jsonb_typeof(tracce) = 'array');

-- "Collega Spotify": per avviare la riproduzione dall'app (account Premium)
alter table public.impostazioni
  add column if not exists spotify_refresh text,
  add column if not exists spotify_utente text;
create table if not exists public.spotify_collegamenti (
  stato text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  ritorno text not null,
  created_at timestamptz not null default now()
);
alter table public.spotify_collegamenti enable row level security;
revoke all on public.spotify_collegamenti from anon, authenticated;
grant select, insert, update, delete on public.spotify_collegamenti to service_role;
grant select, insert, update, delete on public.impostazioni to service_role;

-- Formati "Digitale" e "Streaming" (dopo Box set)
alter table public.dischi drop constraint if exists dischi_formato_check;
alter table public.dischi add constraint dischi_formato_check
  check (formato in ('Vinile LP','Vinile 7"','Vinile 12"','CD','Cassetta','Box set','Digitale','Streaming','Altro'));

-- Più formati per disco, separati da virgola ("Vinile LP, CD")
alter table public.dischi drop constraint if exists dischi_formato_check;
alter table public.dischi add constraint dischi_formato_check
  check (formato <> '' and string_to_array(formato, ', ') <@ array['Vinile LP','Vinile 7"','Vinile 12"','CD','Cassetta','Box set','Digitale','Streaming','Altro']);

-- Stampa: "1ª stampa inglese (1973)", "Ristampa europea (2016)"…
alter table public.dischi add column if not exists stampa text;
