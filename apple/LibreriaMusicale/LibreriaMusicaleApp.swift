import SwiftUI

extension Color {
    static let vinile = Color(red: 0.843, green: 0.149, blue: 0.239) // #d7263d, come la web app
}

/// Logo "Music" (Assets.xcassets/Logo), come nel sito.
struct LogoMusic: View {
    var altezza: CGFloat = 36
    var body: some View {
        Image("Logo")
            .resizable()
            .scaledToFit()
            .frame(height: altezza)
            .shadow(color: .black.opacity(0.25), radius: 2, y: 1)
            .accessibilityLabel("Libreria musicale")
    }
}

/// Mostra il logo al centro della barra in alto.
struct BarraConLogo: ViewModifier {
    func body(content: Content) -> some View {
        content.toolbar {
            ToolbarItem(placement: .principal) {
                #if os(macOS)
                LogoMusic(altezza: 30)
                #else
                LogoMusic(altezza: 38)
                #endif
            }
        }
    }
}
extension View {
    func barraConLogo() -> some View { modifier(BarraConLogo()) }
}

@main
struct LibreriaMusicaleApp: App {
    @State private var store = Store()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(store)
                .tint(.vinile)
                .task { await store.observeAuth() }
                // Tornando nell'app dopo giorni: rinnova i link scaduti delle copertine
                .onChange(of: scenePhase) { _, fase in
                    if fase == .active, store.userID != nil { Task { await store.refreshCoverURLs() } }
                }
            #if os(macOS)
                .frame(minWidth: 760, minHeight: 520)
            #endif
        }
    }
}

struct RootView: View {
    @Environment(Store.self) private var store

    var body: some View {
        Group {
            if store.isLoadingSession {
                ProgressView()
            } else if store.userID == nil {
                LoginView()
            } else {
                MainView()
            }
        }
        .alert("Errore", isPresented: Binding(
            get: { store.errorMessage != nil },
            set: { if !$0 { store.errorMessage = nil } })
        ) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(store.errorMessage ?? "")
        }
    }
}

struct MainView: View {
    @Environment(Store.self) private var store

    var body: some View {
        TabView {
            DischiView()
                .tabItem { Label("Dischi", systemImage: "opticaldisc") }
            ConcertiView()
                .tabItem { Label("Concerti", systemImage: "music.mic") }
        }
    }
}

struct LoginView: View {
    @Environment(Store.self) private var store
    @State private var email = ""
    @State private var password = ""
    @State private var signUp = false
    @State private var message: String?
    @State private var busy = false

    var body: some View {
        ZStack {
            Color.vinile.ignoresSafeArea()
            VStack(alignment: .leading, spacing: 16) {
                LogoMusic(altezza: 110)
                Text("Libreria musicale").font(.largeTitle.bold())
                Text("La tua collezione di dischi e i tuoi concerti, su tutti i dispositivi.")
                    .foregroundStyle(.secondary)
                TextField("Email", text: $email)
                    #if os(iOS)
                    .textContentType(.emailAddress)
                    .keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never)
                    #endif
                    .autocorrectionDisabled()
                SecureField("Password (min. 6 caratteri)", text: $password)
                    #if os(iOS)
                    .textContentType(signUp ? .newPassword : .password)
                    #endif
                if let message { Text(message).font(.callout).foregroundStyle(Color.vinile) }
                Button {
                    Task { await submit() }
                } label: {
                    Text(signUp ? "Crea account" : "Accedi").frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.large)
                .disabled(busy || email.isEmpty || password.count < 6)
                Button(signUp ? "Hai già un account? Accedi" : "Non hai un account? Registrati") {
                    signUp.toggle(); message = nil
                }
                .buttonStyle(.borderless)
                .frame(maxWidth: .infinity)
            }
            .textFieldStyle(.roundedBorder)
            .padding(28)
            .frame(maxWidth: 420)
            .background(.background, in: RoundedRectangle(cornerRadius: 20))
            .padding()
        }
    }

    private func submit() async {
        busy = true; message = nil
        defer { busy = false }
        do {
            if signUp {
                if try await store.signUp(email: email, password: password) {
                    message = "Account creato. Conferma l’email dal link che ti è arrivato, poi accedi."
                    signUp = false
                }
            } else {
                try await store.signIn(email: email, password: password)
            }
        } catch {
            message = error.localizedDescription
        }
    }
}
