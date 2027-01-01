# BirdStation

[![Release](https://img.shields.io/github/v/release/ernens/birdash?label=version&color=2ea26f)](https://github.com/ernens/birdash/releases)
[![Tests](https://img.shields.io/github/actions/workflow/status/ernens/birdash/ci.yml?branch=main&label=tests)](https://github.com/ernens/birdash/actions/workflows/ci.yml)
[![MIT licence](https://img.shields.io/badge/licentie-MIT-2ea26f.svg)](LICENSE)

[English](README.md) | [Français](README.fr.md) | [Deutsch](README.de.md) | **Nederlands**

**Een Raspberry Pi en een microfoon vertellen u welke vogels er rond uw huis zingen, dag en nacht.**

BirdStation neemt het geluid op, herkent de vogels met BirdNET en Perch, bewaart elk lied om het opnieuw te beluisteren, en toont alles op een site die op uw Pi draait. Geen account, geen abonnement, geen cloud: eenmaal geïnstalleerd werkt de detectie zonder internet.

<img src="screenshots/nl/overview.webp" width="100%" alt="Startpagina: de dag vergeleken met de gebruikelijke, de vogel in de kijker, wat er nu zingt en het nieuws van de week">

[Wat u krijgt](#wat-u-krijgt) · [Rondleiding](#rondleiding-langs-de-paginas) · [Detectoren](#de-detectoren) · [Hardware](#hardware) · [Installeren](#installeren) · [Bijwerken](#bijwerken) · [Van buitenaf](#uw-station-van-buitenaf-bekijken) · [Privacy](#privacy) · [Licenties](#licenties) · [Meedoen](#meedoen)

## Wat u krijgt

- **Twee detectoren die elkaar controleren.** Wat maar één van beide denkt te horen, valt weg, tenzij die heel zeker is. BirdNET V2.4, BirdNET V3 en Perch V2 kunnen op zes manieren worden gecombineerd.
- **Elk lied kan opnieuw worden beluisterd**, met zijn spectrogram en een kader rond de roep. U bevestigt of wijst af met één toets, een voor een of in reeks. Is het een andere vogel, dan noemt u hem: de modellen zeggen wat ze nog horen.
- **Eerlijke cijfers.** Dagen zonder opname en wissels van detector zijn aangeduid, een soort die niemand heeft bevestigd wordt zo getoond, en het station kan meten hoe vaak het gelijk heeft.
- **Jaren geschiedenis**: aankomst en vertrek, seizoenen, weinig gehoorde soorten, levenslijst, invloed van het weer, trekkalender voor uw streek.
- **Berichten wanneer het telt**: een nieuwe soort, een zeldzame, een trekvogel die terug is, of een station dat niet meer luistert.
- **Een site voor het hele gezin**, op telefoon, computer of wandscherm, in het Nederlands, Engels, Frans, Duits, Spaans en Italiaans, met soortnamen in 36 talen en 22 thema's.

## Rondleiding langs de pagina's

### Start

De **startpagina** vergelijkt de dag met de gebruikelijke op hetzelfde uur, zet één vogel in de kijker, zegt wat er nu zingt en biedt de helderste opname van de dag. **Vandaag** neemt de dag soort per soort: luisteren, kijken, ter plaatse bevestigen of afwijzen, voor vandaag of elke voorbije dag.

<img src="screenshots/nl/today.webp" width="100%" alt="Vandaag: de dag uur per uur, liederen om te controleren en een kaart per soort">

### Luisteren en van dichtbij kijken

Eén klik op een spectrogram opent het groot: zoom, vertraagd afspelen, lus, filters, en de plaats waar het model de vogel heeft gehoord. De schaal is in decibel boven het achtergrondgeluid. Een referentieopname van [Xeno-canto](https://xeno-canto.org) kan eronder staan, op dezelfde schaal, met de soorten die erop lijken ernaast.

<img src="screenshots/nl/spectro-modal.webp" width="100%" alt="Vergroot spectrogram met het kader rond de roep en de luisterhulpmiddelen">

### Controleren

Het station legt opzij wat vreemd lijkt: een dagvogel midden in de nacht, een trekvogel buiten het seizoen, een soort van een ander continent, een zwakke en alleenstaande detectie. U overloopt ze een voor een, per groep, of in een overzicht dat de liederen van één soort naast elkaar toont op dezelfde schaal.

<img src="screenshots/nl/review-sheet.webp" width="100%" alt="Te controleren: de liederen van één soort naast elkaar in het overzicht">

### Soorten

Elke soort heeft haar pagina: foto's, grootte, status, beste opnames, uren, maanden, jaren en uw notities. Daarrond: de **levenslijst**, de **weinig gehoorde soorten**, de beste **opnames** en uw **favorieten**. **Bijzonderheden** verzamelt het verrassende dat het station hoorde: nachten waarin een nabootser dertig soorten imiteerde, vogels die in het donker reizen, vergissingen van de detector.

<img src="screenshots/nl/species.webp" width="100%" alt="Pagina van een soort: foto's, cijfers, links en opnames">

### Indicatoren

De **statistieken** tellen per werkelijk opgenomen dag, zodat een storing niet op een achteruitgang lijkt. Daarnaast: biodiversiteit, seizoenen, fenologie, weer, groepen van soorten, en twee soorten vergeleken.

<img src="screenshots/nl/stats.webp" width="100%" alt="Statistieken: activiteit per opgenomen dag, met de wissels van detector en de storingen aangeduid">

**Vogeltrek** zet wat er gewoonlijk binnen 100 km voorbijtrekt, volgens tien jaar openbare waarnemingen, naast wat uw station hoort.

<img src="screenshots/nl/migrations.webp" width="100%" alt="Vogeltrek: de vogel die nu voorbijtrekt, de binnenkort verwachte en de wintergasten">

**Luisterrapport** zegt wat het station over een jaar, een seizoen of een maand kan zeggen aan iemand die er niet bij was: de op gehoor bevestigde soorten, apart van de alleen gemelde, de luisteruren, de methode en de grenzen. Het is af te drukken of als pdf te bewaren.

**Recorders** neemt de kaart op van een AudioMoth, een Song Meter of elk toestel waarvan de bestanden de datum in hun naam dragen. Het station kijkt wat erop staat, analyseert het na zijn eigen werk, en houdt de vogels van die plek apart, met een eigen rapport.

### Kwaliteit en modellen

Hoeveel detecties zijn juist? U beluistert een willekeurige trekking zonder het antwoord te zien, en het station geeft een cijfer met zijn foutmarge. **Modellen** toont wat elke detector vindt en de andere missen, en laat een nieuw model op proef meeluisteren zonder iets te bewaren.

<img src="screenshots/nl/models.webp" width="100%" alt="Modellen: soorten gevonden door beide detectoren of door één, en het model op proef">

### Op een telefoon

<img src="screenshots/phone.webp" width="100%" alt="Vier pagina's op een telefoon">

### Thema's

Twintig thema's, donker en licht, plus een dat uw toestel volgt. [Hoe ze gemaakt zijn](docs/THEMES.md) (in het Engels).

<img src="screenshots/themes.webp" width="100%" alt="De startpagina in zes thema's">

<details>
<summary><b>Alle andere pagina's in beeld</b> (in het Engels)</summary>

| | |
|---|---|
| **Wandscherm**<br><img src="screenshots/en/liveboard.webp" width="100%" alt="Wandscherm"> | **Wandscherm, mozaïek**<br><img src="screenshots/en/dashboard-kiosk.webp" width="100%" alt="Wandscherm, mozaïek"> |
| **Kalender**<br><img src="screenshots/en/calendar.webp" width="100%" alt="Kalender"> | **Tijdlijn**<br><img src="screenshots/en/timeline.webp" width="100%" alt="Tijdlijn"> |
| **Detecties**<br><img src="screenshots/en/detections.webp" width="100%" alt="Detecties"> | **Te controleren, als lijst**<br><img src="screenshots/en/review.webp" width="100%" alt="Te controleren, als lijst"> |
| **Delen**<br><img src="screenshots/en/share.webp" width="100%" alt="Delen"> | **Bijzonderheden**<br><img src="screenshots/en/curiosities.webp" width="100%" alt="Bijzonderheden"> |
| **Levenslijst**<br><img src="screenshots/en/lifelist.webp" width="100%" alt="Levenslijst"> | **Weinig gehoord**<br><img src="screenshots/en/rarities.webp" width="100%" alt="Weinig gehoord"> |
| **Opnames**<br><img src="screenshots/en/recordings.webp" width="100%" alt="Opnames"> | **Favorieten**<br><img src="screenshots/en/favorites.webp" width="100%" alt="Favorieten"> |
| **Biodiversiteit**<br><img src="screenshots/en/biodiversity.webp" width="100%" alt="Biodiversiteit"> | **Seizoenen**<br><img src="screenshots/en/comparison.webp" width="100%" alt="Seizoenen"> |
| **Fenologie**<br><img src="screenshots/en/phenology.webp" width="100%" alt="Fenologie"> | **Weer en vogels**<br><img src="screenshots/en/weather.webp" width="100%" alt="Weer en vogels"> |
| **Twee soorten vergelijken**<br><img src="screenshots/en/compare.webp" width="100%" alt="Twee soorten vergelijken"> | **Groepsanalyse**<br><img src="screenshots/en/analyses.webp" width="100%" alt="Groepsanalyse"> |
| **Kwaliteit**<br><img src="screenshots/en/quality.webp" width="100%" alt="Kwaliteit"> | **Live verwerking**<br><img src="screenshots/en/dashboard.webp" width="100%" alt="Live verwerking"> |
| **Monitoring**<br><img src="screenshots/en/system.webp" width="100%" alt="Monitoring"> | **Opschonen**<br><img src="screenshots/en/purge.webp" width="100%" alt="Opschonen"> |
| **Instellingen, detectie**<br><img src="screenshots/en/settings-detection.webp" width="100%" alt="Instellingen, detectie"> | **Instellingen, audio**<br><img src="screenshots/en/settings-audio.webp" width="100%" alt="Instellingen, audio"> |
| **Instellingen, meldingen**<br><img src="screenshots/en/settings-notif.webp" width="100%" alt="Instellingen, meldingen"> | **Instellingen, station**<br><img src="screenshots/en/settings-station.webp" width="100%" alt="Instellingen, station"> |
| **Instellingen, diensten**<br><img src="screenshots/en/settings-services.webp" width="100%" alt="Instellingen, diensten"> | **Instellingen, soorten**<br><img src="screenshots/en/settings-species.webp" width="100%" alt="Instellingen, soorten"> |
| **Instellingen, back-up**<br><img src="screenshots/en/settings-backup.webp" width="100%" alt="Instellingen, back-up"> | **Instellingen, database**<br><img src="screenshots/en/settings-database.webp" width="100%" alt="Instellingen, database"> |
| **Luisterrapport**<br><img src="screenshots/en/report.webp" width="100%" alt="Luisterrapport"> | **Recorders**<br><img src="screenshots/en/recorders.webp" width="100%" alt="Recorders"> |

</details>

De beelden komen van een echt station; de naam en de plaats zijn vervangen. De vogelfoto's zijn van hun auteurs, genoemd in [CREDITS.md](screenshots/CREDITS.md).

## De detectoren

| Detector | Luistert per | Tijd voor 45 s geluid op een Pi 5 | Licentie |
|---|---|---|---|
| **BirdNET V2.4** | 3 s | ongeveer 3 s | CC BY-NC-SA 4.0, geen commercieel gebruik |
| **Perch V2** (Google) | 5 s | ongeveer 6 s | Apache 2.0 |
| **BirdNET V3** | 3 s | ongeveer 5,6 s | Apache 2.0 en de gebruiksregels van BirdNET |

**BirdNET V2.4 + Perch** is wat het installatieprogramma instelt, en wat wij aanraden. Is Perch minder dan 85 % zeker, dan moet BirdNET dezelfde vogel op hetzelfde moment hebben gehoord, anders valt de detectie weg. Dat verwijdert het meeste van de wind en de motoren die voor ganzen of raven worden aangezien.

**BirdNET V3** verscheen in november 2026. U downloadt het in **Instellingen → Detectie** (99 MB) en het werkt alleen, met Perch of met V2.4. Begin met de proef: het luistert mee naast uw gewone modellen en verandert niets aan uw detecties, tot u hebt gezien wat het bij u oplevert. De snelheid is alleen op een Pi 5 gemeten.

Vóór de modellen kunnen twee filters opnames met een **menselijke stem** of een **blaffende hond** weglaten. Erna laat een **regionale lijst** soorten weg die in deze tijd van het jaar niet bij u in de buurt leven.

Perch bestaat in drie groottes, door het installatieprogramma gekozen voor uw Pi: [de bestanden en hun metingen](https://huggingface.co/ernensbjorn/perch-v2-int8-tflite).

## Werkt samen met

- **[BirdWeather](https://app.birdweather.com)**: uw detecties en hun geluiden, als u een stationsnummer geeft.
- **[eBird](https://ebird.org)**: wat er rond u wordt gezien, met een gratis sleutel.
- **[Observation.org](https://observation.org)**, met Waarnemingen.be en Observations.be: de pagina Delen maakt klaar wat u op gehoor hebt bevestigd, één waarneming per soort en per dag, met het geluid. U geeft het zelf door; de import is geprobeerd op Observations.be.
- **[Raven](https://www.ravensoundsoftware.com)** en **[Audacity](https://www.audacityteam.org)**: de pagina Detecties exporteert tot 200 fragmenten met elke zang gemarkeerd, of de hele tabel met uw antwoorden, de beluisterde uren en de instellingen van het station.
- **Telegram, ntfy, Discord, e-mail en honderd andere**, via [Apprise](https://github.com/caronc/apprise), met de foto van de vogel en elke maandag een samenvatting.
- **Home Assistant** en elke MQTT-server: elke detectie, en het station meldt zichzelf aan.
- **Prometheus en Grafana**: metingen op `/birds/api/metrics`.
- **Uw plaats voor back-ups**: USB-schijf of map, NAS (NFS, SMB, SFTP, WebDAV), S3 of Google Drive.

## Hardware

| | Aanbevolen | Werkt ook |
|---|---|---|
| Raspberry Pi | Pi 5, 4 of 8 GB | Pi 4; Pi 3 met de lichte versie van Perch |
| Systeem | Raspberry Pi OS 64-bit, Bookworm of Trixie | |
| Opslag | SSD | SD-kaart: het installatieprogramma bewaart de geluiden dan 30 dagen |
| Microfoon | elke USB-microfoon, of een USB-geluidskaart en een microfoon | |

Een dasspeldmicrofoon met een stekker met vier contacten (TRRS) heeft op de meeste USB-geluidskaarten een adapter van TRRS naar TRS nodig. De plaats telt meer dan de prijs: buiten, beschut tegen regen en wind, ver van de weg.

## Installeren

Op een Raspberry Pi met internetverbinding, als uw gewone gebruiker:

```bash
curl -sSL https://raw.githubusercontent.com/ernens/birdash/main/bootstrap.sh | bash
```

Open daarna `http://uwpi.local/birds/`. Een korte assistent vraagt de plaats van het station en zijn microfoon.

Het installatieprogramma zet alles in `~/birdash`: Node.js, Python, Caddy, de databases, de modellen en de diensten. Het schat de plaats van het station eenmalig aan de hand van uw internetadres, met [ipapi.co](https://ipapi.co); verbeter ze op de kaart.

<details>
<summary><b>Details en andere manieren</b></summary>

**Om eerst te lezen**, hetzelfde met de hand:

```bash
git clone https://github.com/ernens/birdash.git ~/birdash
cd ~/birdash
./install.sh            # vraagt voor het begint; --yes vraagt niet
```

**Zonder BirdNET V2.4**, waarvan de licentie commercieel gebruik verbiedt:

```bash
curl -sSL https://raw.githubusercontent.com/ernens/birdash/main/bootstrap.sh | BIRDASH_SKIP_BIRDNET=1 bash
```

**`sudo` zonder wachtwoord.** Een update vanaf de site heeft geen toetsenbord om een wachtwoord te typen. Het installatieprogramma stelt voor dit toe te staan voor uw gebruiker (`/etc/sudoers.d/010_pi-nopasswd`). Wie zich als deze gebruiker kan aanmelden, heeft dan alle rechten op de Pi: bewaar het wachtwoord en de sleutels goed.

**Weinig geheugen.** Tot 4 GB stelt het installatieprogramma gecomprimeerd geheugen in (`scripts/configure_zram.sh`).

**De terminal van de site** is geïnstalleerd maar uitgeschakeld. Hij heeft een wachtwoord nodig: Instellingen → Station, dan Instellingen → Diensten.

</details>

## Bijwerken

Komt er een versie uit, dan toont een balk die bovenaan de pagina's, met het nieuws erin: installeren, later of overslaan. Het station controleert zichzelf na de herstart, en als er iets misgaat, brengt één klik de vorige versie terug.

Vanuit een terminal:

```bash
bash ~/birdash/scripts/update.sh      # naar de nieuwste versie
```

Wat er veranderd is: [CHANGELOG.md](CHANGELOG.md) (in het Engels).

## Uw station van buitenaf bekijken

Zoals geïnstalleerd kan iedereen op uw thuisnetwerk het station bekijken **en wijzigen**, zonder aanmelden. **Stel het in deze toestand nooit open voor het internet.**

1. Maak in **Instellingen → Station → Beveiliging & toegang** een naam en een wachtwoord, en kies daarna **Publiek alleen-lezen** (iedereen kijkt, alleen u wijzigt) of **Beveiligd** (aanmelden voor alles).
2. Zet er een versleutelde verbinding voor. Een tunnel doet dat zonder uw router open te zetten: [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/), [Tailscale](https://tailscale.com/kb/1223/funnel). Richt hem op `http://localhost:80`.

In de open toestand antwoordt het station alleen op zijn IP-adres en op de namen van een thuisnetwerk. Opent u het daar onder een eigen naam, vul die dan in op dezelfde kaart, **Andere namen van het station**.

Bij **Publiek alleen-lezen** kan iedereen de opnames horen. Denk aan de stemmen die erin kunnen zitten: het stemfilter in Instellingen → Detectie laat zulke opnames weg.

## Privacy

BirdStation stuurt geen gebruiksstatistieken en heeft geen eigen server. Als u ermee instemt, en alleen dan, downloadt uw station één klein bestand per maand van GitHub, waarvan de openbare downloadteller zegt hoeveel stations er zijn: over het uwe wordt niets verstuurd (Instellingen → Station). Detecties en opnames blijven op uw Pi en verlaten hem alleen door wat u instelt: BirdWeather, meldingen, MQTT, back-up of een foutmelding.

Om te werken vraagt het station het weer aan Open-Meteo, de vogeltrek aan GBIF en, met een sleutel, de waarnemingen aan eBird: die ontvangen zijn plaats. Foto's en teksten komen van iNaturalist, Wikipedia en Wikidata, kaartbeelden van OpenStreetMap, de lettertypes van de pagina's van Google Fonts, nieuwe versies van GitHub. De zang en roep om mee te vergelijken komen van Xeno-canto, gevonden via GBIF.

Uw microfoon hoort ook mensen. In veel landen gelden regels voor het opnemen van buren of de straat: plaats hem met zorg, en zet het stemfilter aan.

## Licenties

De code valt onder de [MIT-licentie](LICENSE). Wat ze gebruikt, niet altijd:

- **BirdNET V2.4**, waarvan de lichte versie ook in `engine/models` staat, valt onder [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/): **geen commercieel gebruik**. BirdNET is een project van het Cornell Lab of Ornithology en de Technische Universiteit Chemnitz ([BirdNET-Analyzer](https://github.com/birdnet-team/BirdNET-Analyzer)).
- **BirdNET V3** valt onder Apache 2.0, met gebruiksregels die u aanvaardt bij het downloaden.
- **Perch V2** en **YAMNet** (stemmen en honden) zijn modellen van Google onder Apache 2.0.
- **Vogelfoto's** blijven onder de licentie van hun auteur, vaak zonder commercieel gebruik.

## Meedoen

- [Een fout melden](https://github.com/ernens/birdash/issues), of met de rode kever bovenaan de site.
- [Vragen, voorstellen, uw station tonen](https://github.com/ernens/birdash/discussions).
- De code wijzigen: [CONTRIBUTING.md](CONTRIBUTING.md) om te beginnen (in het Engels), [ARCHITECTURE.nl.md](ARCHITECTURE.nl.md) om te begrijpen hoe alles samenhangt.
- Een beveiligingsprobleem melden: [SECURITY.md](.github/SECURITY.md) (in het Engels).
