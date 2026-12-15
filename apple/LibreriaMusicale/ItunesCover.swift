import SwiftUI

// Copertina dal web: cerca gli album su iTunes / Apple Music (gratuito, senza chiave)
// e restituisce l'immagine scelta già ridotta a JPEG, come quelle caricate dal dispositivo.

struct ItunesAlbum: Decodable, Identifiable, Hashable {
    let collectionId: Int
    let artistName: String
    let collectionName: String
    let artworkUrl100: String?
    let releaseDate: String?

    var id: Int { collectionId }
    var anno: Int? { releaseDate.flatMap { Int($0.prefix(4)) } }
    func artwork(_ lato: Int) -> URL? {
        artworkUrl100.flatMap { URL(string: $0.replacingOccurrences(of: "100x100bb", with: "\(lato)x\(lato)bb")) }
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

    private static func norm(_ s: String) -> String {
        s.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: .current)
            .components(separatedBy: CharacterSet.alphanumerics.inverted).filter { !$0.isEmpty }.joined(separator: " ")
    }

    /// Prima gli album con titolo e artista uguali a quelli scritti; se in Italia manca l'album, cerca anche negli USA.
    static func cercaAlbum(artista: String, titolo: String) async throws -> [ItunesAlbum] {
        let a = norm(artista), t = norm(titolo)
        func punti(_ x: ItunesAlbum) -> Int {
            (!a.isEmpty && norm(x.artistName).contains(a) ? 2 : 0) + (!t.isEmpty && norm(x.collectionName).contains(t) ? 3 : 0)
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

    /// Scarica la copertina grande (1000×1000) e la riduce come quelle del dispositivo.
    static func scaricaCopertina(_ album: ItunesAlbum) async throws -> Data {
        guard let url = album.artwork(1000) else { throw URLError(.badURL) }
        let (data, _) = try await URLSession.shared.data(from: url)
        guard let jpg = jpegThumbnail(from: data) else { throw URLError(.cannotDecodeContentData) }
        return jpg
    }
}

/// Foglio con la griglia delle copertine trovate: un tocco sceglie la copertina.
struct ItunesCoverPicker: View {
    let artista: String
    let titolo: String
    /// Copertina scelta (JPEG) e anno dell'album
    let onPick: (Data, Int?) -> Void
    @Environment(\.dismiss) private var dismiss

    @State private var risultati: [ItunesAlbum] = []
    @State private var messaggio: String? = "Cerco su iTunes…"
    @State private var scaricando: Int?

    var body: some View {
        NavigationStack {
            ScrollView {
                if let messaggio {
                    Text(messaggio).foregroundStyle(.secondary).padding()
                }
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 130), spacing: 14)], spacing: 16) {
                    ForEach(risultati) { album in
                        Button { Task { await scegli(album) } } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                AsyncImage(url: album.artwork(300)) { img in
                                    img.resizable().scaledToFill()
                                } placeholder: {
                                    Rectangle().fill(.quaternary)
                                }
                                .aspectRatio(1, contentMode: .fit)
                                .clipShape(RoundedRectangle(cornerRadius: 6))
                                .overlay { if scaricando == album.id { ProgressView() } }
                                Text(album.collectionName).font(.caption.weight(.semibold)).lineLimit(2)
                                Text([album.artistName, album.anno.map(String.init)].compactMap { $0 }.joined(separator: " · "))
                                    .font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .disabled(scaricando != nil)
                    }
                }
                .padding()
            }
            .navigationTitle("Copertina dal web")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Chiudi") { dismiss() } }
            }
            .task { await cerca() }
        }
        #if os(macOS)
        .frame(minWidth: 560, minHeight: 520)
        #endif
    }

    private func cerca() async {
        guard !artista.isEmpty || !titolo.isEmpty else {
            messaggio = "Scrivi prima artista e titolo dell'album."; return
        }
        do {
            risultati = try await Itunes.cercaAlbum(artista: artista, titolo: titolo)
            messaggio = risultati.isEmpty ? "Nessuna copertina trovata. Prova a scrivere diversamente artista o titolo." : nil
        } catch {
            messaggio = "iTunes non risponde. Controlla la connessione e riprova."
        }
    }

    private func scegli(_ album: ItunesAlbum) async {
        scaricando = album.id; defer { scaricando = nil }
        do {
            onPick(try await Itunes.scaricaCopertina(album), album.anno)
            dismiss()
        } catch {
            messaggio = "Non sono riuscito a scaricare la copertina. Riprova."
        }
    }
}
