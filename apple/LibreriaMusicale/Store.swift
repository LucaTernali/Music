import Foundation
import Observation
import ImageIO
import UniformTypeIdentifiers
import Supabase

@MainActor
@Observable
final class Store {
    var userID: UUID?
    var isLoadingSession = true
    var dischi: [Disco] = []
    var concerti: [Concerto] = []
    var coverURLs: [String: URL] = [:]
    var errorMessage: String?

    // MARK: Sessione

    func observeAuth() async {
        for await (_, session) in supabase.auth.authStateChanges {
            let newID = session?.user.id
            isLoadingSession = false
            guard newID != userID else { continue }
            userID = newID
            if newID != nil { await loadAll() } else { dischi = []; concerti = []; coverURLs = [:] }
        }
    }

    func signIn(email: String, password: String) async throws {
        try await supabase.auth.signIn(email: email, password: password)
    }

    /// Ritorna true se serve confermare l'email prima di accedere.
    func signUp(email: String, password: String) async throws -> Bool {
        let r = try await supabase.auth.signUp(email: email, password: password)
        return r.session == nil
    }

    func signOut() async { try? await supabase.auth.signOut() }

    // MARK: Caricamento

    func loadAll() async {
        do {
            async let d: [Disco] = supabase.from("dischi").select().order("artista").execute().value
            async let c: [Concerto] = supabase.from("concerti").select().order("data").execute().value
            (dischi, concerti) = try await (d, c)
            await refreshCoverURLs()
        } catch { errorMessage = error.localizedDescription }
    }

    /// I link delle copertine valgono 7 giorni: se l'app resta aperta più a lungo, li rinnovo
    private var coverURLsDel = Date()

    func refreshCoverURLs() async {
        if Date().timeIntervalSince(coverURLsDel) > 6 * 24 * 3600 { coverURLs = [:] }
        if coverURLs.isEmpty { coverURLsDel = Date() }
        for path in Set(dischi.compactMap(\.copertinaPath)) where coverURLs[path] == nil {
            if let url = try? await supabase.storage.from("copertine")
                .createSignedURL(path: path, expiresIn: 60 * 60 * 24 * 7) {
                coverURLs[path] = url
            }
        }
    }

    // MARK: Dischi

    /// newCover: JPEG già ridimensionato; removeCover: elimina la copertina attuale.
    func save(_ disco: Disco, newCover: Data?, removeCover: Bool) async throws {
        var row = disco
        let oldPath = dischi.first { $0.id == disco.id }?.copertinaPath
        if let newCover, let uid = userID {
            let path = "\(uid.uuidString.lowercased())/\(UUID().uuidString.lowercased()).jpg"
            try await supabase.storage.from("copertine")
                .upload(path, data: newCover, options: FileOptions(contentType: "image/jpeg"))
            row.copertinaPath = path
        } else if removeCover {
            row.copertinaPath = nil
        }

        let saved: Disco
        if let id = disco.id {
            saved = try await supabase.from("dischi").update(row).eq("id", value: id)
                .select().single().execute().value
            dischi = dischi.map { $0.id == id ? saved : $0 }
        } else {
            saved = try await supabase.from("dischi").insert(row).select().single().execute().value
            dischi.append(saved)
        }
        if let oldPath, oldPath != saved.copertinaPath {
            _ = try? await supabase.storage.from("copertine").remove(paths: [oldPath])
        }
        await refreshCoverURLs()
    }

    func delete(_ disco: Disco) async throws {
        guard let id = disco.id else { return }
        try await supabase.from("dischi").delete().eq("id", value: id).execute()
        if let p = disco.copertinaPath { _ = try? await supabase.storage.from("copertine").remove(paths: [p]) }
        dischi.removeAll { $0.id == id }
    }

    // MARK: Concerti

    func save(_ concerto: Concerto) async throws {
        if let id = concerto.id {
            let saved: Concerto = try await supabase.from("concerti").update(concerto).eq("id", value: id)
                .select().single().execute().value
            concerti = concerti.map { $0.id == id ? saved : $0 }
        } else {
            let saved: Concerto = try await supabase.from("concerti").insert(concerto)
                .select().single().execute().value
            concerti.append(saved)
        }
    }

    func delete(_ concerto: Concerto) async throws {
        guard let id = concerto.id else { return }
        try await supabase.from("concerti").delete().eq("id", value: id).execute()
        concerti.removeAll { $0.id == id }
    }
}

/// Ridimensiona un'immagine (lato massimo `maxSide`) e la converte in JPEG.
/// Usa ImageIO, quindi funziona uguale su iOS, iPadOS e macOS.
func jpegThumbnail(from data: Data, maxSide: Int = 800) -> Data? {
    guard let src = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
    let opts: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: maxSide,
    ]
    guard let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) else { return nil }
    let out = NSMutableData()
    guard let dest = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
    CGImageDestinationAddImage(dest, cg, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
    guard CGImageDestinationFinalize(dest) else { return nil }
    return out as Data
}
