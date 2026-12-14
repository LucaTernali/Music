import SwiftUI

/// Scheda di un concerto in sola lettura. Si entra in modifica solo con il pulsante "Modifica".
/// Legge il concerto dallo Store, così dopo una modifica mostra subito i dati aggiornati.
struct ConcertoDetailView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    let concertoID: UUID?
    @State private var editing: Concerto?

    init(concertoID: UUID?) { self.concertoID = concertoID }

    private var concerto: Concerto? { store.concerti.first { $0.id == concertoID } }

    var body: some View {
        NavigationStack {
            Group {
                if let c = concerto {
                    ScrollView { contenuto(c).padding() }
                } else {
                    // Il concerto è stato eliminato dalla modifica
                    Color.clear.onAppear { dismiss() }
                }
            }
            .navigationTitle(concerto?.artista ?? "")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Chiudi") { dismiss() } }
                ToolbarItem(placement: .primaryAction) {
                    Button("Modifica") { editing = concerto }
                        .disabled(concerto == nil)
                }
            }
            .sheet(item: $editing) { ConcertoEditView(concerto: $0) }
        }
        #if os(macOS)
        .frame(minWidth: 560, minHeight: 460)
        #endif
    }

    private struct Campo: Identifiable {
        let nome: String
        let valore: String?
        var id: String { nome }
    }

    private static let it = Locale(identifier: "it_IT")

    private func contenuto(_ c: Concerto) -> some View {
        let date = DateText.date(c.data) ?? Date()
        return VStack(alignment: .leading, spacing: 0) {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .top, spacing: 28) {
                    blocco(date, c).frame(width: 190)
                    info(date, c).frame(minWidth: 280, alignment: .leading)
                }
                VStack(alignment: .leading, spacing: 20) {
                    blocco(date, c).frame(maxWidth: .infinity)
                    info(date, c)
                }
            }
            if let note = c.note, !note.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Note").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                    Text(note).textSelection(.enabled)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(14)
                .background(Color.secondary.opacity(0.1), in: RoundedRectangle(cornerRadius: 12))
                .padding(.top, 20)
            }
        }
    }

    /// Il "biglietto" con la data grande
    private func blocco(_ date: Date, _ c: Concerto) -> some View {
        VStack(spacing: 2) {
            Text(date.formatted(.dateTime.weekday(.wide).locale(Self.it)).capitalized).font(.subheadline)
            Text(date.formatted(.dateTime.day().locale(Self.it))).font(.system(size: 64, weight: .heavy))
            Text(date.formatted(.dateTime.month(.wide).year().locale(Self.it)).capitalized).font(.subheadline)
            if let ora = c.ora {
                Divider().overlay(Color.secondary).padding(.vertical, 8)
                Text("ore " + ora.prefix(5)).font(.subheadline.weight(.semibold))
            }
        }
        .padding(.vertical, 20).padding(.horizontal, 12)
        .frame(maxWidth: .infinity)
        .foregroundStyle(.background)
        .background(Color.primary, in: RoundedRectangle(cornerRadius: 14))
    }

    private func info(_ date: Date, _ c: Concerto) -> some View {
        let oggi = Calendar.current.startOfDay(for: Date())
        let giorni = Calendar.current.dateComponents([.day], from: oggi, to: date).day ?? 0
        let quando: String = switch giorni {
        case 0: "Oggi"
        case 1: "Domani"
        case 2...: "Tra \(giorni) giorni"
        case -1: "Ieri"
        default: "\(-giorni) giorni fa"
        }
        let posto = [c.luogo, c.citta].compactMap { $0 }.joined(separator: ", ")
        let campi = [
            Campo(nome: "Data", valore: date.formatted(.dateTime.weekday(.wide).day().month(.wide).year().locale(Self.it))),
            Campo(nome: "Ora", valore: c.ora.map { String($0.prefix(5)) }),
            Campo(nome: "Luogo", valore: c.luogo),
            Campo(nome: "Città", valore: c.citta),
            Campo(nome: "Prezzo", valore: c.prezzo.map { Fmt.prezzo($0) }),
        ]
        return VStack(alignment: .leading, spacing: 8) {
            Text(quando).font(.headline).foregroundStyle(Color.vinile)
            Text(c.artista).font(.largeTitle.bold()).fixedSize(horizontal: false, vertical: true)
            Text(posto.isEmpty ? "Luogo da definire" : posto).font(.title3).foregroundStyle(.secondary)
            BigliettoBadge(stato: c.biglietto).padding(.bottom, 6)
            Divider()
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
