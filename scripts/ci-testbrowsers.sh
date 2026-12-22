#!/usr/bin/env bash
# Zet Chromium en WebKit klaar op een GitHub-runner, met de systeem-
# bibliotheken die ze nodig hebben. Gebruikt door de jobs e2e en visueel in
# .github/workflows/ci.yml; niet bedoeld voor lokaal gebruik.
#
# De browsers komen uit de Actions-cache, de bibliotheken (vooral voor WebKit:
# 181 pakketten, 115 MB) van de pakketserver van de runner. Die van Azure zakt
# af en toe van 46 MB/s naar minder dan 1 MB/s, en apt grijpt dan niet in: zijn
# time-out ziet alleen stilstand, geen traagheid. Van 14 tot 22-12 braken
# daardoor zeven jobs af, zonder één mislukte test. Daarom hier: eerst alleen
# ophalen, met een limiet, en bij een trage server verder via een andere.
set -euo pipefail

# Alleen installeren wat ontbreekt. Zonder deze regel waardeert apt ook op wat
# al op de runner staat: libatomic1 trok zo sinds 11-12 de hele gcc-familie
# mee, en de download groeide van 115 naar 222 MB.
echo 'APT::Get::Upgrade "false";' | sudo tee /etc/apt/apt.conf.d/99-testbrowsers >/dev/null

alleen_ophalen=$(mktemp)
echo 'APT::Get::Download-Only "true";' >"$alleen_ophalen"

# Hoogstens $1 seconden ophalen. Alles als root, zodat de limiet ook apt zelf
# stopt. Er wordt nog niets geïnstalleerd, dus afbreken kan geen kwaad, en wat
# al binnen is blijft staan voor de volgende poging.
haal_op() {
  sudo env "PATH=$PATH" "APT_CONFIG=$alleen_ophalen" \
    timeout --kill-after=5 "$1" npx playwright install-deps chromium webkit
}

# Normaal duurt ophalen 10 tot 20 s. Lukt het niet in 60 s, dan gaat de eigen
# server van de runner (priority:1) uit de lijst en neemt archive.ubuntu.com
# het over; die deed er op twaalf runners 9 tot 42 s over.
if ! haal_op 60; then
  echo "::notice::Niet binnen 60 s opgehaald bij de server van de runner, verder via archive.ubuntu.com"
  sudo sed -i '/priority:1$/d' /etc/apt/apt-mirrors.txt || true
  haal_op 180 || echo "::warning::Ook daar niet binnen 180 s opgehaald, de rest komt zonder limiet"
fi

# Installeert wat hierboven is opgehaald. Ontbreekt er dan nog iets, dan haalt
# deze regel de rest op zonder limiet, en een echte fout komt hier boven.
npx playwright install --with-deps chromium webkit
