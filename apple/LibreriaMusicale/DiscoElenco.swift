import SwiftUI

// Vista "Elenco" dei dischi, con i dati sempre in quest'ordine:
// copertina → artista → album → anno → altri dati → note.

enum Fmt {
    static func prezzo(_ v: Double?) -> String {
        v.map { $0.formatted(.currency(code: "EUR").locale(Locale(identifier: "it_IT"))) } ?? ""
    }
    static func data(_ s: String?) -> String {
        DateText.date(s).map { $0.formatted(.dateTime.day().month(.twoDigits).year().locale(Locale(identifier: "it_IT"))) } ?? ""
    }
}

/// Mac e iPad: una riga per disco, colonne come la web app. Scorre di lato se lo spazio non basta.
struct DiscoTabella: View {
    @Environment(Store.self) private var store
    let dischi: [Disco]
    var vuoto = ""
    let apri: (Disco) -> Void

    init(dischi: [Disco], vuoto: String = "", apri: @escaping (Disco) -> Void) {
        self.dischi = dischi
        self.vuoto = vuoto
        self.apri = apri
    }

    private struct Colonna {
        let titolo: String
        let larghezza: CGFloat
        var destra = false
        var nota = false          // testo su più righe, in grigio
        let valore: (Disco) -> String
    }

    private let colonne: [Colonna] = [
        Colonna(titolo: "Artista", larghezza: 170) { $0.artista },
        Colonna(titolo: "Album", larghezza: 230) { $0.titolo },
        Colonna(titolo: "Anno", larghezza: 58) { $0.anno.map { String($0) } ?? "" },
        Colonna(titolo: "Genere", larghezza: 140) { $0.genere ?? "" },
        Colonna(titolo: "Formato", larghezza: 96) { $0.formato },
        Colonna(titolo: "Edizione", larghezza: 170) { $0.stampa ?? "" },
        Colonna(titolo: "Etichetta", larghezza: 130) { $0.etichetta ?? "" },
        Colonna(titolo: "Stato", larghezza: 96) { $0.stato },
        Colonna(titolo: "Nuovo/Usato", larghezza: 122) { $0.statoAcquisto ?? "" },
        Colonna(titolo: "Condizioni", larghezza: 112) { $0.condizioni ?? "" },
        Colonna(titolo: "Acquistato il", larghezza: 124) { Fmt.data($0.dataAcquisto) },
        Colonna(titolo: "Prezzo acquisto", larghezza: 102, destra: true) { Fmt.prezzo($0.prezzo) },
        Colonna(titolo: "Prezzo\nRiferimento\nAmazon", larghezza: 112, destra: true) { Fmt.prezzo($0.prezzoAmazon) },
        Colonna(titolo: "Prezzo\nStimato\nDiscogs", larghezza: 112, destra: true) { Fmt.prezzo($0.prezzoDiscogs) },
        Colonna(titolo: "Luogo\nAcquisto", larghezza: 260, nota: true) { $0.note ?? "" },
        Colonna(titolo: "N. catalogo", larghezza: 120) { $0.numeroCatalogo ?? "" },
        Colonna(titolo: "Posizione", larghezza: 170) { $0.posizione ?? "" },
        Colonna(titolo: "Note", larghezza: 260, nota: true) { $0.annotazioni ?? "" },
    ]
    private let larghezzaCopertina: CGFloat = 52
    /// copertina + pulsante ▶ (per i dischi con le tracce)
    private var larghezzaCella: CGFloat { larghezzaCopertina + 8 + PlayDisco.lato }
    #if os(macOS)
    private static let fontTitoli = Font.system(size: 16, weight: .semibold)
    #else
    private static let fontTitoli = Font.headline
    #endif
    private var larghezzaTotale: CGFloat {
        larghezzaCella + colonne.reduce(0) { $0 + $1.larghezza } + 12 * CGFloat(colonne.count)
    }

    var body: some View {
        // Scorre in verticale e di lato; l'intestazione delle colonne resta ferma in alto
        // (scorre di lato insieme ai dati, così i titoli restano allineati alle colonne).
        ScrollView([.horizontal, .vertical]) {
            LazyVStack(alignment: .leading, spacing: 0, pinnedViews: [.sectionHeaders]) {
                Section {
                    ForEach(dischi) { d in
                        Button { apri(d) } label: { riga(d) }
                            .buttonStyle(.plain)
                        Divider()
                    }
                    if dischi.isEmpty {
                        Text(vuoto)
                            .foregroundStyle(.secondary)
                            .padding(.vertical, 40)
                            .frame(width: larghezzaTotale)
                    }
                } header: {
                    intestazione
                }
            }
            .padding(.horizontal)
        }
    }

    private var intestazione: some View {
        HStack(alignment: .bottom, spacing: 12) {
            Color.clear.frame(width: larghezzaCella, height: 1)
            ForEach(colonne, id: \.titolo) { c in
                Text(c.titolo)
                    .lineLimit(3)               // i titoli con "\n" vanno su più righe
                    .multilineTextAlignment(c.destra ? .trailing : .leading)
                    .minimumScaleFactor(0.85)
                    .frame(width: c.larghezza, alignment: c.destra ? .trailing : .leading)
            }
        }
        .font(Self.fontTitoli)              // più grande dei dati (.callout)
        .foregroundStyle(Color.vinile)
        .padding(.vertical, 8)
        .background {
            // fondo pieno, così le righe che scorrono sotto non si vedono attraverso
            Rectangle().fill(.background)
                .overlay(Rectangle().fill(.bar))
                .overlay(alignment: .bottom) { Divider() }
                .padding(.horizontal, -16)
        }
    }

    private func riga(_ d: Disco) -> some View {
        HStack(spacing: 12) {
            HStack(spacing: 8) {
                Cover(url: d.copertinaPath.flatMap { store.coverURLs[$0] }, seed: d.artista + d.titolo)
                    .frame(width: larghezzaCopertina)
                PlayDisco(disco: d)
            }
            .frame(width: larghezzaCella, alignment: .leading)
            ForEach(colonne.indices, id: \.self) { i in
                let c = colonne[i]
                Text(c.valore(d))
                    .fontWeight(i == 0 ? .semibold : .regular)
                    .foregroundStyle(c.nota ? HierarchicalShapeStyle.secondary : HierarchicalShapeStyle.primary)
                    .monospacedDigit()
                    .lineLimit(c.nota ? 3 : 1)
                    .frame(width: c.larghezza, alignment: c.destra ? .trailing : .leading)
            }
        }
        .font(.callout)
        .padding(.vertical, 6)
        .contentShape(Rectangle())
    }
}

/// iPhone: lo schermo è stretto, quindi ogni disco va su più righe nello stesso ordine.
struct DiscoElencoCompatto: View {
    @Environment(Store.self) private var store
    let dischi: [Disco]
    let apri: (Disco) -> Void

    var body: some View {
        LazyVStack(alignment: .leading, spacing: 0) {
            ForEach(dischi) { d in
                Button { apri(d) } label: { riga(d) }
                    .buttonStyle(.plain)
                Divider().padding(.leading, 84)
            }
        }
        .padding(.horizontal)
    }

    private func riga(_ d: Disco) -> some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(spacing: 6) {
                Cover(url: d.copertinaPath.flatMap { store.coverURLs[$0] }, seed: d.artista + d.titolo)
                    .frame(width: 64)
                PlayDisco(disco: d)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(d.artista).font(.headline)
                Text([d.titolo, d.anno.map { String($0) }, d.genere].compactMap { $0 }.joined(separator: " · "))
                    .font(.subheadline)
                let altri = [d.formato, d.stampa, d.etichetta, d.stato, d.statoAcquisto, d.condizioni, Fmt.data(d.dataAcquisto),
                             Fmt.prezzo(d.prezzo)]
                    .compactMap { $0 }.filter { !$0.isEmpty }
                Text(altri.joined(separator: " · "))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                if let note = d.note, !note.isEmpty {
                    Text(note)
                        .font(.caption)
                        .italic()
                        .padding(.top, 2)
                }
                if let a = d.annotazioni, !a.isEmpty {
                    Text(a).font(.caption).foregroundStyle(.secondary)
                }
                let dove = [d.posizione, d.numeroCatalogo].compactMap { $0 }.filter { !$0.isEmpty }
                if !dove.isEmpty {
                    Text(dove.joined(separator: " · "))
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 10)
        .contentShape(Rectangle())
    }
}


/// "Prezzo collezione": titolo comune e sotto tre caselle (Acquistato, Amazon, Discogs).
/// Sommano i prezzi dei dischi passati (quelli filtrati); un prezzo mancante vale zero.
struct TotaliCollezione: View {
    let dischi: [Disco]
    var compatto = false

    private func somma(_ k: KeyPath<Disco, Double?>) -> Double {
        dischi.reduce(0) { $0 + ($1[keyPath: k] ?? 0) }
    }

    var body: some View {
        let caselle = [("Acquistato", somma(\.prezzo)), ("Amazon", somma(\.prezzoAmazon)), ("Discogs", somma(\.prezzoDiscogs))]
        let gruppo = VStack(alignment: .center, spacing: 4) {
            Text("Prezzo collezione")               // centrato sopra le tre caselle
                .font(.headline)
                .foregroundStyle(Color.vinile)
            HStack(spacing: 8) {
                ForEach(caselle, id: \.0) { c in
                    VStack(alignment: .center, spacing: 3) {   // scritta centrata sulla casella
                        Text(c.0)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Color.vinile)
                        Text(Fmt.prezzo(c.1))
                            .font(.callout.weight(.semibold).monospacedDigit())
                            .lineLimit(1)
                            .minimumScaleFactor(0.8)
                            .frame(maxWidth: .infinity, alignment: .trailing)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 6)
                            .background(.background, in: RoundedRectangle(cornerRadius: 8))
                            .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.secondary.opacity(0.3)))
                    }
                    .frame(width: compatto ? nil : 130)
                    .frame(maxWidth: compatto ? .infinity : nil)
                }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Prezzo collezione")
        // "Ascolta su" a sinistra di "Prezzo collezione" (su iPhone uno sopra l'altro)
        Group {
            if compatto {
                VStack(spacing: 8) { ServizioStreaming(); gruppo }
            } else {
                HStack(alignment: .bottom, spacing: 20) {
                    Spacer(minLength: 0)
                    ServizioStreaming()
                    gruppo
                }
            }
        }
        .padding(.horizontal)
        .padding(.vertical, 8)
        .background(.bar)
    }
}

/// Pulsante ▶ tondo per far partire il disco dall'elenco o dalla griglia (solo se ha l'elenco delle tracce).
struct PlayDisco: View {
    static let lato: CGFloat = 30
    let disco: Disco
    @AppStorage("streaming") private var servizio = Streaming.spotify.rawValue
    @Environment(\.openURL) private var openURL

    var body: some View {
        if let t = disco.tracce, !t.isEmpty {
            Button {
                Task { await Streaming.apri(disco, traccia: nil, servizio: servizio, openURL: openURL) }
            } label: {
                Image(systemName: "play.fill")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(.white)
                    .offset(x: 1)
                    .frame(width: Self.lato, height: Self.lato)
                    .background(Color.vinile, in: Circle())
                    .shadow(color: .black.opacity(0.25), radius: 1.5, y: 1)
            }
            .buttonStyle(.borderless)
            .help("Ascolta su \((Streaming(rawValue: servizio) ?? .spotify).nome)")
            .accessibilityLabel("Ascolta \(disco.titolo)")
        }
    }
}
