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
