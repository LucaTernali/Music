import SwiftUI

struct ConcertiView: View {
    @Environment(Store.self) private var store
    @State private var editing: Concerto?    // nuovo concerto
    @State private var viewing: Concerto?    // scheda in sola lettura

    private var prossimi: [Concerto] {
        store.concerti.filter { $0.data >= DateText.today }
            .sorted { ($0.data + ($0.ora ?? "")) < ($1.data + ($1.ora ?? "")) }
    }
    private var passati: [Concerto] {
        store.concerti.filter { $0.data < DateText.today }.sorted { $0.data > $1.data }
    }

    var body: some View {
        NavigationStack {
            List {
                Section("Prossimi concerti") {
                    if prossimi.isEmpty {
                        Text("Nessun concerto in programma.").foregroundStyle(.secondary)
                    }
                    ForEach(prossimi) { c in
                        Button { viewing = c } label: { ConcertoRow(concerto: c) }.buttonStyle(.plain)
                    }
                }
                if !passati.isEmpty {
                    Section("Concerti passati (\(passati.count))") {
                        ForEach(passati) { c in
                            Button { viewing = c } label: { ConcertoRow(concerto: c) }
                                .buttonStyle(.plain).opacity(0.6)
                        }
                    }
                }
            }
            .navigationTitle("Concerti")
            .barraConLogo()
            .refreshable { await store.loadAll() }
            .toolbar {
                ToolbarItem {
                    Button { editing = Concerto() } label: { Label("Aggiungi concerto", systemImage: "plus") }
                }
            }
            .sheet(item: $editing) { ConcertoEditView(concerto: $0) }
            .sheet(item: $viewing) { ConcertoDetailView(concertoID: $0.id) }
        }
    }
}

struct ConcertoRow: View {
    let concerto: Concerto

    private var date: Date { DateText.date(concerto.data) ?? Date() }
    private var countdown: String? {
        let today = Calendar.current.startOfDay(for: Date())
        let days = Calendar.current.dateComponents([.day], from: today, to: date).day ?? -1
        switch days {
        case 0: return "Oggi"
        case 1: return "Domani"
        case 2...60: return "Tra \(days) giorni"
        default: return nil
        }
    }

    var body: some View {
        HStack(spacing: 14) {
            VStack(spacing: 0) {
                Text(date, format: .dateTime.day()).font(.title.bold())
                Text(date, format: .dateTime.month(.abbreviated).year()).font(.caption)
            }
            .frame(width: 70).padding(.vertical, 8)
            .foregroundStyle(.background)
            .background(Color.primary, in: RoundedRectangle(cornerRadius: 10))

            VStack(alignment: .leading, spacing: 2) {
                if let countdown { Text(countdown).font(.caption.bold()).foregroundStyle(Color.vinile) }
                Text(concerto.artista).font(.headline)
                Text(luogo).font(.subheadline).foregroundStyle(.secondary)
                if let note = concerto.note { Text(note).font(.callout).padding(.top, 2) }
            }
            Spacer(minLength: 8)
            BigliettoBadge(stato: concerto.biglietto)
        }
        .padding(.vertical, 4)
        .contentShape(Rectangle())
    }

    private var luogo: String {
        let posto = [concerto.luogo, concerto.citta].compactMap { $0 }.joined(separator: ", ")
        let ora = concerto.ora.map { " · ore " + $0.prefix(5) } ?? ""
        return (posto.isEmpty ? "Luogo da definire" : posto) + ora
    }
}

struct BigliettoBadge: View {
    let stato: String
    private var color: Color {
        switch stato {
        case StatoBiglietto.acquistato.rawValue: .green
        case StatoBiglietto.daComprare.rawValue: .orange
        default: .secondary
        }
    }
    var body: some View {
        Text(stato).font(.caption.weight(.semibold))
            .padding(.horizontal, 10).padding(.vertical, 4)
            .background(color.opacity(0.15), in: Capsule())
            .foregroundStyle(color)
    }
}

struct ConcertoEditView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var concerto: Concerto
    @State private var busy = false
    @State private var error: String?
    @State private var confirmDelete = false

    init(concerto: Concerto) { _concerto = State(initialValue: concerto) }

    private var dateBinding: Binding<Date> {
        Binding(get: { DateText.date(concerto.data) ?? Date() },
                set: { concerto.data = DateText.string($0) })
    }

    private static let timeFmt: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "HH:mm:ss"
        return f
    }()

    var body: some View {
        NavigationStack {
            Form {
                Section("Concerto") {
                    SuggestField(title: "Artista *", text: $concerto.artista, suggestions: store.artistiUsati)
                    DatePicker("Data", selection: dateBinding, displayedComponents: .date)
                    if let ora = concerto.ora, let t = Self.timeFmt.date(from: ora) {
                        HStack {
                            DatePicker("Ora", selection: Binding(get: { t }, set: { concerto.ora = Self.timeFmt.string(from: $0) }),
                                       displayedComponents: .hourAndMinute)
                            Button { concerto.ora = nil } label: { Image(systemName: "xmark.circle.fill") }
                                .buttonStyle(.borderless).foregroundStyle(.secondary)
                        }
                    } else {
                        Button("Aggiungi ora") { concerto.ora = "21:00:00" }
                    }
                    TextField("Luogo (es. Forum)", text: $concerto.luogo.orEmpty)
                    TextField("Città", text: $concerto.citta.orEmpty)
                }
                Section("Biglietto") {
                    Picker("Stato", selection: $concerto.biglietto) {
                        ForEach(StatoBiglietto.allCases) { Text($0.rawValue).tag($0.rawValue) }
                    }
                    TextField("Prezzo (€)", value: $concerto.prezzo, format: .number.precision(.fractionLength(0...2)))
                }
                Section("Note") {
                    TextField("Note", text: $concerto.note.orEmpty, axis: .vertical).lineLimit(3...8)
                }
                if let error { Text(error).foregroundStyle(Color.vinile) }
                if concerto.id != nil {
                    Button("Elimina concerto", role: .destructive) { confirmDelete = true }
                }
            }
            .formStyle(.grouped)
            .navigationTitle(concerto.id == nil ? "Nuovo concerto" : "Modifica concerto")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Annulla") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Salva") { Task { await save() } }
                        .disabled(busy || concerto.artista.isEmpty)
                }
            }
            .confirmationDialog("Eliminare questo concerto?", isPresented: $confirmDelete) {
                Button("Elimina", role: .destructive) { Task { await delete() } }
            }
        }
        #if os(macOS)
        .frame(minWidth: 480, minHeight: 560)
        #endif
    }

    private func save() async {
        busy = true; defer { busy = false }
        do { try await store.save(concerto); dismiss() } catch { self.error = error.localizedDescription }
    }

    private func delete() async {
        do { try await store.delete(concerto); dismiss() } catch { self.error = error.localizedDescription }
    }
}
