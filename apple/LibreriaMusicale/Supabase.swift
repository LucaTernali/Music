import Foundation
import Supabase

/// Dati pubblici del progetto (la chiave "publishable" è fatta per stare nelle app).
/// NON mettere qui la service_role key né la password del database.
let supabase = SupabaseClient(
    supabaseURL: URL(string: "https://gipmgmxqjcmlehvliqgq.supabase.co")!,
    supabaseKey: "sb_publishable_sxSa1IsOuYJdInEfgWSrjA_yGtayyQa"
)
