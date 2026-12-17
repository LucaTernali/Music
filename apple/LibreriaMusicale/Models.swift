import Foundation

enum Formato: String, CaseIterable, Identifiable {
    case lp = "Vinile LP", sette = "Vinile 7\"", dodici = "Vinile 12\"", cd = "CD",
         cassetta = "Cassetta", box = "Box set", digitale = "Digitale", streaming = "Streaming", altro = "Altro"
    var id: String { rawValue }

    /// Un disco può avere più formati: nel database sono separati da virgola ("Vinile LP, CD")
    static func elenco(_ s: String) -> [String] {
        s.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
    }
    /// Unisce i formati scelti nell'ordine dell'elenco
    static func unisci(_ scelti: Set<String>) -> String {
        allCases.map(\.rawValue).filter { scelti.contains($0) }.joined(separator: ", ")
    }
}

enum Condizioni: String, CaseIterable, Identifiable {
    case mint = "Mint", nearMint = "Near Mint", vgPlus = "VG+", vg = "VG",
         good = "Good", fair = "Fair", poor = "Poor"
    var id: String { rawValue }
}

enum StatoAcquisto: String, CaseIterable, Identifiable {
    case nuovo = "Nuovo", usato = "Usato"
    var id: String { rawValue }
}

/// In collezione, nella lista dei desideri o solo tenuto d'occhio
enum StatoDisco: String, CaseIterable, Identifiable {
    case acquistato = "Acquistato", desiderato = "Desiderato", osservato = "Osservato"
    var id: String { rawValue }
}

enum StatoBiglietto: String, CaseIterable, Identifiable {
    case daComprare = "Da comprare", acquistato = "Acquistato", nonServe = "Non serve"
    var id: String { rawValue }
}

// Le date arrivano dal database come testo "AAAA-MM-GG": le teniamo così
// e le convertiamo solo per mostrarle.
enum DateText {
    static let iso: DateFormatter = {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = .current
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()
    static func date(_ s: String?) -> Date? { s.flatMap { iso.date(from: $0) } }
    static func string(_ d: Date) -> String { iso.string(from: d) }
    static var today: String { string(Date()) }
}

struct Disco: Codable, Identifiable, Hashable {
    var id: UUID?
    var artista = ""
    var titolo = ""
    var anno: Int?
    var formato = Formato.lp.rawValue
    var stampa: String?        // es. "1ª stampa inglese (1973)", "Ristampa europea (2016)"
    var etichetta: String?
    var numeroCatalogo: String?
    var genere: String?
    var condizioni: String?
    var posizione: String?
    var prezzo: Double?
    var prezzoAmazon: Double?
    var prezzoDiscogs: Double?
    var dataAcquisto: String?
    var statoAcquisto: String?
    var stato = StatoDisco.acquistato.rawValue
    var copertinaPath: String?
    var note: String?          // nel database "note": è il Luogo acquisto
    var annotazioni: String?   // Note libere sul disco
    var tracce: [Traccia]?     // Lista tracce (numero, titolo, durata)
    var createdAt: String?

    enum CodingKeys: String, CodingKey {
        case id, artista, titolo, anno, formato, stampa, etichetta, genere, condizioni, posizione, prezzo, note, stato, annotazioni, tracce
        case numeroCatalogo = "numero_catalogo"
        case prezzoAmazon = "prezzo_amazon"
        case prezzoDiscogs = "prezzo_discogs"
        case dataAcquisto = "data_acquisto"
        case statoAcquisto = "stato_acquisto"
        case copertinaPath = "copertina_path"
        case createdAt = "created_at"
    }

    /// Scrive anche i campi vuoti come null, così una modifica può cancellarli.
    /// id / created_at non vengono mai inviati: li gestisce il database.
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(artista, forKey: .artista)
        try c.encode(titolo, forKey: .titolo)
        try c.encode(anno, forKey: .anno)
        try c.encode(formato, forKey: .formato)
        try c.encode(stampa.nilIfBlank, forKey: .stampa)
        try c.encode(etichetta.nilIfBlank, forKey: .etichetta)
        try c.encode(numeroCatalogo.nilIfBlank, forKey: .numeroCatalogo)
        try c.encode(genere.nilIfBlank, forKey: .genere)
        try c.encode(condizioni.nilIfBlank, forKey: .condizioni)
        try c.encode(posizione.nilIfBlank, forKey: .posizione)
        try c.encode(prezzo, forKey: .prezzo)
        try c.encode(prezzoAmazon, forKey: .prezzoAmazon)
        try c.encode(prezzoDiscogs, forKey: .prezzoDiscogs)
        try c.encode(dataAcquisto.nilIfBlank, forKey: .dataAcquisto)
        try c.encode(statoAcquisto.nilIfBlank, forKey: .statoAcquisto)
        try c.encode(stato, forKey: .stato)
        try c.encode(copertinaPath, forKey: .copertinaPath)
        try c.encode(note.nilIfBlank, forKey: .note)
        try c.encode(annotazioni.nilIfBlank, forKey: .annotazioni)
        try c.encode((tracce?.isEmpty ?? true) ? nil : tracce, forKey: .tracce)
    }
}

struct Concerto: Codable, Identifiable, Hashable {
    var id: UUID?
    var artista = ""
    var data = DateText.today
    var ora: String?          // "HH:mm:ss"
    var luogo: String?
    var citta: String?
    var biglietto = StatoBiglietto.daComprare.rawValue
    var prezzo: Double?
    var note: String?

    enum CodingKeys: String, CodingKey {
        case id, artista, data, ora, luogo, citta, biglietto, prezzo, note
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(artista, forKey: .artista)
        try c.encode(data, forKey: .data)
        try c.encode(ora.nilIfBlank, forKey: .ora)
        try c.encode(luogo.nilIfBlank, forKey: .luogo)
        try c.encode(citta.nilIfBlank, forKey: .citta)
        try c.encode(biglietto, forKey: .biglietto)
        try c.encode(prezzo, forKey: .prezzo)
        try c.encode(note.nilIfBlank, forKey: .note)
    }
}

extension Optional where Wrapped == String {
    var nilIfBlank: String? {
        guard let s = self?.trimmingCharacters(in: .whitespacesAndNewlines), !s.isEmpty else { return nil }
        return s
    }
}

// MARK: Tracce

/// Una traccia del disco: numero ("A1", "3", "1.05"), titolo e durata in secondi (facoltativa).
struct Traccia: Codable, Hashable {
    var n: String
    var titolo: String
    var durata: Int?
}

/// Tracce scritte come testo, una per riga: "A1 | Speak to Me | 1:08"
enum TracceTesto {
    static func durata(_ s: Int?) -> String {
        guard let s else { return "" }
        return s >= 3600 ? String(format: "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60) : String(format: "%d:%02d", s / 60, s % 60)
    }

    static func leggiDurata(_ t: String) -> Int? {
        let p = t.trimmingCharacters(in: .whitespaces).split(whereSeparator: { ":.'".contains($0) }).map { Int($0) }
        guard !p.isEmpty, p.count <= 3, p.allSatisfy({ $0 != nil }) else { return nil }
        return p.reduce(0) { $0 * 60 + $1! }
    }

    static func totale(_ tr: [Traccia]) -> Int { tr.reduce(0) { $0 + ($1.durata ?? 0) } }

    static func testo(_ tr: [Traccia]?) -> String {
        (tr ?? []).map { t in
            [t.n, t.titolo, durata(t.durata)].filter { !$0.isEmpty }.joined(separator: " | ")
        }.joined(separator: "\n")
    }

    static func leggi(_ testo: String) -> [Traccia]? {
        let righe = testo.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        let tr = righe.enumerated().map { (i, r) -> Traccia in
            var p = r.split(separator: "|", omittingEmptySubsequences: false).map { $0.trimmingCharacters(in: .whitespaces) }
            if p.count == 1 { p = [String(i + 1), p[0], ""] }
            else if p.count == 2 {
                let soloNumero = p[1].allSatisfy(\.isNumber)
                p = leggiDurata(p[1]) != nil && !soloNumero ? [String(i + 1), p[0], p[1]] : [p[0], p[1], ""]
            }
            let d = leggiDurata(p.dropFirst(2).joined(separator: ":"))
            return Traccia(n: p[0].isEmpty ? String(i + 1) : p[0], titolo: p[1], durata: d == 0 ? nil : d)
        }
        return tr.isEmpty ? nil : tr
    }
}
