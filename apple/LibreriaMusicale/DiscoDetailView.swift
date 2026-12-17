import SwiftUI

/// Scheda di un disco in sola lettura. Si entra in modifica solo con il pulsante "Modifica".
/// Legge il disco dallo Store, così dopo una modifica mostra subito i dati aggiornati.
struct DiscoDetailView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    let discoID: UUID?
    @State private var editing: Disco?
    @AppStorage("streaming") private var servizio = Streaming.spotify.rawValue
    @Environment(\.openURL) private var openURL

    init(discoID: UUID?) { self.discoID = discoID }

    private var disco: Disco? { store.dischi.first { $0.id == discoID } }

    var body: some View {
        NavigationStack {
            Group {
                if let d = disco {
                    ScrollView { contenuto(d).padding() }
                } else {
                    // Il disco è stato eliminato dalla modifica
                    Color.clear.onAppear { dismiss() }
                }
            }
            .navigationTitle(disco?.titolo ?? "")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Chiudi") { dismiss() } }
                ToolbarItem(placement: .primaryAction) {
                    Button("Modifica") { editing = disco }
                        .disabled(disco == nil)
                }
            }
            .sheet(item: $editing) { DiscoEditView(disco: $0) }
        }
        #if os(macOS)
        .frame(minWidth: 640, minHeight: 520)
        #endif
    }

    private struct Campo: Identifiable {
        let nome: String
        let valore: String?
        var id: String { nome }
    }

    private func contenuto(_ d: Disco) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .top, spacing: 28) {
                    copertina(d).frame(width: 280)
                    info(d).frame(minWidth: 300, alignment: .leading)
                }
                VStack(alignment: .leading, spacing: 20) {
                    copertina(d).frame(maxWidth: 280)
                    info(d)
                }
            }
            if let note = d.note, !note.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Luogo acquisto").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                    Text(note).textSelection(.enabled)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(14)
                .background(Color.secondary.opacity(0.1), in: RoundedRectangle(cornerRadius: 12))
                .padding(.top, 20)
            }
            if let a = d.annotazioni, !a.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Note").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                    Text(a).textSelection(.enabled)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(14)
                .background(Color.secondary.opacity(0.1), in: RoundedRectangle(cornerRadius: 12))
                .padding(.top, 12)
            }
            if let tr = d.tracce, !tr.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Tracce").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                    TabellaTracce(tracce: tr) { t in
                        Task { await Streaming.apri(d, traccia: t, servizio: servizio, openURL: openURL) }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(14)
                .background(Color.secondary.opacity(0.1), in: RoundedRectangle(cornerRadius: 12))
                .padding(.top, 12)
            }
        }
    }

    private func copertina(_ d: Disco) -> some View {
        Cover(url: d.copertinaPath.flatMap { store.coverURLs[$0] }, seed: d.artista + d.titolo)
            .shadow(color: .black.opacity(0.15), radius: 12, y: 6)
    }

    private func info(_ d: Disco) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(d.artista).font(.headline).foregroundStyle(Color.vinile)
            Text(d.titolo).font(.largeTitle.bold()).fixedSize(horizontal: false, vertical: true)
            let sotto = [d.anno.map { String($0) }, d.genere].compactMap { $0 }.joined(separator: " · ")
            if !sotto.isEmpty { Text(sotto).font(.title3).foregroundStyle(.secondary) }
            HStack(spacing: 6) {
                ForEach(Formato.elenco(d.formato), id: \.self) { Tag(text: $0, accent: true) }
                if d.stato != StatoDisco.acquistato.rawValue { Tag(text: d.stato) }
                if let c = d.condizioni { Tag(text: c) }
                if let s = d.statoAcquisto { Tag(text: s) }
            }
            AscoltaDisco(disco: d)
            SpotifyInfo(disco: d)
                .padding(.bottom, 6)
            Divider()
            let campi = [
                Campo(nome: "Edizione", valore: d.stampa),
                Campo(nome: "Stato", valore: d.stato),
                Campo(nome: "Etichetta", valore: d.etichetta),
                Campo(nome: "N. catalogo", valore: d.numeroCatalogo),
                Campo(nome: "Posizione", valore: d.posizione),
                Campo(nome: "Acquistato il", valore: d.dataAcquisto == nil ? nil : Fmt.data(d.dataAcquisto)),
                Campo(nome: "Prezzo acquisto", valore: d.prezzo == nil ? nil : Fmt.prezzo(d.prezzo)),
                Campo(nome: "Prezzo riferimento Amazon", valore: d.prezzoAmazon == nil ? nil : Fmt.prezzo(d.prezzoAmazon)),
                Campo(nome: "Prezzo stimato Discogs", valore: d.prezzoDiscogs == nil ? nil : Fmt.prezzo(d.prezzoDiscogs)),
                Campo(nome: "Comprato", valore: d.statoAcquisto),
            ]
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 140), alignment: .topLeading)], alignment: .leading, spacing: 14) {
                ForEach(campi.filter { !($0.valore ?? "").isEmpty }) { campo in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(campo.nome).font(.caption).foregroundStyle(.secondary)
                        Text(campo.valore ?? "").textSelection(.enabled)
                    }
                }
            }
            .padding(.top, 6)
        }
    }
}
