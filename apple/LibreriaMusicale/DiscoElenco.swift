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
        Colonna(titolo: "Etichetta", larghezza: 130) { $0.etichetta ?? "" },
        Colonna(titolo: "Stato", larghezza: 96) { $0.stato },
        Colonna(titolo: "Nuovo/Usato", larghezza: 122) { $0.statoAcquisto ?? "" },
        Colonna(titolo: "Condizioni", larghezza: 112) { $0.condizioni ?? "" },
        Colonna(titolo: "Acquistato il", larghezza: 124) { Fmt.data($0.dataAcquisto) },
        Colonna(titolo: "Prezzo acquisto", larghezza: 110, destra: true) { Fmt.prezzo($0.prezzo) },
        Colonna(titolo: "Prezzo\nRiferimento\nAmazon", larghezza: 120, destra: true) { Fmt.prezzo($0.prezzoAmazon) },
        Colonna(titolo: "Prezzo\nStimato\nDiscogs", larghezza: 120, destra: true) { Fmt.prezzo($0.prezzoDiscogs) },
        Colonna(titolo: "Note", larghezza: 260, nota: true) { $0.note ?? "" },
        Colonna(titolo: "Posizione", larghezza: 170) { $0.posizione ?? "" },
        Colonna(titolo: "N. catalogo", larghezza: 120) { $0.numeroCatalogo ?? "" },
    ]
    private let larghezzaCopertina: CGFloat = 52
    #if os(macOS)
    private static let fontTitoli = Font.system(size: 16, weight: .semibold)
    #else
    private static let fontTitoli = Font.headline
    #endif
    private var larghezzaTotale: CGFloat {
        larghezzaCopertina + colonne.reduce(0) { $0 + $1.larghezza } + 12 * CGFloat(colonne.count)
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
            Color.clear.frame(width: larghezzaCopertina, height: 1)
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
            Cover(url: d.copertinaPath.flatMap { store.coverURLs[$0] }, seed: d.artista + d.titolo)
                .frame(width: larghezzaCopertina)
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
            Cover(url: d.copertinaPath.flatMap { store.coverURLs[$0] }, seed: d.artista + d.titolo)
                .frame(width: 64)
            VStack(alignment: .leading, spacing: 2) {
                Text(d.artista).font(.headline)
                Text([d.titolo, d.anno.map { String($0) }, d.genere].compactMap { $0 }.joined(separator: " · "))
                    .font(.subheadline)
                let altri = [d.formato, d.etichetta, d.stato, d.statoAcquisto, d.condizioni, Fmt.data(d.dataAcquisto),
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


/// Tre caselle "Prezzo collezione": Acquisto, Amazon e Discogs.
/// Sommano i prezzi dei dischi passati (quelli filtrati); un prezzo mancante vale zero.
struct TotaliCollezione: View {
    let dischi: [Disco]
    var compatto = false

    private func somma(_ k: KeyPath<Disco, Double?>) -> Double {
        dischi.reduce(0) { $0 + ($1[keyPath: k] ?? 0) }
    }

    var body: some View {
        let caselle = [("Acquisto", somma(\.prezzo)), ("Amazon", somma(\.prezzoAmazon)), ("Discogs", somma(\.prezzoDiscogs))]
        let layout = compatto ? AnyLayout(VStackLayout(spacing: 8)) : AnyLayout(HStackLayout(spacing: 12))
        layout {
            ForEach(caselle, id: \.0) { c in
                HStack(alignment: .center, spacing: 12) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text("Prezzo collezione").font(.caption.weight(.semibold))
                        Text(c.0).font(.callout.weight(.semibold))
                    }
                    .foregroundStyle(Color.vinile)
                    .lineLimit(1)
                    Spacer(minLength: 8)
                    Text(Fmt.prezzo(c.1))
                        .font(.title3.weight(.bold).monospacedDigit())
                        .lineLimit(1)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 9)
                .frame(maxWidth: compatto ? .infinity : 240)
                .background(Color.secondary.opacity(0.1), in: RoundedRectangle(cornerRadius: 10))
            }
            if !compatto { Spacer(minLength: 0) }
        }
        .padding(.horizontal)
        .padding(.vertical, 8)
        .background(.bar)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Prezzo collezione")
    }
}
