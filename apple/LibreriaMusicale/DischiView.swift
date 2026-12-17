import SwiftUI
import PhotosUI

enum Vista: String, CaseIterable, Identifiable {
    case griglia = "Griglia", elenco = "Elenco"
    var id: String { rawValue }
    var icon: String { self == .griglia ? "square.grid.2x2" : "list.bullet" }
}

enum Ordine: String, CaseIterable, Identifiable {
    case artista = "Artista A–Z", recenti = "Aggiunti di recente", anno = "Anno"
    var id: String { rawValue }
}

struct DischiView: View {
    @Environment(Store.self) private var store
    @State private var search = ""
    @State private var formato: String? = nil
    @State private var stato: String? = nil
    @State private var artista: String? = nil
    @State private var anno: Int? = nil
    @State private var genere: String? = nil
    @State private var ordine = Ordine.artista
    @State private var editing: Disco?      // nuovo disco
    @State private var viewing: Disco?      // scheda in sola lettura
    @AppStorage("vistaDischi") private var vista = Vista.griglia
    #if os(iOS)
    @Environment(\.horizontalSizeClass) private var sizeClass
    private var compatto: Bool { sizeClass == .compact }
    #else
    private let compatto = false
    #endif

    private var filtered: [Disco] {
        let q = search.trimmingCharacters(in: .whitespaces)
        var list = store.dischi.filter { d in
            (formato == nil || Formato.elenco(d.formato).contains(formato!)) &&
            (stato == nil || d.stato == stato) &&
            (artista == nil || d.artista == artista) &&
            (anno == nil || d.anno == anno) &&
            (genere == nil || d.genere == genere) &&
            (q.isEmpty || [d.artista, d.titolo, d.etichetta, d.genere, d.note, d.annotazioni, d.numeroCatalogo, d.posizione, d.stampa]
                .compactMap { $0 }.contains { $0.localizedCaseInsensitiveContains(q) })
        }
        switch ordine {
        case .artista:
            list.sort { a, b in
                let c = a.artista.localizedCaseInsensitiveCompare(b.artista)
                return c == .orderedSame ? (a.anno ?? 0) < (b.anno ?? 0) : c == .orderedAscending
            }
        case .recenti: list.sort { ($0.createdAt ?? "") > ($1.createdAt ?? "") }
        case .anno:    list.sort { ($0.anno ?? 9999) < ($1.anno ?? 9999) }
        }
        return list
    }

    private var filtriAttivi: Bool { formato != nil || stato != nil || artista != nil || anno != nil || genere != nil }

    // Valori presenti nella collezione, per i menu dei filtri
    private var artisti: [String] {
        Array(Set(store.dischi.map(\.artista))).sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }
    }
    private var anni: [Int] { Array(Set(store.dischi.compactMap(\.anno))).sorted(by: >) }
    private var generi: [String] {
        Array(Set(store.dischi.compactMap { $0.genere.nilIfBlank })).sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }
    }

    var body: some View {
        NavigationStack {
            Group {
                if vista == .elenco && !compatto {
                    // La tabella scorre da sola: l'intestazione delle colonne resta ferma in alto.
                    // Resta visibile anche senza risultati, così la disposizione non cambia.
                    DiscoTabella(dischi: filtered,
                                 vuoto: store.dischi.isEmpty ? "Nessun disco. Aggiungilo con il pulsante +."
                                                             : "Nessun disco corrisponde alla ricerca.") { viewing = $0 }
                } else {
                    ScrollView {
                        switch vista {
                        case .griglia:
                            LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 18)], spacing: 22) {
                                ForEach(filtered) { d in
                                    Button { viewing = d } label: { DiscoCard(disco: d) }
                                        .buttonStyle(.plain)
                                }
                            }
                            .padding()
                        case .elenco:
                            if !filtered.isEmpty {
                                DiscoElencoCompatto(dischi: filtered) { viewing = $0 }
                            }
                        }
                        if filtered.isEmpty {
                            ContentUnavailableView(
                                store.dischi.isEmpty ? "Nessun disco" : "Nessun risultato",
                                systemImage: "opticaldisc",
                                description: Text(store.dischi.isEmpty ? "Aggiungi il primo con il pulsante +." : "Prova un'altra ricerca.")
                            )
                        }
                    }
                }
            }
            // Prezzo collezione: totali dei dischi mostrati (seguono filtri e ricerca)
            .safeAreaInset(edge: .top, spacing: 0) {
                TotaliCollezione(dischi: filtered, compatto: compatto)
            }
            .navigationTitle(filtriAttivi || !search.isEmpty
                             ? "Dischi (\(filtered.count) di \(store.dischi.count))"
                             : "Dischi (\(store.dischi.count))")
            .searchable(text: $search, prompt: "Artista, titolo, etichetta, note…")
            .barraConLogo()
            .refreshable { await store.loadAll() }
            .toolbar {
                ToolbarItem {
                    Picker("Vista", selection: $vista) {
                        ForEach(Vista.allCases) { Label($0.rawValue, systemImage: $0.icon).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    .help("Griglia o elenco")
                }
                ToolbarItem {
                    Menu {
                        Picker("Artista", selection: $artista) {
                            Text("Tutti gli artisti").tag(String?.none)
                            ForEach(artisti, id: \.self) { Text($0).tag(String?.some($0)) }
                        }
                        .pickerStyle(.menu)
                        Picker("Anno", selection: $anno) {
                            Text("Tutti gli anni").tag(Int?.none)
                            ForEach(anni, id: \.self) { Text(String($0)).tag(Int?.some($0)) }
                        }
                        .pickerStyle(.menu)
                        Picker("Genere", selection: $genere) {
                            Text("Tutti i generi").tag(String?.none)
                            ForEach(generi, id: \.self) { Text($0).tag(String?.some($0)) }
                        }
                        .pickerStyle(.menu)
                        Picker("Formato", selection: $formato) {
                            Text("Tutti i formati").tag(String?.none)
                            ForEach(Formato.allCases) { Text($0.rawValue).tag(String?.some($0.rawValue)) }
                        }
                        .pickerStyle(.menu)
                        Picker("Stato", selection: $stato) {
                            Text("Tutti gli stati").tag(String?.none)
                            ForEach(StatoDisco.allCases) { Text($0.rawValue).tag(String?.some($0.rawValue)) }
                        }
                        .pickerStyle(.menu)
                        if filtriAttivi {
                            Divider()
                            Button("Azzera filtri", role: .destructive) {
                                artista = nil; anno = nil; genere = nil; formato = nil; stato = nil
                            }
                        }
                        Divider()
                        Picker("Ordina", selection: $ordine) {
                            ForEach(Ordine.allCases) { Text($0.rawValue).tag($0) }
                        }
                    } label: {
                        Label("Filtri", systemImage: filtriAttivi
                              ? "line.3.horizontal.decrease.circle.fill"
                              : "line.3.horizontal.decrease.circle")
                    }
                }
                ToolbarItem {
                    Button { editing = Disco() } label: { Label("Aggiungi disco", systemImage: "plus") }
                }
                ToolbarItem {
                    // Strumenti della libreria: per ora sono nell'app web (stesso account, stessi dati)
                    Menu {
                        Section("Nell’app web") {
                            Link(destination: URL(string: "https://lucaternali.github.io/Music/")!) {
                                Label("Importa libreria / Importa da Discogs", systemImage: "square.and.arrow.down")
                            }
                            Link(destination: URL(string: "https://lucaternali.github.io/Music/")!) {
                                Label("Unisci doppioni / Backup", systemImage: "square.on.square")
                            }
                        }
                        Button { Task { await store.loadAll() } } label: { Label("Aggiorna i dati", systemImage: "arrow.clockwise") }
                    } label: {
                        Label("Strumenti", systemImage: "wrench.and.screwdriver")
                    }
                }
                ToolbarItem {
                    Button { Task { await store.signOut() } } label: { Label("Esci", systemImage: "rectangle.portrait.and.arrow.right") }
                }
            }
            .sheet(item: $editing) { DiscoEditView(disco: $0) }
            .sheet(item: $viewing) { DiscoDetailView(discoID: $0.id) }
        }
    }
}

struct DiscoCard: View {
    @Environment(Store.self) private var store
    let disco: Disco

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Cover(url: disco.copertinaPath.flatMap { store.coverURLs[$0] }, seed: disco.artista + disco.titolo)
            Text(disco.artista).font(.headline).lineLimit(1)
            Text(disco.titolo + (disco.anno.map { " · \($0)" } ?? ""))
                .font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
            HStack(spacing: 4) {
                ForEach(Formato.elenco(disco.formato), id: \.self) { Tag(text: $0, accent: true) }
                if let c = disco.condizioni { Tag(text: c) }
                Spacer(minLength: 0)
                PlayDisco(disco: disco)   // ▶ sotto a destra
            }
        }
        .contentShape(Rectangle())
    }
}

struct Tag: View {
    let text: String
    var accent = false
    var body: some View {
        Text(text).font(.caption2.weight(.medium))
            .padding(.horizontal, 8).padding(.vertical, 2)
            .background(accent ? Color.teal.opacity(0.15) : Color.secondary.opacity(0.12), in: Capsule())
            .foregroundStyle(accent ? Color.teal : Color.secondary)
    }
}

/// Copertina, oppure un vinile colorato se manca.
struct Cover: View {
    let url: URL?
    let seed: String
    var image: Image? = nil

    var body: some View {
        RoundedRectangle(cornerRadius: 8)
            .fill(Color.secondary.opacity(0.1))
            .aspectRatio(1, contentMode: .fit)
            .overlay {
                if let image {
                    image.resizable().scaledToFill()
                } else if let url {
                    AsyncImage(url: url) { $0.resizable().scaledToFill() } placeholder: { ProgressView() }
                } else {
                    vinyl.padding(18)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 8))
    }

    private var vinyl: some View {
        let hue = Double(seed.unicodeScalars.reduce(UInt32(0)) { ($0 &* 31 &+ $1.value) } % 360) / 360
        return ZStack {
            Circle().fill(Color(white: 0.09))
            Circle().stroke(Color(white: 0.2)).padding(10)
            Circle().stroke(Color(white: 0.2)).padding(22)
            Circle().fill(Color(hue: hue, saturation: 0.65, brightness: 0.8)).scaleEffect(0.35)
            Circle().fill(.white).scaleEffect(0.05)
        }
    }
}

struct DiscoEditView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State var disco: Disco
    @State private var photo: PhotosPickerItem?
    @State private var newCover: Data?
    @State private var removeCover = false
    @State private var cercaWeb = false
    @State private var scansiona = false
    @State private var asin: String?   // codice Amazon dell'edizione scelta "Dal web"
    @State private var busy = false
    @State private var error: String?
    @State private var confirmDelete = false
    /// Tracce come testo, una per riga ("A1 | Speak to Me | 1:08"): diventano lista al salvataggio
    @State private var testoTracce: String

    init(disco: Disco) {
        _disco = State(initialValue: disco)
        _testoTracce = State(initialValue: TracceTesto.testo(disco.tracce))
    }

    private var coverImage: Image? {
        #if os(macOS)
        newCover.flatMap { NSImage(data: $0) }.map { Image(nsImage: $0) }
        #else
        newCover.flatMap { UIImage(data: $0) }.map { Image(uiImage: $0) }
        #endif
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    HStack(spacing: 16) {
                        Cover(url: removeCover ? nil : disco.copertinaPath.flatMap { store.coverURLs[$0] },
                              seed: disco.artista + disco.titolo, image: coverImage)
                            .frame(width: 110)
                        VStack(alignment: .leading, spacing: 8) {
                            Text("Copertina").font(.headline)
                            PhotosPicker("Dal dispositivo", selection: $photo, matching: .images)
                            Button("Dal web (iTunes / MusicBrainz)") { cercaWeb = true }
                                .disabled(disco.artista.isEmpty && disco.titolo.isEmpty)
                            Button { scansiona = true } label: { Label("Scansiona", systemImage: "barcode.viewfinder") }
                                .help("Codice a barre, copertina (IA) o ricerca su Discogs")
                            if newCover != nil || (disco.copertinaPath != nil && !removeCover) {
                                Button("Rimuovi copertina", role: .destructive) { newCover = nil; photo = nil; removeCover = true }
                                    .buttonStyle(.borderless)
                            }
                        }
                    }
                }
                Section("Disco") {
                    SuggestField(title: "Artista *", text: $disco.artista, suggestions: store.artistiUsati)
                    TextField("Titolo *", text: $disco.titolo)
                    TextField("Anno", value: $disco.anno, format: .number.grouping(.never))
                    SceltaFormati(formato: $disco.formato)
                    TextField("Edizione (es. 1ª stampa inglese (1973))", text: $disco.stampa.orEmpty)
                    SuggestField(title: "Etichetta", text: $disco.etichetta.orEmpty, suggestions: store.etichetteUsate)
                    Picker("Stato", selection: $disco.stato) {
                        ForEach(StatoDisco.allCases) { Text($0.rawValue).tag($0.rawValue) }
                    }
                    TextField("N. catalogo", text: $disco.numeroCatalogo.orEmpty)
                    SuggestField(title: "Genere", text: $disco.genere.orEmpty, suggestions: store.generiUsati)
                }
                Section("Collezione") {
                    Picker("Condizioni", selection: $disco.condizioni) {
                        Text("—").tag(String?.none)
                        ForEach(Condizioni.allCases) { Text($0.rawValue).tag(String?.some($0.rawValue)) }
                    }
                    TextField("Posizione (es. Scaffale A, ripiano 2)", text: $disco.posizione.orEmpty)
                    OptionalDatePicker(title: "Data acquisto", text: $disco.dataAcquisto)
                    TextField("Prezzo acquisto (€)", value: $disco.prezzo, format: .number.precision(.fractionLength(0...2)))
                    HStack {
                        TextField("Prezzo riferimento Amazon (€)", value: $disco.prezzoAmazon, format: .number.precision(.fractionLength(0...2)))
                        // Amazon non permette di leggere il prezzo: si apre la pagina e lo scrivi tu
                        Link("Amazon ↗", destination: amazonURL)
                            .help("Apre Amazon.it su questo disco: guarda il prezzo e scrivilo qui")
                    }
                    TextField("Prezzo stimato Discogs (€)", value: $disco.prezzoDiscogs, format: .number.precision(.fractionLength(0...2)))
                    Picker("Comprato", selection: $disco.statoAcquisto) {
                        Text("—").tag(String?.none)
                        ForEach(StatoAcquisto.allCases) { Text($0.rawValue).tag(String?.some($0.rawValue)) }
                    }
                }
                Section("Luogo acquisto") {
                    TextField("Es. negozio, mercatino, Discogs, regalo…", text: $disco.note.orEmpty, axis: .vertical).lineLimit(3...8)
                }
                Section("Note") {
                    TextField("Note", text: $disco.annotazioni.orEmpty, axis: .vertical).lineLimit(3...8)
                }
                Section {
                    TextField("A1 | Speak to Me | 1:08", text: $testoTracce, axis: .vertical)
                        .lineLimit(4...20)
                        .font(.body.monospacedDigit())
                        .autocorrectionDisabled()
                } header: {
                    Text("Tracce")
                } footer: {
                    Text("Una per riga: numero | titolo | durata. Si compilano da “Dal web”.")
                }
                if let error { Text(error).foregroundStyle(Color.vinile) }
                if disco.id != nil {
                    Button("Elimina disco", role: .destructive) { confirmDelete = true }
                }
            }
            .formStyle(.grouped)
            .navigationTitle(disco.id == nil ? "Nuovo disco" : "Modifica disco")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Annulla") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Salva") { Task { await save() } }
                        .disabled(busy || disco.artista.isEmpty || disco.titolo.isEmpty || disco.formato.isEmpty)
                }
            }
            .confirmationDialog("Eliminare questo disco?", isPresented: $confirmDelete) {
                Button("Elimina", role: .destructive) { Task { await delete() } }
            }
            .sheet(isPresented: $cercaWeb) {
                WebAlbumPicker(disco: disco, nuovo: disco.id == nil) { jpg in
                    newCover = jpg
                    photo = nil
                    removeCover = false
                } onApply: { campi, codiceAmazon in
                    for (campo, valore) in campi { campo.imposta(valore, in: &disco) }
                    if let t = campi[.tracce] { testoTracce = t }
                    if let codiceAmazon { asin = codiceAmazon }
                }
            }
            .sheet(isPresented: $scansiona) {
                ScanView { r, jpg in usaEdizione(r, copertina: jpg) }
            }
            .onChange(of: photo) { _, item in
                Task {
                    guard let raw = try? await item?.loadTransferable(type: Data.self),
                          let jpg = jpegThumbnail(from: raw) else { return }
                    newCover = jpg
                    removeCover = false
                }
            }
        }
        #if os(macOS)
        .frame(minWidth: 520, minHeight: 640)
        #endif
    }

    private var amazonURL: URL {
        if let asin, !asin.isEmpty, let u = URL(string: "https://www.amazon.it/dp/\(asin)") { return u }
        let parola = [Formato.lp.rawValue: "vinile", Formato.sette.rawValue: "vinile 7", Formato.dodici.rawValue: "vinile",
                      Formato.cd.rawValue: "cd", Formato.cassetta.rawValue: "musicassetta"][Formato.elenco(disco.formato).first ?? ""] ?? ""
        var c = URLComponents(string: "https://www.amazon.it/s")!
        c.queryItems = [.init(name: "k", value: [disco.artista, disco.titolo, parola].filter { !$0.isEmpty }.joined(separator: " "))]
        return c.url!
    }

    /// Compila il modulo con l'edizione scelta in "Scansiona" (se modifichi un disco, solo i campi vuoti)
    private func usaEdizione(_ r: DatiEdizione, copertina jpg: Data?) {
        let solo = disco.id != nil
        func vuoto(_ s: String?) -> Bool { (s ?? "").trimmingCharacters(in: .whitespaces).isEmpty }
        func metti(_ kp: WritableKeyPath<Disco, String?>, _ v: String?) {
            guard !vuoto(v), !solo || vuoto(disco[keyPath: kp]) else { return }
            disco[keyPath: kp] = v
        }
        if let a = r.artista, !a.isEmpty, !solo || vuoto(disco.artista) { disco.artista = a }
        if let t = r.titolo, !t.isEmpty, !solo || vuoto(disco.titolo) { disco.titolo = t }
        if let a = r.anno, !solo || disco.anno == nil { disco.anno = a }
        metti(\.etichetta, r.etichetta)
        metti(\.numeroCatalogo, r.catno)
        metti(\.genere, r.genere)
        metti(\.stampa, r.stampa)
        if let f = r.formati, !f.isEmpty {
            let scelti = solo ? Set(Formato.elenco(disco.formato) + f) : Set(f)
            let uniti = Formato.unisci(scelti)
            disco.formato = uniti.isEmpty ? f.joined(separator: ", ") : uniti
        }
        let tr = r.tracceApp
        if !tr.isEmpty, !solo || vuoto(testoTracce) { testoTracce = TracceTesto.testo(tr) }
        let haCopertina = newCover != nil || (disco.copertinaPath != nil && !removeCover)
        if let jpg, !haCopertina {
            newCover = jpg
            photo = nil
            removeCover = false
        }
    }

    private func save() async {
        busy = true; defer { busy = false }
        disco.tracce = TracceTesto.leggi(testoTracce)
        do {
            try await store.save(disco, newCover: newCover, removeCover: removeCover)
            dismiss()
        } catch { self.error = error.localizedDescription }
    }

    private func delete() async {
        do { try await store.delete(disco); dismiss() } catch { self.error = error.localizedDescription }
    }
}

// MARK: Aiuti per i campi facoltativi

extension Binding where Value == String? {
    /// Trasforma un campo String? in String per i TextField (vuoto = nil).
    var orEmpty: Binding<String> {
        Binding<String>(get: { wrappedValue ?? "" }, set: { wrappedValue = $0.isEmpty ? nil : $0 })
    }
}

/// Data facoltativa salvata come testo "AAAA-MM-GG".
struct OptionalDatePicker: View {
    let title: String
    @Binding var text: String?

    var body: some View {
        if let d = DateText.date(text) {
            HStack {
                DatePicker(title, selection: Binding(get: { d }, set: { text = DateText.string($0) }),
                           displayedComponents: .date)
                Button { text = nil } label: { Image(systemName: "xmark.circle.fill") }
                    .buttonStyle(.borderless).foregroundStyle(.secondary)
            }
        } else {
            Button("Aggiungi \(title.lowercased())") { text = DateText.today }
        }
    }
}

/// Formato: più scelte (per esempio Vinile LP e CD), come caselle da toccare.
struct SceltaFormati: View {
    @Binding var formato: String

    var body: some View {
        let scelti = Set(Formato.elenco(formato))
        VStack(alignment: .leading, spacing: 6) {
            Text("Formato (anche più di uno)").font(.callout)
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 104), spacing: 6)], alignment: .leading, spacing: 6) {
                ForEach(Formato.allCases) { f in
                    let on = scelti.contains(f.rawValue)
                    Button {
                        var s = scelti
                        if on { s.remove(f.rawValue) } else { s.insert(f.rawValue) }
                        formato = Formato.unisci(s)
                    } label: {
                        Label(f.rawValue, systemImage: on ? "checkmark.circle.fill" : "circle")
                            .font(.callout.weight(on ? .semibold : .regular))
                            .lineLimit(1)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .background(on ? Color.teal.opacity(0.15) : Color.secondary.opacity(0.08), in: Capsule())
                            .foregroundStyle(on ? Color.teal : Color.primary)
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            if scelti.isEmpty {
                Text("Scegli almeno un formato.").font(.caption).foregroundStyle(Color.vinile)
            }
        }
        .padding(.vertical, 2)
    }
}
