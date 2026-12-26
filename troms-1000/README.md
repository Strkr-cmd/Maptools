# Troms 1000+ – kontroll mot Kartverket

Nettside (ren HTML/JavaScript, ingen byggesteg) som sammenligner en liste over topper over 1000 moh i Troms med Kartverkets data.

## Hva den gjør
1. Henter alle navngitte topper i fylket (valgfrie navneobjekttyper, standard Fjell/Topp/Tind/Nut/Egg/Pigg) fra **Stedsnavn-API** (`api.kartverket.no/stedsnavn/v1`).
2. Henter terrenghøyde på hvert navnepunkt fra **Høydedata-API** (`ws.geonorge.no/hoydedata/v1/punkt`).
3. For alle punkter over *grense − margin*, og alle topper i lista: leter etter høyeste DTM-punkt rundt navnepunktet (7×7-rutenett, følger skråningen, så finere og finere).
4. Kobler lista mot SSR-navn (alle skrivemåter, også samisk/kvensk). Ved flere like navn velges treffet nærmest oppgitt koordinat, ellers innen oppgitt kommune, ellers nærmest oppgitt høyde.

Statuser:
- **ok**: estimert topp innenfor avvik-terskelen
- **avvik**: estimert topp avviker mer enn terskelen fra listehøyden
- **under grensen**: toppen er under 1000 m i DTM
- **mangler i lista**: SSR-topp ≥ 1000 m som ikke finnes i lista
- **ikke funnet**: navnet finnes ikke i SSR for fylket

Eksport: CSV (semikolon, åpnes direkte i Excel/Numbers) og GeoJSON (CalTopo m.fl.).

## Listeformat
Lim inn fra regneark eller last opp CSV/TSV. Overskrifter gjenkjennes: `navn`, `høyde`/`moh`, `kommune`, `lat`/`lon`, `nord`/`øst` (UTM33), `stedsnummer`.

## Ferdig datasett og endringslogg (GitHub Action)
`.github/workflows/troms-1000.yml` kjører `troms-1000/scripts/update.cjs` den 1. hver måned (og manuelt via **Actions → Troms 1000+ → Run workflow**). Den
- finner toppunkt for alle navngitte topper i Troms over ca. 750 m → `data/kartverket-topper.json`
- henter kugo.no-lista og kugo-kartet (Google My Maps, KML) → `data/kugo-liste.json`, `data/kugo-kart.json` og `data/kugo-liste-med-koordinater.csv`
- sammenligner med forrige kjøring og skriver endringer til `data/endringer.json` og `CHANGELOG.md`

Endringer som logges: ny topp over grensen, fjernet fra SSR, navn endret, høyde endret (≥ 1 m), over/under grensen nå, toppunkt flyttet (> 50 m), og nye/fjernede/endrede rader og punkter hos kugo.no.

Nettsiden bruker det ferdige datasettet som standard og regner bare på topper i lista som ikke er med der. Beregnede toppunkter lagres i nettleseren, så en avbrutt kjøring fortsetter der den slapp.

Lokal kjøring: `node troms-1000/scripts/update.cjs` (Node 20+). `ONLY=kugo` eller `ONLY=kartverket` kjører bare én del.

## Publisere på GitHub Pages
1. Lag et nytt repo, f.eks. `troms-1000`.
2. Last opp `index.html` (og denne README-en).
3. Settings → Pages → Source: *Deploy from a branch* → `main` / root → Save.
4. Siden ligger på `https://<brukernavn>.github.io/troms-1000/`.

## Forbehold
- Estimert topp er fra terrengmodellen (DTM1 der det finnes). Kartets toppunkt kan være målt annerledes.
- Isbreer og snøfonner endrer seg, og høyden avhenger av når laserdataene ble målt.
- Topper uten eget navn i SSR (f.eks. «N-toppen») blir bare funnet hvis lista har koordinater.
- Hvis et API endrer adresse, kan den endres under *Avansert*.

## Turlogg, planlegging og rapport

- **Gått:** kryss av toppene du har gått (kolonnen «Gått»), eller importer GPX-spor – topper innen 60 m fra sporet krysses av med datoen fra sporet. Fremdrift totalt og per kommune vises over tabellen.
- **GPX av synlige topper:** veipunkter for radene som vises (etter søk og filter), med høyde og kugo-lenke.
- **Rapport til kugo:** tekst med høydeavvik, topper under grensen, manglende topper, navneforskjeller og navn som ikke finnes.
- **Delbar lenke:** `?q=Lyngen&f=mangler i lista` kjører kontrollen med kugo-lista og viser søk/filter.
- **Felles koblinger:** `data/koblinger.json` (samme format som «Eksporter mine data», bare `links` og `ignore` brukes) gjelder for alle brukere. Lokale koblinger går foran.

## Varsler med ntfy

ntfy.sh tar ikke imot publisering direkte fra nettsider, så appen sender varslene via en liten Cloudflare Worker (gratis):

1. Lag en gratis konto på dash.cloudflare.com.
2. **Workers & Pages → Create → Create Worker**, gi den et navn (f.eks. `troms1000-ntfy`) og trykk **Deploy**.
3. **Edit code**, erstatt alt med innholdet i `troms-1000/ntfy-worker.js` og trykk **Deploy**.
4. Kopier adressen (`https://troms1000-ntfy.<navn>.workers.dev`) og lim den inn som `window.NTFY_RELAY` i `troms-1000/firebase-config.js`.


## Turdagbok

Fanen **Dagbok** samler turene du har gått. Etter en planlagt tur spør appen om dere gikk den. Du kan bruke en GPX-fil fra klokka eller si at dere fulgte planen. Appen regner ut lengde, stigning, tid i bevegelse, avvik fra planlagt rute og hvilke topper som ble passert (og krysser dem av i Topplista). Den henter også været den dagen (Open-Meteo) og skredvarselet (Varsom). Du kan legge til tekst og bilder. De som var med, ser turen i sin dagbok.

**Oppsett:** Publiser `firestore.rules` på nytt i Firebase-konsollen (Firestore → Regler). Reglene har fått `journal` og `shares`.

**Bilder:** Standard er `window.PHOTO_BACKEND = "fs"` i `firebase-config.js`. Da lagres bildene komprimert (ca. 150–300 KB) i Firestore på gratisplanen. Slik bytter du til full kvalitet i Firebase Storage: oppgrader til Blaze, opprett Storage (region `us-central1`), publiser `storage.rules` og sett `PHOTO_BACKEND = "storage"`. Bilder som alt er lagret, blir liggende i Firestore og vises som før.

**Vis familie og venner:** «🔗 Vis familie og venner» lager en lenke som virker i 24 timer uten innlogging. Lenken viser et øyeblikksbilde av turene: spor, tekst, vær, topper og opptil 8 bilder per tur. Den kan stoppes når som helst, og etter 24 timer avviser Firestore-reglene den.

**Bilder på kart:** «Bilder på kart» på en tur åpner kart og bilder i full skjerm. Posisjon og kompassretning leses fra bildefila (EXIF, iPhone lagrer begge) før bildet komprimeres. Bilder uten posisjon plasseres på GPX-sporet ut fra klokkeslettet, når sporet har tider. Valgt bilde vises med blå prikk og synsfelt.

## Sikkerhet: lås nøkkelen og slå på App Check

Nøkkelen i `firebase-config.js` er offentlig med vilje, og dataene beskyttes av `firestore.rules`. To grep gjør det vanskeligere å misbruke prosjektet:

**1. Lås nøkkelen til nettstedet**
1. Åpne Google Cloud Console for prosjektet `turplanlegger-ddc93` → APIer og tjenester → Påloggingsinformasjon.
2. Åpne nøkkelen «Browser key (auto created by Firebase)».
3. Under Programbegrensninger velger du «Nettsteder» og legger til `https://strkr-cmd.github.io/*` og `https://turplanlegger-ddc93.firebaseapp.com/*` (den siste trengs for Google-innlogging).
4. Lagre. Det kan ta noen minutter før det virker.

**2. Slå på App Check** (reCAPTCHA Enterprise / Google Cloud Fraud Defense; gratis opptil 10 000 kontroller i måneden, uten betalingskonto)
1. Åpne https://console.cloud.google.com/security/recaptcha?project=turplanlegger-ddc93 og slå på APIet hvis du blir spurt.
2. Trykk «Create key»: navn `Troms 1000+`, plattform «Web», domene `strkr-cmd.github.io`. Ikke slå på avkrysningsboks-utfordring (nøkkelen skal være poengbasert). Lag nøkkelen og kopier nøkkel-IDen.
3. I Firebase-konsollen: App Check → Apps → Register ved nettappen → velg «reCAPTCHA Enterprise» → lim inn nøkkel-IDen → Save.
4. Lim inn nøkkel-IDen i `window.APPCHECK_SITE_KEY` i `firebase-config.js` og push.
5. Vent en dag og se under App Check → APIs at nesten alle forespørsler er «Verified». Trykk deretter **Enforce** for Cloud Firestore. Før du håndhever, blir ingen stoppet.

**Regler:** Etter endringer i `firestore.rules` må reglene limes inn og publiseres i Firebase-konsollen (Firestore → Regler).

**Invitasjoner:** Lenkene har en kode som virker i 7 dager. Gamle lenker uten kode virker ikke lenger. Lag en ny med «🔗 Inviter».

## Garmin: hent turer automatisk

Dagboka kan hente aktiviteter fra Garmin Connect med Garmins Personal API. Du ser en innboks, filtrerer bort det som ikke er toppturer, og trykker «Legg i dagboka» på turene du vil ha med. Topper, vær og skredvarsel legges til akkurat som ved GPX-import, og turen kobles til en planlagt tur samme dag hvis starten er innen 3 km.

Garmin tar ikke imot kall direkte fra nettsider, så det trengs en liten Cloudflare Worker, som for ntfy:

1. Gå til [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages** → **Create** → **Create Worker**.
2. Kall den **troms1000-garmin** og trykk **Deploy**.
3. Trykk **Edit code**, slett alt, lim inn innholdet i `troms-1000/garmin-worker.js` og trykk **Deploy**.
4. Adressen blir `https://troms1000-garmin.troms1000.workers.dev`. Den står allerede i `firebase-config.js` (`window.GARMIN_RELAY`). Bruker du et annet navn, endrer du adressen der.

Nøkkelen lager du i Garmin Connect på nett: **Innstillinger → Personal API Key → Create Key**. Den vises bare én gang. Lim den inn i appen (Dagbok → «Fra Garmin»). Nøkkelen lagres bare i nettleseren på enheten din. Workeren lagrer den ikke; den bytter den mot et token som varer i 24 timer. Del aldri nøkkelen med noen.

## På tur

- **Kart uten dekning**: åpne en rute, trykk «Flere valg» → «Kart uten dekning». Kartverkets topografiske kart lastes ned 1 km på hver side av ruta, ned til detaljert turkart (zoom 16). Typisk 10–60 MB per rute. Lagrede kart ligger under Mer, der de kan slettes. Åpne appen én gang med dekning før turen.
- **Hvor er jeg på ruta?**: viser hvor langt du har gått, km og høydemeter til toppen og til mål, og klokkeslett for når du er der med ditt eget tempo.
- **Dagslys**: turkortene viser solnedgang og når det blir mørkt (borgerlig tussmørke, sola 6° under horisonten), og varsler hvis dere er nede etter mørket. Mørketid og midnattssol håndteres.
- **Vind på toppen**: varsel fra Yr når det er 10 m/s eller mer (15 m/s = sterk vind) eller kraftige vindkast.
- **Bratthet (NVE)**: kartlag i kartvelgeren. Viser helning fra 27°, og bratthet med utløpsområder for snøskred.

## Topplista på kart, milepæler og årsrapport

Under Dagbok → «Topper og statistikk»: alle toppene over 1000 m på kart (grønn = gått, grå = igjen), milepæler ved 10, 25, 50, 100 … topper, og en årsrapport som kan deles med en lenke som virker i 24 timer.

## Kode og tester

- `index.html`: hovedappen. `app.css`: utseende. `core.js`: kontrollen mot Kartverket.
- `dagbok.js`: turdagboka. `garmin.js`: Garmin-innboksen. `tur.js`: dagslys, vind, posisjon, kart uten dekning og varsel om ny versjon. `topper.js`: kart over Topplista, milepæler og årsrapport.
- `sw.js`: service worker som viser nedlastede kart og åpner appen uten nett.
- `tests/test_app.py`: røyktest i nettleser (Playwright). `tests/rules/`: tester av Firestore-reglene mot emulatoren. Begge kjøres av GitHub Actions ved hver endring i `troms-1000/` (`.github/workflows/troms-1000-tests.yml`).
