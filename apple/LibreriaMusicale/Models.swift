import Foundation

enum Formato: String, CaseIterable, Identifiable {
    case lp = "Vinile LP", sette = "Vinile 7\"", dodici = "Vinile 12\"", cd = "CD",
         cassetta = "Cassetta", box = "Box set", altro = "Altro"
    var id: String { rawValue }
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
    var createdAt: String?

    enum CodingKeys: String, CodingKey {
        case id, artista, titolo, anno, formato, etichetta, genere, condizioni, posizione, prezzo, note, stato, annotazioni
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
