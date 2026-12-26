// Firebase-oppsett for «Felles ruter». Lim inn verdiene fra Firebase-konsollen
// (Prosjektinnstillinger → Dine apper → Nettapp → firebaseConfig). Verdiene er ikke hemmelige;
// tilgangen styres av sikkerhetsreglene i Firestore.
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyCbfOB4H-lbzfH0QszZDl-HRUKrVqqLJlo",
  authDomain: "turplanlegger-ddc93.firebaseapp.com",
  projectId: "turplanlegger-ddc93",
  storageBucket: "turplanlegger-ddc93.firebasestorage.app",
  messagingSenderId: "495352974532",
  appId: "1:495352974532:web:6f38c4ca45acf83d080d91"
};

// Adressen til Cloudflare Workeren som videresender varsler til ntfy.sh (se ntfy-worker.js).
// Eksempel: "https://troms1000-ntfy.dittnavn.workers.dev"
window.NTFY_RELAY = "https://troms1000-ntfy.troms1000.workers.dev";

// Garmin-innboksen i dagboka går via en egen Cloudflare Worker (koden er garmin-worker.js).
// Kall Workeren «troms1000-garmin», så blir adressen denne. Se README: «Garmin: hent turer automatisk».
window.GARMIN_RELAY = "https://troms1000-garmin.troms1000.workers.dev";

// Bilder i turdagboka:
//   "fs"      = komprimert i Firestore (gratisplanen, ca. 150–300 KB per bilde)
//   "storage" = full kvalitet i Firebase Storage (krever Blaze). Publiser storage.rules først.
window.PHOTO_BACKEND = "fs";

// Firebase App Check (valgfritt, anbefalt): stopper forespørsler som ikke kommer fra appen.
// Se README → «Sikkerhet: lås nøkkelen og slå på App Check». Lim inn nøkkelen fra reCAPTCHA (Google Cloud Fraud Defense) her:
window.APPCHECK_SITE_KEY = "6Leg9VAuAAAAAFaWrIV7muxbkE7qobMW3mtdbawm";
