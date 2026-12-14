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
    let apri: (Disco) -> Void

    init(dischi: [Disco], apri: @escaping (Disco) -> Void) {
        self.dischi = dischi
        self.apri = apri
    }

    private struct Colonna {
        let titolo: String
        let larghezza: CGFloat
        var destra = false
        let valore: (Disco) -> String
    }

    private let colonne: [Colonna] = [
        Colonna(titolo: "Artista", larghezza: 170) { $0.artista },
        Colonna(titolo: "Album", larghezza: 230) { $0.titolo },
        Colonna(titolo: "Anno", larghezza: 54) { $0.anno.map { String($0) } ?? "" },
        Colonna(titolo: "Genere", larghezza: 140) { $0.genere ?? "" },
        Colonna(titolo: "Formato", larghezza: 96) { $0.formato },
        Colonna(titolo: "Etichetta", larghezza: 130) { $0.etichetta ?? "" },
        Colonna(titolo: "Condizioni", larghezza: 96) { $0.condizioni ?? "" },
        Colonna(titolo: "N. catalogo", larghezza: 110) { $0.numeroCatalogo ?? "" },
        Colonna(titolo: "Posizione", larghezza: 170) { $0.posizione ?? "" },
        Colonna(titolo: "Prezzo", larghezza: 84, destra: true) { Fmt.prezzo($0.prezzo) },
        Colonna(titolo: "Acquistato il", larghezza: 110) { Fmt.data($0.dataAcquisto) },
        Colonna(titolo: "Nuovo/Usato", larghezza: 96) { $0.statoAcquisto ?? "" },
    ]
    private let larghezzaNote: CGFloat = 300
    private let larghezzaCopertina: CGFloat = 52

    var body: some View {
        ScrollView(.horizontal) {
            VStack(alignment: .leading, spacing: 0) {
                intestazione
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(dischi) { d in
                        Button { apri(d) } label: { riga(d) }
                            .buttonStyle(.plain)
                        Divider()
                    }
                }
            }
            .padding(.horizontal)
        }
    }

    private var intestazione: some View {
        HStack(spacing: 12) {
            Color.clear.frame(width: larghezzaCopertina, height: 1)
            ForEach(colonne, id: \.titolo) { c in
                Text(c.titolo)
                    .frame(width: c.larghezza, alignment: c.destra ? .trailing : .leading)
            }
            Text("Note").frame(width: larghezzaNote, alignment: .leading)
        }
        .font(.caption.weight(.semibold))
        .foregroundStyle(.secondary)
        .padding(.vertical, 8)
        .background(.bar)
        .clipShape(RoundedRectangle(cornerRadius: 6))
    }

    private func riga(_ d: Disco) -> some View {
        HStack(spacing: 12) {
            Cover(url: d.copertinaPath.flatMap { store.coverURLs[$0] }, seed: d.artista + d.titolo)
                .frame(width: larghezzaCopertina)
            ForEach(colonne.indices, id: \.self) { i in
                let c = colonne[i]
                Text(c.valore(d))
                    .fontWeight(i == 0 ? .semibold : .regular)
                    .monospacedDigit()
                    .lineLimit(1)
                    .frame(width: c.larghezza, alignment: c.destra ? .trailing : .leading)
            }
            Text(d.note ?? "")
                .foregroundStyle(.secondary)
                .lineLimit(3)
                .frame(width: larghezzaNote, alignment: .leading)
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
                let altri = [d.formato, d.etichetta, d.condizioni, d.numeroCatalogo, d.posizione,
                             Fmt.prezzo(d.prezzo), Fmt.data(d.dataAcquisto), d.statoAcquisto]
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
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 10)
        .contentShape(Rectangle())
    }
}
