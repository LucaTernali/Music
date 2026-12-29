import SwiftUI
import Supabase
import AuthenticationServices

// "Dal web": copertina da iTunes / Apple Music e dati dell'edizione da MusicBrainz
// (etichetta, N. catalogo, anno, formato). Entrambi gratuiti e senza chiave.
// Alla fine un riepilogo fa scegliere quali campi del disco compilare.

// MARK: iTunes

struct ItunesAlbum: Decodable, Identifiable, Hashable {
    let collectionId: Int
    let artistName: String
    let collectionName: String
    let artworkUrl100: String?
    let releaseDate: String?
    let copyright: String?
    let primaryGenreName: String?
    let collectionViewUrl: String?

    var id: Int { collectionId }
    /// Paese del negozio da cui viene l'album ("it", "us"…)
    var paese: String {
        collectionViewUrl.flatMap { u in u.range(of: #"apple\.com/[a-z]{2}/"#, options: .regularExpression).map { String(u[$0].dropFirst(10).prefix(2)) } } ?? "it"
    }
    var anno: Int? { releaseDate.flatMap { Int($0.prefix(4)) } }
    func artwork(_ lato: Int) -> URL? {
        artworkUrl100.flatMap { URL(string: $0.replacingOccurrences(of: "100x100bb", with: "\(lato)x\(lato)bb")) }
    }
}

enum WebTesto {
    static func norm(_ s: String) -> String {
        s.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: .current)
            .components(separatedBy: CharacterSet.alphanumerics.inverted).filter { !$0.isEmpty }.joined(separator: " ")
    }
    /// Titolo senza "(2016 Remaster)", "(Deluxe Edition)", " - EP", " - Single"…
    static func titoloPulito(_ s: String) -> String {
        s.replacingOccurrences(of: #"\s*[\(\[][^\)\]]*(?i:remaster|deluxe|edition|version|anniversary|expanded|bonus|mix|live)[^\)\]]*[\)\]]"#,
                               with: "", options: .regularExpression)
            .replacingOccurrences(of: #"\s+-\s+(?i:EP|Single)$"#, with: "", options: .regularExpression)
            .trimmingCharacters(in: .whitespaces)
    }
    /// Etichetta ricavata dalla riga dei diritti ("℗ 1979 Pink Floyd Music Ltd"); vuota se è una frase.
    static func etichetta(daDiritti c: String?) -> String {
        guard var s = c else { return "" }
        for p in [#"(?i)licen[cs]e (?:to|with)\s+([^,;]+)"#, #"(?i)owned by\s+([^,;]+)"#] {
            if let r = s.range(of: p, options: .regularExpression) {
                s = String(s[r]).replacingOccurrences(of: #"(?i)^(licen[cs]e (to|with)|owned by)\s+"#, with: "", options: .regularExpression)
                break
            }
        }
        s = s.replacingOccurrences(of: #"[℗©]|\((?i:p|c)\)|\b(19|20)\d{2}\b"#, with: "", options: .regularExpression)
            .trimmingCharacters(in: CharacterSet(charactersIn: " ,.-"))
        return s.count <= 40 && s.range(of: "(?i)copyright|recording|rights", options: .regularExpression) == nil ? s : ""
    }
}

enum Itunes {
    private struct Risposta: Decodable { let results: [ItunesAlbum] }

    private static func cerca(_ termine: String, paese: String) async throws -> [ItunesAlbum] {
        var c = URLComponents(string: "https://itunes.apple.com/search")!
        c.queryItems = [.init(name: "entity", value: "album"), .init(name: "limit", value: "30"),
                        .init(name: "country", value: paese), .init(name: "term", value: termine)]
        let (data, _) = try await URLSession.shared.data(from: c.url!)
        return try JSONDecoder().decode(Risposta.self, from: data).results.filter { $0.artworkUrl100 != nil }
    }

    /// Tracce dell'album (versione digitale): con più dischi il numero è "1.05", "2.01"…
    static func tracce(_ a: ItunesAlbum) async throws -> [Traccia] {
        struct Brano: Decodable {
            let wrapperType: String
            let trackName: String?
            let trackNumber: Int?
            let discNumber: Int?
            let discCount: Int?
            let trackTimeMillis: Int?
        }
        struct Risposta: Decodable { let results: [Brano] }
        var c = URLComponents(string: "https://itunes.apple.com/lookup")!
        c.queryItems = [.init(name: "id", value: String(a.collectionId)), .init(name: "entity", value: "song"),
                        .init(name: "country", value: a.paese)]
        let (data, _) = try await URLSession.shared.data(from: c.url!)
        let brani = try JSONDecoder().decode(Risposta.self, from: data).results
            .filter { $0.wrapperType == "track" }
            .sorted { ($0.discNumber ?? 1, $0.trackNumber ?? 0) < ($1.discNumber ?? 1, $1.trackNumber ?? 0) }
        let piuDischi = brani.contains { ($0.discCount ?? 1) > 1 }
        return brani.map { b -> Traccia in
            let num = b.trackNumber ?? 0
            let n = piuDischi ? "\(b.discNumber ?? 1)." + String(format: "%02d", num) : String(num)
            return Traccia(n: n, titolo: b.trackName ?? "", durata: b.trackTimeMillis.map { Int(($0 + 500) / 1000) })
        }
    }

    /// Prima gli album con titolo e artista uguali a quelli scritti; se in Italia manca l'album, cerca anche negli USA.
    static func cercaAlbum(artista: String, titolo: String) async throws -> [ItunesAlbum] {
        let a = WebTesto.norm(artista), t = WebTesto.norm(titolo)
        func punti(_ x: ItunesAlbum) -> Int {
            (!a.isEmpty && WebTesto.norm(x.artistName).contains(a) ? 2 : 0) + (!t.isEmpty && WebTesto.norm(x.collectionName).contains(t) ? 3 : 0)
        }
        let termine = "\(artista) \(titolo)".trimmingCharacters(in: .whitespaces)
        var ris = try await cerca(termine, paese: "it")
        if !ris.contains(where: { punti($0) >= (t.isEmpty ? 2 : 3) }) {
            let visti = Set(ris.map(\.id))
            ris += ((try? await cerca(termine, paese: "us")) ?? []).filter { !visti.contains($0.id) }
        }
        return ris.enumerated()
            .sorted { (punti($0.element), -$0.offset) > (punti($1.element), -$1.offset) }
            .map(\.element)
    }
}

/// Scarica un'immagine e la riduce come quelle scelte dal dispositivo.
func scaricaCopertina(_ url: URL?) async throws -> Data {
    guard let url else { throw URLError(.badURL) }
    let (data, risposta) = try await URLSession.shared.data(from: url)
    if let h = risposta as? HTTPURLResponse, h.statusCode != 200 { throw URLError(.fileDoesNotExist) }
    guard let jpg = jpegThumbnail(from: data) else { throw URLError(.cannotDecodeContentData) }
    return jpg
}

// MARK: MusicBrainz

struct MBEdizione: Decodable, Identifiable, Hashable {
    struct Credito: Decodable, Hashable { let name: String }
    struct Etichetta: Decodable, Hashable { let name: String? }
    struct InfoEtichetta: Decodable, Hashable {
        let catalogNumber: String?
        let label: Etichetta?
        enum CodingKeys: String, CodingKey { case catalogNumber = "catalog-number", label }
    }
    struct Supporto: Decodable, Hashable { let format: String? }
    struct Gruppo: Decodable, Hashable {
        let primaryType: String?
        enum CodingKeys: String, CodingKey { case primaryType = "primary-type" }
    }

    let id: String
    let title: String
    let date: String?
    let country: String?
    let status: String?
    let artistCredit: [Credito]?
    let labelInfo: [InfoEtichetta]?
    let media: [Supporto]?
    let releaseGroup: Gruppo?
    let barcode: String?
    let asin: String?

    enum CodingKeys: String, CodingKey {
        case id, title, date, country, status, media, barcode, asin
        case artistCredit = "artist-credit", labelInfo = "label-info", releaseGroup = "release-group"
    }

    var artista: String { (artistCredit ?? []).map(\.name).joined(separator: ", ") }
    var anno: String { String((date ?? "").prefix(4)) }
    var formati: String { (media ?? []).compactMap(\.format).joined(separator: " + ") }
    var etichetta: String { unici((labelInfo ?? []).compactMap { $0.label?.name }) }
    var catalogo: String { unici((labelInfo ?? []).compactMap(\.catalogNumber).filter { $0 != "[none]" }) }
    var copertina: URL? { URL(string: "https://coverartarchive.org/release/\(id)/front-500") }
    var miniatura: URL? { URL(string: "https://coverartarchive.org/release/\(id)/front-250") }

    /// Formato della app ricavato dal supporto
    var formato: String {
        let f = formati
        if f.contains("7\"") { return Formato.sette.rawValue }
        if f.localizedCaseInsensitiveContains("vinyl") {
            return releaseGroup?.primaryType == "Album" || !f.contains("12\"") ? Formato.lp.rawValue : Formato.dodici.rawValue
        }
        if f.contains("CD") { return Formato.cd.rawValue }
        if f.localizedCaseInsensitiveContains("cassette") { return Formato.cassetta.rawValue }
        if f.localizedCaseInsensitiveContains("digital media") { return Formato.digitale.rawValue }
        return ""
    }
    var descrizione: String { [anno, country ?? "", formati, etichetta, catalogo].filter { !$0.isEmpty }.joined(separator: " · ") }

    private func unici(_ v: [String]) -> String {
        var visti = Set<String>()
        return v.filter { visti.insert($0).inserted }.joined(separator: " / ")
    }
}

enum MusicBrainz {
    private struct Risposta: Decodable { let releases: [MBEdizione]? }
    private static var ultima = Date.distantPast

    static func cercaEdizioni(artista: String, titolo: String) async throws -> [MBEdizione] {
        func q(_ s: String) -> String { s.replacingOccurrences(of: "\"", with: " ").replacingOccurrences(of: "\\", with: " ").trimmingCharacters(in: .whitespaces) }
        let query = [titolo.isEmpty ? nil : "release:\"\(q(titolo))\"", artista.isEmpty ? nil : "artist:\"\(q(artista))\""]
            .compactMap { $0 }.joined(separator: " AND ")
        var c = URLComponents(string: "https://musicbrainz.org/ws/2/release")!
        c.queryItems = [.init(name: "fmt", value: "json"), .init(name: "limit", value: "40"), .init(name: "query", value: query)]
        let data = try await scarica(c.url!)
        let ris = (try JSONDecoder().decode(Risposta.self, from: data).releases ?? []).filter { $0.status != "Withdrawn" }
        return ordina(ris, artista: artista, titolo: titolo)
    }

    /// Tracce dell'edizione: "A1", "B2"… per i vinili; con più dischi numerati "1.05", "2.01"…
    static func tracce(_ e: MBEdizione) async throws -> [Traccia] {
        struct Registrazione: Decodable { let title: String?; let length: Int? }
        struct Brano: Decodable {
            let number: String?
            let position: Int?
            let title: String?
            let length: Int?
            let recording: Registrazione?
        }
        struct Supporto: Decodable { let position: Int?; let tracks: [Brano]? }
        struct Edizione: Decodable { let media: [Supporto]? }
        var c = URLComponents(string: "https://musicbrainz.org/ws/2/release/\(e.id)")!
        c.queryItems = [.init(name: "inc", value: "recordings"), .init(name: "fmt", value: "json")]
        let media = try JSONDecoder().decode(Edizione.self, from: try await scarica(c.url!)).media ?? []
        return media.flatMap { m -> [Traccia] in
            (m.tracks ?? []).map { t -> Traccia in
                let num = t.number ?? String(t.position ?? 0)
                let n = media.count > 1 && num.allSatisfy(\.isNumber) ? "\(m.position ?? 1)." + (num.count < 2 ? "0" + num : num) : num
                let ms = t.length ?? t.recording?.length
                return Traccia(n: n, titolo: t.title ?? t.recording?.title ?? "", durata: ms.map { ($0 + 500) / 1000 })
            }
        }
    }

    private static func scarica(_ url: URL) async throws -> Data {
        var req = URLRequest(url: url, timeoutInterval: 15)
        req.setValue("LibreriaMusicale/1.0 (uso personale)", forHTTPHeaderField: "User-Agent")
        // MusicBrainz accetta al massimo 1 richiesta al secondo e, quando è carico, risponde 503:
        // in quel caso riprova da solo (fino a 5 volte), aspettando un po' di più ogni volta.
        var data = Data()
        for tentativo in 0..<5 {
            // Prenota il turno: due richieste insieme non partono mai nello stesso secondo
            let quando = max(Date(), ultima.addingTimeInterval(1.1 + Double(tentativo) * 1.5))
            ultima = quando
            let attesa = quando.timeIntervalSinceNow
            if attesa > 0 { try await Task.sleep(for: .seconds(attesa)) }
            do {
                let (d, risposta) = try await URLSession.shared.data(for: req)
                let codice = (risposta as? HTTPURLResponse)?.statusCode ?? 200
                if codice == 200 { data = d; break }
                if tentativo == 4 || !(codice == 429 || codice >= 500) { throw URLError(.badServerResponse) }
            } catch let e as URLError where e.code != .badServerResponse && e.code != .cancelled {
                if tentativo == 4 { throw e }
            }
        }
        return data
    }

    private static func ordina(_ ris: [MBEdizione], artista: String, titolo: String) -> [MBEdizione] {
        // Prima le edizioni con artista e titolo uguali, poi in ordine di data
        let a = WebTesto.norm(artista), t = WebTesto.norm(titolo)
        func punti(_ x: MBEdizione) -> Int {
            (!a.isEmpty && WebTesto.norm(x.artista).contains(a) ? 2 : 0) + (!t.isEmpty && WebTesto.norm(x.title) == t ? 3 : 0)
        }
        return ris.enumerated().sorted { p, s in
            let (pp, ps) = (punti(p.element), punti(s.element))
            if pp != ps { return pp > ps }
            let (dp, ds) = (p.element.date ?? "9999", s.element.date ?? "9999")
            return dp != ds ? dp < ds : p.offset < s.offset
        }.map(\.element)
    }
}

// MARK: Discogs (tramite la funzione "discogs-prezzo" su Supabase, che custodisce la chiave)

struct DiscogsEsito: Decodable {
    let prezzo: Int?
    let url: String?
    let messaggio: String?
    var errore: String? = nil
    /// Condizione a cui si riferisce "prezzo" e prezzi suggeriti per ogni condizione (Mint, Near Mint, VG+…)
    var condizione: String? = nil
    var prezzi: [String: Int]? = nil
    /// Prezzo per la condizione indicata (Near Mint se vuota), o quello restituito
    func prezzo(per c: String?) -> (prezzo: Int, condizione: String)? {
        let c = (c?.isEmpty ?? true) ? "Near Mint" : c!
        if let p = prezzi?[c] { return (p, c) }
        return prezzo.map { ($0, condizione ?? "Near Mint") }
    }
    /// Manca la chiave Discogs o Discogs la rifiuta: l'app la chiede
    var chiediChiave: Bool { errore == "manca_chiave" || errore == "chiave_non_valida" }
}

enum Discogs {
    private struct Richiesta: Encodable {
        let mbid, artista, titolo, catno, barcode, formato, condizione: String
    }
    /// Prezzi suggeriti da Discogs per l'edizione (uno per condizione), senza centesimi.
    static func prezzo(_ e: MBEdizione, condizione: String?) async -> DiscogsEsito {
        let r = Richiesta(mbid: e.id, artista: e.artistCredit?.first?.name ?? "", titolo: e.title,
                          catno: e.catalogo, barcode: e.barcode ?? "", formato: e.formato,
                          condizione: (condizione?.isEmpty ?? true) ? "Near Mint" : condizione!)
        do {
            return try await supabase.functions.invoke("discogs-prezzo", options: FunctionInvokeOptions(body: r))
        } catch {
            return DiscogsEsito(prezzo: nil, url: nil, messaggio: "Discogs non risponde: riprova più tardi.")
        }
    }

    /// Salva la chiave personale Discogs nella tabella "impostazioni" (leggibile solo dal proprietario).
    static func salvaChiave(_ chiave: String) async throws {
        struct Riga: Encodable { let user_id: UUID; let discogs_token: String; let updated_at: Date }
        let uid = try await supabase.auth.session.user.id
        try await supabase.from("impostazioni").upsert(Riga(user_id: uid, discogs_token: chiave, updated_at: Date())).execute()
    }
}

// MARK: Campi compilabili

enum CampoWeb: String, CaseIterable, Identifiable {
    case titolo = "Titolo", anno = "Anno", etichetta = "Etichetta", catalogo = "N. catalogo", formato = "Formato", genere = "Genere"
    case prezzoDiscogs = "Prezzo stimato Discogs"
    case tracce = "Tracce"
    var id: String { rawValue }

    func valore(in d: Disco) -> String {
        switch self {
        case .titolo: d.titolo
        case .anno: d.anno.map(String.init) ?? ""
        case .etichetta: d.etichetta ?? ""
        case .catalogo: d.numeroCatalogo ?? ""
        case .formato: d.formato
        case .genere: d.genere ?? ""
        case .prezzoDiscogs: d.prezzoDiscogs.map { $0 == $0.rounded() ? String(Int($0)) : String($0) } ?? ""
        case .tracce: TracceTesto.testo(d.tracce)
        }
    }

    func imposta(_ v: String, in d: inout Disco) {
        switch self {
        case .titolo: d.titolo = v
        case .anno: d.anno = Int(v)
        case .etichetta: d.etichetta = v
        case .catalogo: d.numeroCatalogo = v
        case .formato: d.formato = v
        case .genere: d.genere = v
        case .prezzoDiscogs: d.prezzoDiscogs = Double(v)
        case .tracce: d.tracce = TracceTesto.leggi(v)
        }
    }
}

// MARK: Foglio "Dal web"

struct WebAlbumPicker: View {
    let disco: Disco
    let nuovo: Bool
    /// Copertina scelta (JPEG)
    let onCover: (Data) -> Void
    /// Campi da inserire nel disco e codice Amazon (ASIN) dell'edizione, se c'è
    let onApply: ([CampoWeb: String], String?) -> Void
    @Environment(\.dismiss) private var dismiss

    @State private var album: [ItunesAlbum] = []
    @State private var msgItunes: String? = "Cerco su iTunes…"
    @State private var albumScelto: ItunesAlbum?
    @State private var scaricando: Int?

    @State private var edizioni: [MBEdizione] = []
    @State private var msgMB: String? = "Cerco le edizioni su MusicBrainz…"
    @State private var riprovaMB: (artista: String, titolo: String)? // ricerca fallita da ripetere
    @State private var edizione: MBEdizione?
    @State private var ricercaMB: Task<Void, Never>?
    @State private var discogs: [String: DiscogsEsito] = [:]
    @State private var discogsInCorso: Set<String> = []
    @State private var chiave = ""
    @State private var collegando = false
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @State private var salvandoChiave = false

    @State private var spunte: [CampoWeb: Bool] = [:]
    @State private var copertinaEdizione = true
    /// Tracce trovate, per edizione ("mb:<id>") o album iTunes ("it:<id>"); nil = in corso, [] = nessuna
    @State private var tracce: [String: [Traccia]] = [:]
    @State private var fonteTracce: [String: String] = [:]
    @State private var applicando = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    sezioneCopertine
                    Divider()
                    sezioneEdizioni
                    if !valori.isEmpty {
                        Divider()
                        sezioneDati
                    }
                }
                .padding()
            }
            .navigationTitle("Dal web")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Chiudi") { dismiss() } }
            }
            .task { await avvia() }
            .task(id: chiaveTracce) { await caricaTracce() }
        }
        #if os(macOS)
        .frame(minWidth: 620, minHeight: 640)
        #endif
    }

    // MARK: Sezioni

    private var sezioneCopertine: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Copertina (iTunes / Apple Music)").font(.headline).foregroundStyle(Color.vinile)
            if let msgItunes { Text(msgItunes).foregroundStyle(.secondary) }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 120), spacing: 12)], spacing: 14) {
                ForEach(album) { a in
                    Button { Task { await scegliAlbum(a) } } label: {
                        VStack(alignment: .leading, spacing: 4) {
                            AsyncImage(url: a.artwork(300)) { img in
                                img.resizable().scaledToFill()
                            } placeholder: { Rectangle().fill(.quaternary) }
                            .aspectRatio(1, contentMode: .fit)
                            .clipShape(RoundedRectangle(cornerRadius: 6))
                            .overlay {
                                if scaricando == a.id { ProgressView() }
                                if albumScelto == a { RoundedRectangle(cornerRadius: 6).stroke(Color.vinile, lineWidth: 3) }
                            }
                            Text(a.collectionName).font(.caption.weight(.semibold)).lineLimit(2)
                            Text([a.artistName, a.anno.map(String.init)].compactMap { $0 }.joined(separator: " · "))
                                .font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(scaricando != nil)
                }
            }
        }
    }

    private var sezioneEdizioni: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Edizione (MusicBrainz)").font(.headline).foregroundStyle(Color.vinile)
            if let msgMB { Text(msgMB).foregroundStyle(.secondary) }
            if let r = riprovaMB {
                Button("Riprova MusicBrainz") { cercaEdizioni(artista: r.artista, titolo: r.titolo) }
            }
            ForEach(edizioni) { e in
                Button {
                    edizione = edizione == e ? nil : e   // secondo tocco: deseleziona
                    aggiornaSpunte()
                    if let ed = edizione { Task { await caricaDiscogs(ed) } }
                } label: {
                    HStack(spacing: 10) {
                        AsyncImage(url: e.miniatura) { img in
                            img.resizable().scaledToFill()
                        } placeholder: { Rectangle().fill(.quaternary) }
                        .frame(width: 44, height: 44)
                        .clipShape(RoundedRectangle(cornerRadius: 4))
                        VStack(alignment: .leading, spacing: 2) {
                            (Text(e.title).bold() + Text("  " + e.artista).foregroundColor(.secondary)).lineLimit(1)
                            Text(e.descrizione).font(.caption).lineLimit(2)
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(6)
                    .background(RoundedRectangle(cornerRadius: 8).fill(Color.secondary.opacity(0.08)))
                    .overlay(RoundedRectangle(cornerRadius: 8).stroke(edizione == e ? Color.vinile : .clear, lineWidth: 2))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
    }

    private var sezioneDati: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Dati da inserire nel disco").font(.headline).foregroundStyle(Color.vinile)
            ForEach(CampoWeb.allCases.filter { valori[$0] != nil }) { campo in
                let nuovoValore = valori[campo]!
                let ora = campo.valore(in: disco)
                let uguale = ora == nuovoValore
                Toggle(isOn: Binding(get: { spunte[campo] ?? false }, set: { spunte[campo] = $0 })) {
                    if campo == .tracce, let tr = tracceTrovate {
                        Text("\(Text("Tracce:").bold()) \(riassunto(tr))")
                            + Text("  (da \(fonteTracce[chiaveTracce ?? ""] ?? "web"))").foregroundColor(.secondary)
                            + Text(uguale ? "  (già così)" : ora.isEmpty ? "" : "  (ora: \(disco.tracce?.count ?? 0) brani)").foregroundColor(.secondary)
                    } else {
                        Text("\(Text(campo.rawValue + ":").bold()) \(nuovoValore)\(campo == .prezzoDiscogs ? " €" : "")")
                            + Text(campo == .prezzoDiscogs ? "  (prezzo suggerito per un disco Near Mint, in ottime condizioni)" : "").foregroundColor(.secondary)
                            + Text(uguale ? "  (già così)" : ora.isEmpty ? "" : "  (ora: \(ora))").foregroundColor(.secondary)
                    }
                }
                .disabled(uguale)
                #if os(macOS)
                .toggleStyle(.checkbox)
                #endif
            }
            if let tr = tracceTrovate, !tr.isEmpty {
                DisclosureGroup("Vedi le tracce") { TabellaTracce(tracce: tr).padding(.top, 4) }
                    .font(.callout)
            } else if let k = chiaveTracce, tracce[k] == nil {
                Text("Cerco le tracce…").font(.caption).foregroundStyle(.secondary)
            } else if chiaveTracce != nil {
                Text("Tracce non disponibili per questa scelta.").font(.caption).foregroundStyle(.secondary)
            }
            if let e = edizione, discogsInCorso.contains(e.id) {
                Text("Cerco il prezzo su Discogs…").font(.caption).foregroundStyle(.secondary)
            } else if let esito = esitoDiscogs, esito.chiediChiave {
                chiaveDiscogs(esito)
            } else if let esito = esitoDiscogs, esito.prezzo == nil {
                Text("Prezzo Discogs: " + (esito.messaggio ?? "non disponibile.")).font(.caption).foregroundStyle(.secondary)
            }
            if let u = esitoDiscogs?.url.flatMap(URL.init(string:)) {
                Link("Vedi l'edizione su Discogs", destination: u).font(.caption)
            }
            if edizione != nil && albumScelto == nil {
                Toggle("Copertina: quella di questa edizione (se disponibile)", isOn: $copertinaEdizione)
                    #if os(macOS)
                    .toggleStyle(.checkbox)
                    #endif
            }
            Text(edizione != nil ? "Dati dell'edizione scelta su MusicBrainz" + (albumScelto?.primaryGenreName != nil ? " · genere da iTunes." : ".")
                                 : "Dati di iTunes: l'etichetta è ricavata dai diritti, controllala.")
                .font(.caption).foregroundStyle(.secondary)
            Button {
                Task { await applica() }
            } label: {
                Text(applicando ? "Scarico la copertina…" : "Inserisci i dati selezionati")
            }
            .buttonStyle(.borderedProminent)
            .tint(Color.vinile)
            .disabled(applicando)
        }
    }

    // MARK: Dati

    /// Valori proposti: prima l'edizione MusicBrainz, poi iTunes.
    private var valori: [CampoWeb: String] {
        guard albumScelto != nil || edizione != nil else { return [:] }
        var v: [CampoWeb: String] = [:]
        let e = edizione, a = albumScelto
        v[.titolo] = e?.title ?? a.map { WebTesto.titoloPulito($0.collectionName) }
        v[.anno] = e.map(\.anno).flatMap { $0.isEmpty ? nil : $0 } ?? a?.anno.map(String.init)
        v[.etichetta] = e.map(\.etichetta) ?? WebTesto.etichetta(daDiritti: a?.copyright)
        v[.catalogo] = e?.catalogo
        v[.formato] = e?.formato
        v[.genere] = a?.primaryGenreName
        v[.prezzoDiscogs] = prezzoDiscogsScelto.map { String($0.prezzo) }
        v[.tracce] = tracceTrovate.map { TracceTesto.testo($0) }
        return v.filter { !$0.value.isEmpty }
    }

    /// Tracce della scelta attuale: edizione MusicBrainz, altrimenti album iTunes
    private var chiaveTracce: String? {
        if let e = edizione { return "mb:\(e.id)" }
        return albumScelto.map { "it:\($0.collectionId)" }
    }
    private var tracceTrovate: [Traccia]? { chiaveTracce.flatMap { tracce[$0] } }

    private func riassunto(_ tr: [Traccia]) -> String {
        let tot = TracceTesto.totale(tr)
        return "\(tr.count) brani" + (tot > 0 ? " · " + TracceTesto.durata(tot) : "")
    }

    private func caricaTracce() async {
        guard let k = chiaveTracce, tracce[k] == nil else { return }
        let e = edizione, a = albumScelto
        var tr: [Traccia] = [], fonte = ""
        if let e, let t = try? await MusicBrainz.tracce(e) { tr = t; fonte = "MusicBrainz" }
        if tr.isEmpty, let a, let t = try? await Itunes.tracce(a) { tr = t; fonte = "iTunes" }
        guard !Task.isCancelled else { return }
        tracce[k] = tr
        fonteTracce[k] = fonte
        // Spuntate solo se il disco non ha ancora tracce (le altre spunte restano come le hai lasciate)
        if k == chiaveTracce, !tr.isEmpty, spunte[.tracce] == nil {
            spunte[.tracce] = disco.tracce?.isEmpty ?? true
        }
    }

    private var esitoDiscogs: DiscogsEsito? { edizione.flatMap { discogs[$0.id] } }
    /// Prezzo Discogs sempre Near Mint: valore di un disco in ottime condizioni, qualunque sia la condizione della copia
    private var prezzoDiscogsScelto: (prezzo: Int, condizione: String)? { esitoDiscogs?.prezzo(per: "Near Mint") }

    /// La prima volta (o se Discogs la rifiuta) chiede la chiave personale Discogs.
    /// La prima volta (o se Discogs rifiuta l'accesso) propone "Collega il tuo account Discogs".
    private func chiaveDiscogs(_ esito: DiscogsEsito) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Prezzo Discogs:").bold()
                + Text(" " + (esito.errore == "manca_chiave"
                              ? "collega il tuo account Discogs (solo la prima volta)." : (esito.messaggio ?? "")))
            Button(collegando ? "Apro Discogs…" : "Collega il tuo account Discogs") { Task { await collegaDiscogs() } }
                .buttonStyle(.borderedProminent)
                .tint(Color.vinile)
                .disabled(collegando)
            Text("Si apre Discogs: accedi con il tuo account (la password la vede solo Discogs) e premi **Authorize**. Poi, se non l'hai già fatto, in [Seller Settings](https://www.discogs.com/settings/seller) scegli la valuta **EUR**: senza, Discogs non dà i prezzi suggeriti (non devi vendere nulla).")
                .font(.caption).foregroundStyle(.secondary)
            DisclosureGroup("Oppure usa una chiave personale Discogs") {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Su [Settings → Developers](https://www.discogs.com/settings/developers) premi **Generate new token**, copia la chiave e incollala qui.")
                        .font(.caption).foregroundStyle(.secondary)
                    HStack {
                        SecureField("Incolla qui la chiave Discogs", text: $chiave)
                            .textFieldStyle(.roundedBorder)
                            .onSubmit { Task { await salvaChiave() } }
                        Button(salvandoChiave ? "Salvo…" : "Salva chiave") { Task { await salvaChiave() } }
                            .disabled(chiave.trimmingCharacters(in: .whitespaces).isEmpty || salvandoChiave)
                    }
                }
                .padding(.top, 4)
            }
            .font(.caption)
        }
        .font(.callout)
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 8).stroke(Color.secondary.opacity(0.4), style: StrokeStyle(lineWidth: 1, dash: [4])))
    }

    /// "Collega Discogs": accesso ufficiale su discogs.com (OAuth) in una finestra di sistema;
    /// al ritorno (libreriamusicale://discogs?…) ricalcola il prezzo.
    private func collegaDiscogs() async {
        collegando = true; defer { collegando = false }
        struct Inizia: Encodable { let azione = "inizia"; let ritorno = "libreriamusicale://discogs" }
        struct Risposta: Decodable { let url: String?; let messaggio: String? }
        do {
            let r: Risposta = try await supabase.functions.invoke("discogs-collega", options: FunctionInvokeOptions(body: Inizia()))
            guard let s = r.url, let url = URL(string: s) else {
                avvisoDiscogs(r.messaggio ?? "Discogs non risponde: riprova tra poco."); return
            }
            let ritorno = try await webAuthenticationSession.authenticate(using: url, callbackURLScheme: "libreriamusicale")
            let esito = URLComponents(url: ritorno, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "discogs" }?.value
            guard esito == "ok" else {
                avvisoDiscogs(esito == "annullato" ? "Collegamento a Discogs annullato." : "Collegamento a Discogs non riuscito: riprova.")
                return
            }
            discogs = discogs.filter { $0.value.prezzo != nil }   // ricalcola subito il prezzo
            if let e = edizione { await caricaDiscogs(e) }
        } catch {
            // Finestra chiusa senza completare: nessun messaggio
            if (error as? ASWebAuthenticationSessionError)?.code != .canceledLogin {
                avvisoDiscogs("Collegamento a Discogs non riuscito: riprova.")
            }
        }
    }

    private func avvisoDiscogs(_ testo: String) {
        guard let e = edizione else { return }
        // "chiave_non_valida" mostra il messaggio e lascia il pulsante per riprovare
        discogs[e.id] = DiscogsEsito(prezzo: nil, url: nil, messaggio: testo, errore: "chiave_non_valida")
    }

    private func salvaChiave() async {
        let v = chiave.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !v.isEmpty else { return }
        salvandoChiave = true; defer { salvandoChiave = false }
        do {
            try await Discogs.salvaChiave(v)
            chiave = ""
            discogs = discogs.filter { $0.value.prezzo != nil }   // riprova subito con la chiave nuova
            if let e = edizione { await caricaDiscogs(e) }
        } catch {
            discogs[edizione?.id ?? ""] = DiscogsEsito(prezzo: nil, url: nil,
                                                      messaggio: "Non sono riuscito a salvare la chiave.", errore: "chiave_non_valida")
        }
    }

    private func caricaDiscogs(_ e: MBEdizione) async {
        guard discogs[e.id] == nil, !discogsInCorso.contains(e.id) else { return }
        discogsInCorso.insert(e.id)
        let esito = await Discogs.prezzo(e, condizione: "Near Mint")
        discogs[e.id] = esito
        discogsInCorso.remove(e.id)
        // Spunta il prezzo solo se il campo è vuoto (le altre spunte restano come le hai lasciate)
        if edizione == e, let p = esito.prezzo, spunte[.prezzoDiscogs] == nil {
            let ora = CampoWeb.prezzoDiscogs.valore(in: disco)
            spunte[.prezzoDiscogs] = ora.isEmpty && ora != String(p)
        }
    }

    /// Spuntati i campi vuoti (o che cambiano solo maiuscole/accenti); gli altri si spuntano per sovrascriverli.
    private func aggiornaSpunte() {
        var s: [CampoWeb: Bool] = [:]
        for (campo, v) in valori {
            let ora = campo.valore(in: disco)
            s[campo] = ora != v && (ora.isEmpty || WebTesto.norm(ora) == WebTesto.norm(v) || (campo == .formato && nuovo))
        }
        spunte = s
    }

    private func avvia() async {
        guard !disco.artista.isEmpty || !disco.titolo.isEmpty else {
            msgItunes = "Scrivi prima artista e titolo dell'album."; msgMB = nil; return
        }
        cercaEdizioni(artista: disco.artista, titolo: disco.titolo)
        do {
            album = try await Itunes.cercaAlbum(artista: disco.artista, titolo: disco.titolo)
            msgItunes = album.isEmpty ? "Nessuna copertina su iTunes: puoi usare quella di un'edizione MusicBrainz qui sotto." : "Scegli la copertina:"
        } catch {
            msgItunes = "iTunes non risponde. Controlla la connessione e riprova."
        }
    }

    private func cercaEdizioni(artista: String, titolo: String) {
        ricercaMB?.cancel()
        edizioni = []; edizione = nil; aggiornaSpunte(); riprovaMB = nil
        msgMB = "Cerco le edizioni su MusicBrainz…"
        ricercaMB = Task {
            do {
                let r = try await MusicBrainz.cercaEdizioni(artista: artista, titolo: titolo)
                guard !Task.isCancelled else { return }
                edizioni = r
                msgMB = r.isEmpty ? "Nessuna edizione trovata su MusicBrainz." : "Scegli la tua edizione (facoltativo):"
            } catch {
                guard !Task.isCancelled else { return }
                msgMB = "MusicBrainz non risponde (è spesso occupato)."
                riprovaMB = (artista, titolo)
            }
        }
    }

    private func scegliAlbum(_ a: ItunesAlbum) async {
        scaricando = a.id; defer { scaricando = nil }
        do {
            onCover(try await scaricaCopertina(a.artwork(1000)))
            albumScelto = a
            msgItunes = "✓ Copertina impostata. Puoi sceglierne un'altra."
            // Cerca le edizioni dell'album scelto (titolo e artista come su iTunes)
            cercaEdizioni(artista: a.artistName, titolo: WebTesto.titoloPulito(a.collectionName))
        } catch {
            msgItunes = "Non sono riuscito a scaricare la copertina. Riprova."
        }
    }

    private func applica() async {
        let scelti = valori.filter { spunte[$0.key] == true }
        if let e = edizione, albumScelto == nil, copertinaEdizione {
            applicando = true
            if let jpg = try? await scaricaCopertina(e.copertina) { onCover(jpg) }
            applicando = false
        }
        onApply(scelti, edizione?.asin)
        dismiss()
    }
}

// MARK: Tabella tracce (N. · Titolo · Durata)

struct TabellaTracce: View {
    let tracce: [Traccia]
    /// Se c'è, ogni riga ha il pulsante ▶ per ascoltare la canzone
    var onPlay: ((Traccia) -> Void)? = nil

    var body: some View {
        Grid(alignment: .leading, horizontalSpacing: 14, verticalSpacing: 6) {
            GridRow {
                if onPlay != nil { Text("") }
                Text("N.").foregroundStyle(.secondary)
                Text("Titolo").foregroundStyle(.secondary)
                Text("Durata").foregroundStyle(.secondary).gridColumnAlignment(.trailing)
            }
            .font(.caption.weight(.semibold))
            Divider()
            ForEach(Array(tracce.enumerated()), id: \.offset) { _, t in
                GridRow {
                    if let onPlay {
                        Button { onPlay(t) } label: { Image(systemName: "play.circle.fill").imageScale(.large) }
                            .buttonStyle(.borderless)
                            .foregroundStyle(Color.vinile)
                            .help("Ascolta “\(t.titolo)”")
                            .accessibilityLabel("Ascolta \(t.titolo)")
                    }
                    Text(t.n).foregroundStyle(.secondary).monospacedDigit()
                    Text(t.titolo).frame(maxWidth: .infinity, alignment: .leading)
                    Text(TracceTesto.durata(t.durata)).monospacedDigit()
                }
            }
            let tot = TracceTesto.totale(tracce)
            if tot > 0 {
                Divider()
                GridRow {
                    if onPlay != nil { Text("") }
                    Text("")
                    Text("Durata totale").bold()
                    Text(TracceTesto.durata(tot)).bold().monospacedDigit()
                }
            }
        }
    }
}

// MARK: Ascolta (streaming)

/// Servizi di streaming: Apple Music apre l'album o la canzone esatti (cercati con iTunes),
/// gli altri la pagina di ricerca del servizio.
enum Streaming: String, CaseIterable, Identifiable {
    case spotify, apple, youtube, tidal, qobuz, amazon
    var id: String { rawValue }

    var nome: String {
        switch self {
        case .spotify: "Spotify"
        case .apple: "Apple Music"
        case .youtube: "YouTube Music"
        case .tidal: "Tidal"
        case .qobuz: "Qobuz"
        case .amazon: "Amazon Music"
        }
    }

    func ricerca(_ q: String) -> URL? {
        let e = q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed.subtracting(CharacterSet(charactersIn: "&+=?/#"))) ?? q
        switch self {
        case .spotify: return URL(string: "https://open.spotify.com/search/\(e)")
        case .apple: return URL(string: "https://music.apple.com/it/search?term=\(e)")
        case .youtube: return URL(string: "https://music.youtube.com/search?q=\(e)")
        case .tidal: return URL(string: "https://listen.tidal.com/search?q=\(e)")
        case .qobuz: return URL(string: "https://play.qobuz.com/search?q=\(e)")
        case .amazon: return URL(string: "https://music.amazon.it/search/\(e)")
        }
    }

    /// Apre l'album (traccia nil) o una sua canzone nel servizio scelto
    @MainActor
    static func apri(_ d: Disco, traccia: Traccia?, servizio: String, openURL: OpenURLAction) async {
        let s = Streaming(rawValue: servizio) ?? .spotify
        if s == .spotify { await SpotifyConto.shared.ascolta(d, traccia: traccia, openURL: openURL); return }
        if let u = await s.link(artista: d.artista, album: d.titolo, canzone: traccia?.titolo) { openURL(u) }
    }

    /// Indirizzo da aprire per l'album (traccia nil) o per una canzone del disco.
    func link(artista: String, album: String, canzone: String?) async -> URL? {
        let titolo = WebTesto.titoloPulito(album).isEmpty ? album : WebTesto.titoloPulito(album)
        if self == .apple, let u = await Self.linkAppleMusic(artista: artista, album: titolo, canzone: canzone) { return u }
        return ricerca("\(artista) \(canzone ?? titolo)")
    }

    private static func linkAppleMusic(artista: String, album: String, canzone: String?) async -> URL? {
        struct Voce: Decodable {
            let artistName: String?
            let collectionName: String?
            let trackName: String?
            let collectionViewUrl: String?
            let trackViewUrl: String?
        }
        struct Risposta: Decodable { let results: [Voce] }
        let a = WebTesto.norm(artista), t = WebTesto.norm(canzone ?? album), al = WebTesto.norm(album)
        for paese in ["it", "us"] {
            var c = URLComponents(string: "https://itunes.apple.com/search")!
            c.queryItems = [.init(name: "entity", value: canzone == nil ? "album" : "song"), .init(name: "limit", value: "25"),
                            .init(name: "country", value: paese), .init(name: "term", value: "\(artista) \(canzone ?? album)")]
            guard let r = try? await URLSession.shared.data(from: c.url!),
                  let ris = try? JSONDecoder().decode(Risposta.self, from: r.0).results else { continue }
            func punti(_ x: Voce) -> Int {
                let nome = WebTesto.norm(canzone == nil ? WebTesto.titoloPulito(x.collectionName ?? "") : (x.trackName ?? ""))
                var p = WebTesto.norm(x.artistName ?? "").contains(a) ? 2 : 0
                p += nome == t ? 3 : (nome.contains(t) ? 1 : 0)
                if canzone != nil, WebTesto.norm(WebTesto.titoloPulito(x.collectionName ?? "")) == al { p += 1 }
                return p
            }
            let migliori = ris.filter { punti($0) >= 4 }.sorted { punti($0) > punti($1) }
            if let m = migliori.first, let u = URL(string: (canzone == nil ? m.collectionViewUrl : m.trackViewUrl) ?? "") { return u }
        }
        return nil
    }
}

/// Pulsante "▶ Ascolta" con la scelta del servizio (ricordata).
struct AscoltaDisco: View {
    let disco: Disco
    @AppStorage("streaming") private var servizio = Streaming.spotify.rawValue
    @Environment(\.openURL) private var openURL

    var body: some View {
        HStack(spacing: 8) {
            Button {
                Task { await ascolta(nil) }
            } label: {
                Label("Ascolta su \((Streaming(rawValue: servizio) ?? .spotify).nome)", systemImage: "play.fill")
            }
            .buttonStyle(.borderedProminent)
            .tint(Color.vinile)
        }
    }

    func ascolta(_ t: Traccia?) async {
        await Streaming.apri(disco, traccia: t, servizio: servizio, openURL: openURL)
    }
}

/// Sotto "▶ Ascolta" nella scheda del disco: l'ultimo messaggio di Spotify; prepara album e tracce prima del clic.
struct SpotifyInfo: View {
    let disco: Disco
    @AppStorage("streaming") private var servizio = Streaming.spotify.rawValue
    @State private var conto = SpotifyConto.shared

    var body: some View {
        if servizio == Streaming.spotify.rawValue {
            Group {
                if let m = conto.messaggio {
                    Text(m).font(.callout).foregroundStyle(.secondary)
                }
            }
            .task(id: disco.id) {
                conto.messaggio = nil
                await conto.carica()
                _ = await conto.link(disco)   // pronto prima del clic
            }
        }
    }
}

/// In alto, accanto a "Prezzo collezione": servizio di streaming scelto (ricordato) e "Collega Spotify".
struct ServizioStreaming: View {
    @AppStorage("streaming") private var servizio = Streaming.spotify.rawValue
    @State private var conto = SpotifyConto.shared
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession

    var body: some View {
        VStack(alignment: .center, spacing: 4) {
            Text("Ascolta su")
                .font(.headline)
                .foregroundStyle(Color.vinile)
            if servizio == Streaming.spotify.rawValue {
                Group {
                    if conto.utente != nil {
                        HStack(spacing: 4) {
                            Text("● Collegato").foregroundStyle(.teal)
                                .help("▶ fa partire la musica dove Spotify è aperto")
                            Text("·").foregroundStyle(.secondary)
                            Button("Scollega") { Task { await conto.scollega() } }.buttonStyle(.borderless)
                        }
                    } else if conto.caricato {
                        Button("Collega Spotify") { Task { await conto.collega(webAuthenticationSession) } }
                            .buttonStyle(.borderless)
                            .help("Con Spotify Premium ▶ fa partire la musica direttamente")
                    }
                }
                .font(.subheadline.weight(.semibold))
            }
            Picker("Ascolta su", selection: $servizio) {
                ForEach(Streaming.allCases) { Text($0.nome).tag($0.rawValue) }
            }
            .labelsHidden()
            .pickerStyle(.menu)
            .fixedSize()
        }
        .task { await conto.carica() }
    }
}

/// Spotify: album e tracce esatti, apertura nell'app e riproduzione con "Collega Spotify" (Premium).
@MainActor @Observable
final class SpotifyConto {
    static let shared = SpotifyConto()
    var utente: String?
    var caricato = false
    var messaggio: String?

    struct Voce: Decodable { let url: String; let uri: String }
    struct Link: Decodable { let album: Voce?; let tracce: [Voce?]? }
    private var cache: [String: Link] = [:]

    func carica() async {
        guard !caricato else { return }
        struct Riga: Decodable { let spotify_utente: String? }
        let righe: [Riga]? = try? await supabase.from("impostazioni").select("spotify_utente").execute().value
        utente = righe?.first?.spotify_utente
        caricato = true
    }

    func link(_ d: Disco) async -> Link? {
        let tracce = (d.tracce ?? []).map(\.titolo)
        let chiave = ([d.id?.uuidString ?? "", d.artista, d.titolo] + tracce).joined(separator: "|")
        if let l = cache[chiave] { return l }
        struct Cerca: Encodable { let azione = "cerca"; let artista, album: String; let tracce: [String] }
        let pulito = WebTesto.titoloPulito(d.titolo)
        let r: Link? = try? await supabase.functions.invoke("spotify-link", options: FunctionInvokeOptions(
            body: Cerca(artista: d.artista, album: pulito.isEmpty ? d.titolo : pulito, tracce: tracce)))
        if let r { cache[chiave] = r }
        return r
    }

    func ascolta(_ d: Disco, traccia: Traccia?, openURL: OpenURLAction) async {
        messaggio = nil
        let l = await link(d)
        let i = traccia.flatMap { t in (d.tracce ?? []).firstIndex(of: t) }
        let tr = i.flatMap { l?.tracce?.indices.contains($0) == true ? l?.tracce?[$0] : nil }
        // 1) Account collegato: fa partire l'album dall'inizio, o dalla traccia scelta
        await carica()
        if utente != nil, l?.album != nil || tr != nil {
            struct Riproduci: Encodable { let azione = "riproduci"; let uri: String; let traccia: String? }
            struct Esito: Decodable { let ok: Bool?; let dispositivo: String?; let errore: String?; let messaggio: String? }
            let corpo = l?.album.map { Riproduci(uri: $0.uri, traccia: tr?.uri) } ?? Riproduci(uri: tr!.uri, traccia: nil)
            var e: Esito? = try? await supabase.functions.invoke("spotify-link", options: FunctionInvokeOptions(body: corpo))
            // Nessun dispositivo attivo: apro l'app Spotify sull'album e riprovo finché si collega (10 volte, ogni 1,5 s)
            if e?.errore == "nessun_dispositivo", let v = l?.album ?? tr, let app = URL(string: v.uri) {
                messaggio = "Apro Spotify…"
                openURL(app)
                for _ in 0..<10 {
                    try? await Task.sleep(for: .milliseconds(1500))
                    e = try? await supabase.functions.invoke("spotify-link", options: FunctionInvokeOptions(body: corpo))
                    if e?.ok == true || e?.errore != "nessun_dispositivo" { break }
                }
                if e?.ok == true { messaggio = "▶ In riproduzione" + (e?.dispositivo.map { " su \($0)" } ?? ""); return }
            }
            if e?.ok == true {
                messaggio = "▶ In riproduzione" + (e?.dispositivo.map { " su \($0)" } ?? "")
                // Mostra anche l'album nell'app Spotify, con la traccia in riproduzione evidenziata
                if let v = l?.album ?? tr, let app = URL(string: v.uri) {
                    try? await Task.sleep(for: .milliseconds(300))
                    openURL(app)
                }
                return
            }
            if e?.errore == "non_collegato" { utente = nil }
            messaggio = e?.messaggio
        }
        // 2) Apre l'app Spotify sulla pagina dell'album (o del brano); se non c'è, il sito
        if let v = traccia == nil ? l?.album : tr, let app = URL(string: v.uri) {
            let web = URL(string: v.url)
            openURL(app) { aperto in if !aperto, let web { openURL(web) } }
            return
        }
        // 3) Non trovato: ricerca su Spotify
        let pulito = WebTesto.titoloPulito(d.titolo)
        if let u = Streaming.spotify.ricerca("\(d.artista) \(traccia?.titolo ?? (pulito.isEmpty ? d.titolo : pulito))") { openURL(u) }
    }

    func collega(_ sessione: WebAuthenticationSession) async {
        struct Inizia: Encodable { let azione = "inizia"; let ritorno = "libreriamusicale://spotify" }
        struct Risposta: Decodable { let url: String?; let messaggio: String? }
        do {
            let r: Risposta = try await supabase.functions.invoke("spotify-collega", options: FunctionInvokeOptions(body: Inizia()))
            guard let s = r.url, let url = URL(string: s) else { messaggio = r.messaggio ?? "Spotify non risponde: riprova tra poco."; return }
            let ritorno = try await sessione.authenticate(using: url, callbackURLScheme: "libreriamusicale")
            let q = URLComponents(url: ritorno, resolvingAgainstBaseURL: false)?.queryItems
            let esito = q?.first { $0.name == "spotify" }?.value
            if esito == "ok" {
                let u = q?.first { $0.name == "utente" }?.value ?? ""
                utente = u.isEmpty ? "collegato" : u
                messaggio = "Spotify collegato."
            } else {
                messaggio = esito == "annullato" ? "Collegamento a Spotify annullato." : "Collegamento a Spotify non riuscito: riprova."
            }
        } catch {
            if (error as? ASWebAuthenticationSessionError)?.code != .canceledLogin {
                messaggio = "Collegamento a Spotify non riuscito: riprova."
            }
        }
    }

    func scollega() async {
        struct Scollega: Encodable { let azione = "scollega" }
        struct Ok: Decodable { let ok: Bool? }
        let _: Ok? = try? await supabase.functions.invoke("spotify-collega", options: FunctionInvokeOptions(body: Scollega()))
        utente = nil
        messaggio = "Spotify scollegato."
    }
}
