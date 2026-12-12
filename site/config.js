/* PDX Stolen Cars — browser-restricted Google Maps settings.
 * A browser API key is public; restrict it in Google Cloud Console.
 * Enable Maps JavaScript API AND Geocoding API; configure billing and quotas.
 * Create a JavaScript Map ID for modern colored markers (recommended).
 */
window.TOW_TRACKER_CONFIG = {
  googleMapsApiKey: 'AIzaSyB3hz6a4hxNqp1XwuVgzi4HuvUd0__kloA',  // Paste your Google Maps browser API key between the quotes.
  googleMapsMapId: 'f1c17c53b20fc638650d1055',   // Paste your JavaScript Map ID. If blank, legacy pins still work.
  supabaseUrl: 'https://kyjfwigwsbyiejxcfwxj.supabase.co',       // https://YOUR-PROJECT.supabase.co
  supabasePublishableKey: 'sb_publishable_U5VatDZVyxpRP35FSUjHNA_Ou8w_pZ-' // Publishable key or legacy anon key only. NEVER a secret/service_role key.
};
