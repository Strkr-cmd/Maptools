#!/bin/sh
# Fingeravtrykk av selve appfilene. Appen viser «Ny versjon» bare når dette endres.
# Kjøres av GitHub Actions etter at testene har gått gjennom (skriver version.json).
cd "$(dirname "$0")/.." || exit 1
v=$(cat index.html app.css core.js firebase-config.js dagbok.js garmin.js tur.js topper.js folge.js promo.js merge.js legs.js deling.js mal.js gjennomgang.js ekstra.js konto.js poll.js sw.js | sha256sum | cut -c1-16)
printf '{"v":"%s"}\n' "$v"
