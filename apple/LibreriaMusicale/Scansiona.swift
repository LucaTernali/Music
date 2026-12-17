import SwiftUI
import PhotosUI
import Vision
import ImageIO
import UniformTypeIdentifiers
import Supabase
#if os(iOS)
import VisionKit
#endif

// MARK: Scansiona: codice a barre, riconoscimento copertina (IA), ricerca su Discogs
//
// Come nell'app web:
//  - iPhone/iPad: fotocamera dal vivo che legge il codice a barre; "Riconosci copertina (IA)" scatta una foto
//  - tutti (anche Mac): "Usa una foto" → cerca il codice a barre nella foto, se non c'è riconosce la copertina con l'IA
//  - ricerca a mano per codice a barre, numero di catalogo o artista e titolo
//  - elenco delle edizioni di Discogs: scegliendone una si compila il modulo

struct EdizioneDiscogs: Decodable, Identifiable, Hashable {
    let release: Int
    let artista: String?
    let titolo: String?
    let anno: Int?
    let paese: String?
    let formato: String?
    let etichetta: String?
    let catno: String?
    let copertina: String?
    var id: Int { release }
}

struct DatiEdizione: Decodable {
    struct TracciaD: Decodable { let n: String?; let titolo: String?; let durata: Int? }
    let artista: String?
    let titolo: String?
    let anno: Int?
    let formati: [String]?
    let etichetta: String?
    let catno: String?
    let genere: String?
    let copertina: String?
    let tracce: [TracciaD]?
    let stampa: String?
    let errore: String?
    let messaggio: String?

    var tracceApp: [Traccia] {
        (tracce ?? []).enumerated().compactMap { i, t in
            guard let titolo = t.titolo, !titolo.isEmpty else { return nil }
            return Traccia(n: (t.n ?? "").isEmpty ? String(i + 1) : t.n!, titolo: titolo, durata: t.durata)
        }
    }
}

enum Scansione {
    private struct Ricerca: Decodable { let risultati: [EdizioneDiscogs]?; let totale: Int?; let errore: String?; let messaggio: String? }
    private struct Cerca: Encodable { let azione = "cerca"; var barcode: String?; var catno: String?; var testo: String? }
    private struct Release: Encodable { let azione = "release"; let release: Int }
    struct Errore: LocalizedError { let errorDescription: String? }

    enum Tipo { case barcode, catno, testo }

    /// Come nel web: solo cifre → codice a barre; breve con lettere e cifre → n. catalogo; altrimenti testo libero
    static func tipo(_ q: String) -> Tipo {
        let cifre = q.filter { !" -".contains($0) }
        if cifre.count >= 8, cifre.count <= 14, cifre.allSatisfy(\.isNumber) { return .barcode }
        if q.contains(where: \.isNumber), q.contains(where: \.isLetter), q.count <= 20, q.split(separator: " ").count <= 3 { return .catno }
        return .testo
    }

    static func cerca(_ q: String, tipo: Tipo) async throws -> (risultati: [EdizioneDiscogs], totale: Int) {
        var c = Cerca()
        switch tipo {
        case .barcode: c.barcode = q.filter { !" -".contains($0) }
        case .catno: c.catno = q
        case .testo: c.testo = q
        }
        var r = try await chiama(c)
        if (r.risultati ?? []).isEmpty, tipo != .testo { r = try await chiama(Cerca(testo: q)) } // riprovo come testo libero
        let ris = r.risultati ?? []
        return (ris, r.totale ?? ris.count)
    }

    private static func chiama(_ c: Cerca) async throws -> Ricerca {
        let r: Ricerca
        do { r = try await supabase.functions.invoke("discogs-collezione", options: FunctionInvokeOptions(body: c)) }
        catch { throw Errore(errorDescription: "Discogs non risponde: riprova tra poco.") }
        if r.errore != nil { throw Errore(errorDescription: r.messaggio ?? r.errore) }
        return r
    }

    static func edizione(_ id: Int) async throws -> DatiEdizione {
        let r: DatiEdizione
        do { r = try await supabase.functions.invoke("discogs-collezione", options: FunctionInvokeOptions(body: Release(release: id))) }
        catch { throw Errore(errorDescription: "Discogs non risponde: riprova tra poco.") }
        if r.errore != nil { throw Errore(errorDescription: r.messaggio ?? r.errore) }
        return r
    }

    // MARK: IA

    struct EsitoIA: Decodable {
        let artista, titolo, anno, etichetta, sicurezza, errore, messaggio: String?
    }
    private struct RichiestaIA: Encodable { let immagine: String }

    static func riconosciCopertina(_ foto: Data) async throws -> EsitoIA {
        guard let jpg = jpegThumbnail(from: foto, maxSide: 1024) else { throw Errore(errorDescription: "Non riesco a leggere la foto.") }
        let r: EsitoIA
        do { r = try await supabase.functions.invoke("riconosci-copertina", options: FunctionInvokeOptions(body: RichiestaIA(immagine: jpg.base64EncodedString()))) }
        catch { throw Errore(errorDescription: "Il riconoscimento non risponde: riprova tra poco.") }
        if r.errore != nil { throw Errore(errorDescription: r.messaggio ?? r.errore) }
        return r
    }

    // MARK: Codice a barre in una foto (Vision, su tutti i dispositivi)

    static func codiceABarre(in foto: Data) async -> String? {
        await Task.detached(priority: .userInitiated) { () -> String? in
            guard let src = CGImageSourceCreateWithData(foto as CFData, nil) else { return nil }
            let opts: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: 2400,
            ]
            guard let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) else { return nil }
            let req = VNDetectBarcodesRequest()
            req.symbologies = [.ean13, .ean8, .upce]
            try? VNImageRequestHandler(cgImage: cg, options: [:]).perform([req])
            return req.results?.compactMap(\.payloadStringValue).first
        }.value
    }
}

#if os(iOS)
/// Fotocamera dal vivo che legge i codici a barre (VisionKit) e scatta la foto per l'IA.
@MainActor
final class ControlloScanner {
    weak var vc: DataScannerViewController?
    static var disponibile: Bool { DataScannerViewController.isSupported && DataScannerViewController.isAvailable }

    func scatta() async throws -> Data {
        guard let vc else { throw Scansione.Errore(errorDescription: "La fotocamera non è accesa.") }
        let img = try await vc.capturePhoto()
        guard let d = img.jpegData(compressionQuality: 0.9) else { throw Scansione.Errore(errorDescription: "Foto non riuscita.") }
        return d
    }
}

struct ScannerCodici: UIViewControllerRepresentable {
    let controllo: ControlloScanner
    let trovato: (String) -> Void

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let vc = DataScannerViewController(
            recognizedDataTypes: [.barcode(symbologies: [.ean13, .ean8, .upce])],
            qualityLevel: .balanced,
            recognizesMultipleItems: false,
            isHighFrameRateTrackingEnabled: false,
            isHighlightingEnabled: true)
        vc.delegate = context.coordinator
        controllo.vc = vc
        return vc
    }

    func updateUIViewController(_ vc: DataScannerViewController, context: Context) {
        if !vc.isScanning { try? vc.startScanning() }
    }

    static func dismantleUIViewController(_ vc: DataScannerViewController, coordinator: Coordinator) {
        vc.stopScanning()
    }

    func makeCoordinator() -> Coordinator { Coordinator(trovato: trovato) }

    @MainActor
    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        let trovato: (String) -> Void
        private var fatto = false
        init(trovato: @escaping (String) -> Void) { self.trovato = trovato }

        func dataScanner(_ dataScanner: DataScannerViewController, didAdd addedItems: [RecognizedItem], allItems: [RecognizedItem]) {
            guard !fatto else { return }
            for item in addedItems {
                if case .barcode(let b) = item, let v = b.payloadStringValue, !v.isEmpty {
                    fatto = true
                    trovato(v)
                    return
                }
            }
        }
    }
}
#endif

@MainActor
struct ScanView: View {
    @Environment(\.dismiss) private var dismiss
    /// Edizione scelta e copertina (JPEG) già scaricata
    let onScelta: (DatiEdizione, Data?) -> Void

    @State private var stato = ""
    @State private var q = ""
    @State private var risultati: [EdizioneDiscogs] = []
    @State private var totale = 0
    @State private var inElenco = false
    @State private var busy = false
    @State private var foto: PhotosPickerItem?
    @State private var scegliFile = false
    #if os(iOS)
    @State private var controllo = ControlloScanner()
    #endif

    private var cameraDalVivo: Bool {
        #if os(iOS)
        ControlloScanner.disponibile
        #else
        false
        #endif
    }

    var body: some View {
        NavigationStack {
            List {
                if !inElenco {
                    #if os(iOS)
                    if cameraDalVivo {
                        Section {
                            ScannerCodici(controllo: controllo) { codice in
                                Task { await trovatoCodice(codice) }
                            }
                            .frame(height: 260)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                            .listRowInsets(EdgeInsets())
                        }
                    }
                    #endif
                    Section {
                        if cameraDalVivo {
                            Button {
                                Task { await iaDaFotocamera() }
                            } label: { Label("Riconosci copertina (IA)", systemImage: "sparkles") }
                                .disabled(busy)
                        }
                        PhotosPicker(selection: $foto, matching: .images) {
                            Label("Usa una foto", systemImage: "photo")
                        }
                        .disabled(busy)
                        Button { scegliFile = true } label: { Label("Scegli un file immagine…", systemImage: "folder") }
                            .disabled(busy)
                    } footer: {
                        Text(cameraDalVivo
                             ? "Inquadra il codice a barre sul retro del disco. Se non c’è, inquadra la copertina e premi “Riconosci copertina (IA)”."
                             : "Scegli una foto del retro (codice a barre) o della copertina: se non c’è un codice a barre, la copertina viene riconosciuta con l’IA.")
                    }
                } else {
                    Section {
                        Button { scansionaDiNuovo() } label: { Label("Scansiona di nuovo", systemImage: "arrow.counterclockwise") }
                    }
                }

                if !stato.isEmpty {
                    Section { Text(stato).foregroundStyle(.secondary) }
                }

                Section {
                    HStack {
                        TextField("Codice a barre, n. catalogo o artista e titolo", text: $q)
                            .autocorrectionDisabled()
                            .onSubmit { Task { await cerca(q, tipo: nil) } }
                        Button("Cerca") { Task { await cerca(q, tipo: nil) } }
                            .buttonStyle(.borderedProminent)
                            .disabled(busy || q.trimmingCharacters(in: .whitespaces).isEmpty)
                    }
                }

                if inElenco && !risultati.isEmpty {
                    Section(totale > risultati.count
                            ? "Le prime \(risultati.count) di \(totale) edizioni: scegli la tua"
                            : "\(risultati.count) \(risultati.count == 1 ? "edizione trovata" : "edizioni trovate"): scegli la tua") {
                        ForEach(risultati) { x in
                            Button { Task { await scegli(x) } } label: { riga(x) }
                                .buttonStyle(.plain)
                                .disabled(busy)
                        }
                    }
                }
            }
            .navigationTitle("Scansiona il disco")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Chiudi") { dismiss() } }
                if busy { ToolbarItem(placement: .primaryAction) { ProgressView() } }
            }
            .onChange(of: foto) { _, item in
                guard let item else { return }
                foto = nil
                Task {
                    guard let d = try? await item.loadTransferable(type: Data.self) else { stato = "Non riesco a leggere la foto."; return }
                    await daFoto(d)
                }
            }
            .fileImporter(isPresented: $scegliFile, allowedContentTypes: [.image]) { esito in
                guard case .success(let url) = esito else { return }
                let accesso = url.startAccessingSecurityScopedResource()
                defer { if accesso { url.stopAccessingSecurityScopedResource() } }
                guard let d = try? Data(contentsOf: url) else { stato = "Non riesco a leggere il file."; return }
                Task { await daFoto(d) }
            }
        }
        #if os(macOS)
        .frame(minWidth: 520, minHeight: 600)
        #endif
    }

    private func riga(_ x: EdizioneDiscogs) -> some View {
        HStack(spacing: 12) {
            AsyncImage(url: x.copertina.flatMap(URL.init(string:))) { img in
                img.resizable().scaledToFill()
            } placeholder: {
                Color.secondary.opacity(0.15)
            }
            .frame(width: 56, height: 56)
            .clipShape(RoundedRectangle(cornerRadius: 6))
            VStack(alignment: .leading, spacing: 2) {
                Text("\(x.artista ?? "") – \(x.titolo ?? "")").bold()
                Text([x.paese, x.anno.map { String($0) }, x.formato].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.caption).foregroundStyle(.secondary)
                Text([x.etichetta, x.catno].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.caption).foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
        }
        .contentShape(Rectangle())
    }

    // MARK: Azioni

    private func trovatoCodice(_ codice: String) async {
        q = codice
        stato = "Codice a barre letto: \(codice). Cerco su Discogs…"
        await cerca(codice, tipo: .barcode)
    }

    private func daFoto(_ d: Data) async {
        busy = true
        stato = "Cerco il codice a barre nella foto…"
        let codice = await Scansione.codiceABarre(in: d)
        busy = false
        if let codice { await trovatoCodice(codice); return }
        await riconosci(d)
    }

    private func iaDaFotocamera() async {
        #if os(iOS)
        do { await riconosci(try await controllo.scatta()) }
        catch { stato = "Foto non riuscita: \(error.localizedDescription)" }
        #endif
    }

    private func riconosci(_ d: Data) async {
        busy = true
        stato = "Riconosco la copertina con l’IA…"
        defer { busy = false }
        do {
            let r = try await Scansione.riconosciCopertina(d)
            let nome = [r.artista, r.titolo].compactMap { $0 }.filter { !$0.isEmpty }
            guard !nome.isEmpty else {
                stato = "L’IA non ha riconosciuto questo disco: prova con più luce e la copertina intera nella foto, oppure scrivi artista e titolo qui sotto."
                return
            }
            q = nome.joined(separator: " ")
            let anno = (r.anno ?? "").isEmpty ? "" : " (\(r.anno!))"
            stato = "L’IA dice: \(nome.joined(separator: " – "))\(anno)\(r.sicurezza == "bassa" ? " – non ne è sicura" : ""). Cerco le edizioni su Discogs."
            busy = false
            await cerca(q, tipo: .testo)
        } catch {
            stato = "Riconoscimento non riuscito: \(error.localizedDescription)"
        }
    }

    private func cerca(_ testo: String, tipo: Scansione.Tipo?) async {
        let testo = testo.trimmingCharacters(in: .whitespaces)
        guard !testo.isEmpty, !busy else { return }
        busy = true; defer { busy = false }
        inElenco = true // fotocamera spenta: l'elenco occupa la finestra
        risultati = []
        do {
            let r = try await Scansione.cerca(testo, tipo: tipo ?? Scansione.tipo(testo))
            risultati = r.risultati; totale = r.totale
            if r.risultati.isEmpty { stato = "Nessuna edizione trovata su Discogs per “\(testo)”. Prova un’altra ricerca o scrivi artista e titolo." }
        } catch {
            stato = error.localizedDescription
        }
    }

    private func scegli(_ x: EdizioneDiscogs) async {
        busy = true; defer { busy = false }
        stato = "Prendo i dati dell’edizione da Discogs…"
        do {
            let r = try await Scansione.edizione(x.release)
            let jpg = try? await scaricaCopertina((r.copertina ?? x.copertina).flatMap(URL.init(string:)))
            onScelta(r, jpg)
            dismiss()
        } catch {
            stato = error.localizedDescription
        }
    }

    private func scansionaDiNuovo() {
        risultati = []; totale = 0; stato = ""; q = ""
        inElenco = false
        #if os(iOS)
        controllo = ControlloScanner() // nuova fotocamera: può leggere un altro codice
        #endif
    }
}
