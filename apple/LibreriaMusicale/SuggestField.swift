import SwiftUI

/// Campo di testo che ricorda i valori già usati (artisti, etichette, generi):
/// accanto c'è un menu con i suggerimenti, filtrati mentre scrivi.
struct SuggestField: View {
    let title: String
    @Binding var text: String
    let suggestions: [String]

    private var matches: [String] {
        let q = text.trimmingCharacters(in: .whitespaces)
        let list = q.isEmpty ? suggestions : suggestions.filter {
            $0.localizedCaseInsensitiveContains(q) && $0.localizedCaseInsensitiveCompare(q) != .orderedSame
        }
        return Array(list.prefix(40))
    }

    var body: some View {
        HStack {
            TextField(title, text: $text)
            if !matches.isEmpty {
                Menu {
                    ForEach(matches, id: \.self) { s in
                        Button(s) { text = s }
                    }
                } label: {
                    Image(systemName: "chevron.down.circle")
                        .foregroundStyle(Color.vinile)
                        .accessibilityLabel("Suggerimenti per \(title)")
                }
                .menuIndicator(.hidden)
                .buttonStyle(.borderless)
                .fixedSize()
            }
        }
    }
}

extension Store {
    /// Valori già usati, senza doppioni (maiuscole/minuscole e spazi ignorati), in ordine alfabetico.
    static func unique(_ values: [String?]) -> [String] {
        var seen: [String: String] = [:]
        for v in values {
            guard let t = v?.trimmingCharacters(in: .whitespacesAndNewlines), !t.isEmpty else { continue }
            if seen[t.lowercased()] == nil { seen[t.lowercased()] = t }
        }
        return seen.values.sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }
    }

    var artistiUsati: [String] { Store.unique(dischi.map(\.artista) + concerti.map(\.artista)) }
    var etichetteUsate: [String] { Store.unique(dischi.map(\.etichetta)) }
    var generiUsati: [String] { Store.unique(dischi.map(\.genere)) }
}
