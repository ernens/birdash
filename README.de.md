# BirdStation

[![Release](https://img.shields.io/github/v/release/ernens/birdash?label=version&color=2ea26f)](https://github.com/ernens/birdash/releases)
[![Tests](https://img.shields.io/github/actions/workflow/status/ernens/birdash/ci.yml?branch=main&label=tests)](https://github.com/ernens/birdash/actions/workflows/ci.yml)
[![MIT licence](https://img.shields.io/badge/Lizenz-MIT-2ea26f.svg)](LICENSE)

[English](README.md) | [Français](README.fr.md) | **Deutsch** | [Nederlands](README.nl.md)

**Ein Raspberry Pi und ein Mikrofon sagen Ihnen, welche Vögel rund um Ihr Zuhause singen, Tag und Nacht.**

BirdStation nimmt den Ton auf, erkennt die Vögel mit BirdNET und Perch, bewahrt jeden Gesang zum Nachhören auf und zeigt alles auf einer Website, die auf Ihrem Pi läuft. Kein Konto, kein Abo, keine Cloud: Einmal eingerichtet, arbeitet die Erkennung ohne Internet.

<img src="screenshots/de/overview.webp" width="100%" alt="Startseite: der Tag im Vergleich zu den üblichen, der Vogel des Tages, was gerade singt und die Neuigkeiten der Woche">

[Was Sie bekommen](#was-sie-bekommen) · [Rundgang](#rundgang-durch-die-seiten) · [Detektoren](#die-detektoren) · [Hardware](#hardware) · [Installieren](#installieren) · [Aktualisieren](#aktualisieren) · [Von außen](#ihre-station-von-außen-sehen) · [Datenschutz](#datenschutz) · [Lizenzen](#lizenzen) · [Mitmachen](#mitmachen)

## Was Sie bekommen

- **Zwei Detektoren, die sich gegenseitig prüfen.** Was nur einer von beiden zu hören glaubt, wird verworfen, außer er ist sich sehr sicher. BirdNET V2.4, BirdNET V3 und Perch V2 lassen sich auf sechs Arten kombinieren.
- **Jeder Gesang lässt sich nachhören**, mit Spektrogramm und einem Rahmen um den Ruf. Sie bestätigen oder lehnen ab, mit einer Taste, einzeln oder in Serie. Ist es ein anderer Vogel, nennen Sie ihn: Die Modelle sagen, was sie sonst noch hören.
- **Ehrliche Zahlen.** Tage ohne Aufnahme und Wechsel des Detektors sind gekennzeichnet, eine nie bestätigte Art wird als solche gezeigt, und die Station kann messen, wie oft sie recht hat.
- **Jahre an Geschichte**: Ankunft und Abzug, Jahreszeiten, selten gehörte Arten, Lebensliste, Einfluss des Wetters, Zugkalender für Ihre Region.
- **Nachrichten, wenn es zählt**: eine neue Art, eine seltene, ein zurückgekehrter Zugvogel oder eine Station, die nicht mehr zuhört.
- **Eine Website für das ganze Haus**, auf Telefon, Computer oder Wandbildschirm, auf Deutsch, Englisch, Französisch, Niederländisch, Spanisch und Italienisch, mit Artnamen in 36 Sprachen und 22 Designs.

## Rundgang durch die Seiten

### Startseite

Die **Startseite** vergleicht den Tag mit den üblichen zur gleichen Stunde, stellt einen Vogel in den Mittelpunkt, sagt, was gerade singt, und bietet die klarste Aufnahme des Tages. **Heute** geht den Tag Art für Art durch: hören, ansehen, an Ort und Stelle bestätigen oder ablehnen, für heute oder jeden vergangenen Tag.

<img src="screenshots/de/today.webp" width="100%" alt="Heute: der Tag Stunde für Stunde, Gesänge zum Prüfen und eine Karte pro Art">

### Hören und genauer hinsehen

Ein Klick auf ein Spektrogramm öffnet es groß: Zoom, langsame Wiedergabe, Schleife, Filter und die Stelle, an der das Modell den Vogel gehört hat. Die Skala zeigt Dezibel über dem Hintergrundgeräusch. Eine Referenzaufnahme von [Xeno-canto](https://xeno-canto.org) kann darunter stehen, im gleichen Maßstab, mit den ähnlich klingenden Arten daneben.

<img src="screenshots/de/spectro-modal.webp" width="100%" alt="Vergrößertes Spektrogramm mit dem Rahmen um den Ruf und den Hörwerkzeugen">

### Prüfen

Die Station legt beiseite, was seltsam wirkt: einen Tagvogel mitten in der Nacht, einen Zugvogel außerhalb der Saison, eine Art von einem anderen Kontinent, eine schwache, einzelne Erkennung. Sie gehen sie einzeln durch, nach Gruppen oder in einer Übersicht, die die Gesänge einer Art nebeneinander im gleichen Maßstab zeigt.

<img src="screenshots/de/review-sheet.webp" width="100%" alt="Zu prüfen: die Gesänge einer Art nebeneinander in der Übersicht">

### Arten

Jede Art hat ihre Seite: Fotos, Größe, Status, beste Aufnahmen, Stunden, Monate, Jahre und Ihre Notizen. Dazu kommen die **Lebensliste**, die **selten gehörten Arten**, die besten **Aufnahmen** und Ihre **Favoriten**. **Kuriositäten** versammelt, was die Station Überraschendes gehört hat: Nächte, in denen ein Nachahmer dreißig Arten kopierte, Vögel, die im Dunkeln reisen, Irrtümer des Detektors.

<img src="screenshots/de/species.webp" width="100%" alt="Seite einer Art: Fotos, Zahlen, Links und Aufnahmen">

### Indikatoren

Die **Statistiken** zählen pro wirklich aufgenommenem Tag, damit ein Ausfall nicht wie ein Rückgang aussieht. Daneben: Biodiversität, Jahreszeiten, Phänologie, Wetter, Artengruppen und zwei Arten im Vergleich.

<img src="screenshots/de/stats.webp" width="100%" alt="Statistiken: Aktivität pro aufgenommenem Tag, mit markierten Detektorwechseln und Ausfällen">

**Vogelzug** stellt dem, was üblicherweise im Umkreis von 100 km durchzieht (aus zehn Jahren öffentlicher Beobachtungen), gegenüber, was Ihre Station hört.

<img src="screenshots/de/migrations.webp" width="100%" alt="Vogelzug: der Vogel, der gerade durchzieht, die bald erwarteten und die Wintergäste">

**Hörbericht** sagt, was die Station über ein Jahr, eine Jahreszeit oder einen Monat jemandem sagen kann, der nicht dabei war: die nach Gehör bestätigten Arten, getrennt von den nur gemeldeten, die Hörstunden, die Methode und die Grenzen. Er lässt sich drucken oder als PDF speichern.

**Aufnahmegeräte** nimmt die Karte eines AudioMoth, eines Song Meter oder jedes Geräts auf, dessen Dateien das Datum im Namen tragen. Die Station prüft, was darauf ist, wertet es hinter ihrer eigenen Arbeit aus und hält die Vögel dieses Ortes getrennt, mit eigenem Bericht.

### Qualität und Modelle

Wie viele Erkennungen stimmen? Sie hören eine zufällige Auswahl, ohne die Antwort zu sehen, und die Station nennt eine Zahl mit ihrer Fehlerspanne. **Modelle** zeigt, was jeder Detektor findet und die anderen verpassen, und lässt ein neues Modell testweise mithören, ohne etwas zu speichern.

<img src="screenshots/de/models.webp" width="100%" alt="Modelle: Arten, die beide Detektoren oder nur einer gefunden hat, und das Modell im Test">

### Auf dem Telefon

<img src="screenshots/phone.webp" width="100%" alt="Vier Seiten auf einem Telefon">

### Designs

Zwanzig Designs, dunkel und hell, und eines, das Ihrem Gerät folgt. [Wie sie gemacht sind](docs/THEMES.md) (auf Englisch).

<img src="screenshots/themes.webp" width="100%" alt="Die Startseite in sechs Designs">

<details>
<summary><b>Alle anderen Seiten in Bildern</b> (auf Englisch)</summary>

| | |
|---|---|
| **Wandbildschirm**<br><img src="screenshots/en/liveboard.webp" width="100%" alt="Wandbildschirm"> | **Wandbildschirm, Mosaik**<br><img src="screenshots/en/dashboard-kiosk.webp" width="100%" alt="Wandbildschirm, Mosaik"> |
| **Kalender**<br><img src="screenshots/en/calendar.webp" width="100%" alt="Kalender"> | **Zeitverlauf**<br><img src="screenshots/en/timeline.webp" width="100%" alt="Zeitverlauf"> |
| **Erkennungen**<br><img src="screenshots/en/detections.webp" width="100%" alt="Erkennungen"> | **Zu prüfen, als Liste**<br><img src="screenshots/en/review.webp" width="100%" alt="Zu prüfen, als Liste"> |
| **Teilen**<br><img src="screenshots/en/share.webp" width="100%" alt="Teilen"> | **Kuriositäten**<br><img src="screenshots/en/curiosities.webp" width="100%" alt="Kuriositäten"> |
| **Lebensliste**<br><img src="screenshots/en/lifelist.webp" width="100%" alt="Lebensliste"> | **Selten gehört**<br><img src="screenshots/en/rarities.webp" width="100%" alt="Selten gehört"> |
| **Aufnahmen**<br><img src="screenshots/en/recordings.webp" width="100%" alt="Aufnahmen"> | **Favoriten**<br><img src="screenshots/en/favorites.webp" width="100%" alt="Favoriten"> |
| **Biodiversität**<br><img src="screenshots/en/biodiversity.webp" width="100%" alt="Biodiversität"> | **Jahreszeiten**<br><img src="screenshots/en/comparison.webp" width="100%" alt="Jahreszeiten"> |
| **Phänologie**<br><img src="screenshots/en/phenology.webp" width="100%" alt="Phänologie"> | **Wetter und Vögel**<br><img src="screenshots/en/weather.webp" width="100%" alt="Wetter und Vögel"> |
| **Zwei Arten vergleichen**<br><img src="screenshots/en/compare.webp" width="100%" alt="Zwei Arten vergleichen"> | **Gruppenanalyse**<br><img src="screenshots/en/analyses.webp" width="100%" alt="Gruppenanalyse"> |
| **Qualität**<br><img src="screenshots/en/quality.webp" width="100%" alt="Qualität"> | **Live-Verarbeitung**<br><img src="screenshots/en/dashboard.webp" width="100%" alt="Live-Verarbeitung"> |
| **Monitoring**<br><img src="screenshots/en/system.webp" width="100%" alt="Monitoring"> | **Bereinigung**<br><img src="screenshots/en/purge.webp" width="100%" alt="Bereinigung"> |
| **Einstellungen, Erkennung**<br><img src="screenshots/en/settings-detection.webp" width="100%" alt="Einstellungen, Erkennung"> | **Einstellungen, Audio**<br><img src="screenshots/en/settings-audio.webp" width="100%" alt="Einstellungen, Audio"> |
| **Einstellungen, Benachrichtigungen**<br><img src="screenshots/en/settings-notif.webp" width="100%" alt="Einstellungen, Benachrichtigungen"> | **Einstellungen, Station**<br><img src="screenshots/en/settings-station.webp" width="100%" alt="Einstellungen, Station"> |
| **Einstellungen, Dienste**<br><img src="screenshots/en/settings-services.webp" width="100%" alt="Einstellungen, Dienste"> | **Einstellungen, Arten**<br><img src="screenshots/en/settings-species.webp" width="100%" alt="Einstellungen, Arten"> |
| **Einstellungen, Sicherung**<br><img src="screenshots/en/settings-backup.webp" width="100%" alt="Einstellungen, Sicherung"> | **Einstellungen, Datenbank**<br><img src="screenshots/en/settings-database.webp" width="100%" alt="Einstellungen, Datenbank"> |
| **Hörbericht**<br><img src="screenshots/en/report.webp" width="100%" alt="Hörbericht"> | **Aufnahmegeräte**<br><img src="screenshots/en/recorders.webp" width="100%" alt="Aufnahmegeräte"> |

</details>

Die Bilder stammen von einer echten Station; Name und Standort sind ersetzt. Die Vogelfotos gehören ihren Urhebern, genannt in [CREDITS.md](screenshots/CREDITS.md).

## Die Detektoren

| Detektor | Hört in Abschnitten von | Zeit für 45 s Ton auf einem Pi 5 | Lizenz |
|---|---|---|---|
| **BirdNET V2.4** | 3 s | etwa 3 s | CC BY-NC-SA 4.0, keine kommerzielle Nutzung |
| **Perch V2** (Google) | 5 s | etwa 6 s | Apache 2.0 |
| **BirdNET V3** | 3 s | etwa 5,6 s | Apache 2.0 und die Nutzungsregeln von BirdNET |

**BirdNET V2.4 + Perch** richtet der Installer ein, und das empfehlen wir. Ist sich Perch zu weniger als 85 % sicher, muss BirdNET denselben Vogel im selben Moment gehört haben, sonst wird die Erkennung verworfen. Das beseitigt das meiste an Wind und Motoren, die für Gänse oder Raben gehalten werden.

**BirdNET V3** erschien im November 2026. Es wird unter **Einstellungen → Erkennung** heruntergeladen (99 MB) und arbeitet allein, mit Perch oder mit V2.4. Testen Sie es zuerst: Es hört neben Ihren gewohnten Modellen mit und ändert nichts an Ihren Erkennungen, bis Sie gesehen haben, was es bei Ihnen bringt. Seine Geschwindigkeit wurde nur auf einem Pi 5 gemessen.

Vor den Modellen können zwei Filter Aufnahmen mit einer **menschlichen Stimme** oder einem **bellenden Hund** verwerfen. Danach verwirft eine **regionale Liste** Arten, die um diese Jahreszeit nicht in Ihrer Nähe leben.

Perch gibt es in drei Größen, die der Installer passend zu Ihrem Pi wählt: [die Dateien und ihre Messwerte](https://huggingface.co/ernensbjorn/perch-v2-int8-tflite).

## Arbeitet zusammen mit

- **[BirdWeather](https://app.birdweather.com)**: Ihre Erkennungen und ihre Töne, wenn Sie eine Stationsnummer angeben.
- **[eBird](https://ebird.org)**: was in Ihrer Umgebung gesehen wird, mit einem kostenlosen Schlüssel.
- **[Observation.org](https://observation.org)**, Observations.be und Waarnemingen.be: Die Seite Teilen bereitet vor, was Sie nach Gehör bestätigt haben, eine Beobachtung pro Art und Tag, mit ihrem Ton. Sie übergeben sie selbst; der Import wurde auf Observations.be ausprobiert.
- **[Raven](https://www.ravensoundsoftware.com)** und **[Audacity](https://www.audacityteam.org)**: Die Seite Erkennungen exportiert bis zu 200 Ausschnitte mit jedem Gesang markiert, oder die ganze Tabelle mit Ihren Antworten, den gehörten Stunden und den Einstellungen der Station.
- **Telegram, ntfy, Discord, E-Mail und hundert anderen**, über [Apprise](https://github.com/caronc/apprise), mit dem Foto des Vogels und einer Zusammenfassung jeden Montag.
- **Home Assistant** und jedem MQTT-Server: jede Erkennung, und die Station meldet sich selbst an.
- **Prometheus und Grafana**: Messwerte unter `/birds/api/metrics`.
- **Ihrem Sicherungsort**: USB-Laufwerk oder Ordner, NAS (NFS, SMB, SFTP, WebDAV), S3 oder Google Drive.

## Hardware

| | Empfohlen | Geht auch |
|---|---|---|
| Raspberry Pi | Pi 5, 4 oder 8 GB | Pi 4; Pi 3 mit der leichten Version von Perch |
| System | Raspberry Pi OS 64-Bit, Bookworm oder Trixie | |
| Speicher | SSD | SD-Karte: Der Installer bewahrt die Töne dann 30 Tage auf |
| Mikrofon | jedes USB-Mikrofon, oder eine USB-Soundkarte und ein Mikrofon | |

Ein Ansteckmikrofon mit vierpoligem Stecker (TRRS) braucht an den meisten USB-Soundkarten einen Adapter von TRRS auf TRS. Der Platz zählt mehr als der Preis: draußen, geschützt vor Regen und Wind, fern der Straße.

## Installieren

Auf einem Raspberry Pi mit Internetverbindung, als Ihr gewohnter Benutzer:

```bash
curl -sSL https://raw.githubusercontent.com/ernens/birdash/main/bootstrap.sh | bash
```

Öffnen Sie dann `http://ihrpi.local/birds/`. Ein kurzer Assistent fragt nach dem Standort der Station und ihrem Mikrofon.

Der Installer legt alles in `~/birdash` ab: Node.js, Python, Caddy, die Datenbanken, die Modelle und die Dienste. Er schätzt den Standort der Station einmalig anhand Ihrer Internetadresse, mit [ipapi.co](https://ipapi.co); korrigieren Sie ihn auf der Karte.

<details>
<summary><b>Einzelheiten und andere Wege</b></summary>

**Zum Lesen vor dem Ausführen**, dasselbe von Hand:

```bash
git clone https://github.com/ernens/birdash.git ~/birdash
cd ~/birdash
./install.sh            # fragt vor dem Start; --yes fragt nicht
```

**Ohne BirdNET V2.4**, dessen Lizenz die kommerzielle Nutzung verbietet:

```bash
curl -sSL https://raw.githubusercontent.com/ernens/birdash/main/bootstrap.sh | BIRDASH_SKIP_BIRDNET=1 bash
```

**`sudo` ohne Passwort.** Ein auf der Website gestartetes Update hat keine Tastatur, um ein Passwort einzugeben. Der Installer bietet an, es für Ihren Benutzer zu erlauben (`/etc/sudoers.d/010_pi-nopasswd`). Wer sich als dieser Benutzer anmelden kann, hat dann alle Rechte auf dem Pi: Bewahren Sie Passwort und Schlüssel gut auf.

**Wenig Arbeitsspeicher.** Bis 4 GB richtet der Installer komprimierten Speicher ein (`scripts/configure_zram.sh`).

**Das Terminal der Website** ist installiert, aber ausgeschaltet. Es braucht ein Passwort: Einstellungen → Station, dann Einstellungen → Dienste.

</details>

## Aktualisieren

Erscheint eine Version, zeigt ein Band sie oben auf den Seiten mit ihren Neuerungen an: installieren, später oder überspringen. Die Station prüft sich nach dem Neustart, und wenn etwas fehlschlägt, bringt ein Klick die vorherige Version zurück.

Im Terminal:

```bash
bash ~/birdash/scripts/update.sh      # auf die neueste Version
```

Was sich geändert hat: [CHANGELOG.md](CHANGELOG.md) (auf Englisch).

## Ihre Station von außen sehen

So wie sie installiert ist, kann jeder in Ihrem Heimnetz die Station ansehen **und ändern**, ohne Anmeldung. **Öffnen Sie sie in diesem Zustand niemals zum Internet.**

1. Legen Sie unter **Einstellungen → Station → Sicherheit & Zugriff** einen Namen und ein Passwort an und wählen Sie dann **Öffentliches Lesen** (alle sehen, nur Sie ändern) oder **Geschützt** (Anmeldung für alles).
2. Setzen Sie eine verschlüsselte Verbindung davor. Ein Tunnel erledigt das, ohne Ihren Router zu öffnen: [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/), [Tailscale](https://tailscale.com/kb/1223/funnel). Richten Sie ihn auf `http://localhost:80`.

Im offenen Zustand antwortet die Station nur auf ihre IP-Adresse und auf die Namen eines Heimnetzes. Wenn Sie sie dort unter einem eigenen Namen öffnen, tragen Sie ihn in derselben Karte ein, **Weitere Namen der Station**.

Beim **Öffentlichen Lesen** kann jeder die Aufnahmen hören. Denken Sie an die Stimmen, die sie enthalten können: Der Stimmenfilter unter Einstellungen → Erkennung verwirft solche Aufnahmen.

## Datenschutz

BirdStation sendet keine Nutzungsstatistik und hat keinen eigenen Server. Wenn Sie zustimmen, und nur dann, lädt Ihre Station einmal im Monat eine kleine Datei von GitHub, dessen öffentlicher Downloadzähler sagt, wie viele Stationen es gibt: Über Ihre wird nichts gesendet (Einstellungen → Station). Erkennungen und Aufnahmen bleiben auf Ihrem Pi und verlassen ihn nur durch das, was Sie einrichten: BirdWeather, Benachrichtigungen, MQTT, Sicherung oder eine Fehlermeldung.

Um zu arbeiten, fragt die Station das Wetter bei Open-Meteo ab, den Vogelzug bei GBIF und, mit einem Schlüssel, die Beobachtungen bei eBird: Diese erhalten ihren Standort. Fotos und Texte kommen von iNaturalist, Wikipedia und Wikidata, Kartenbilder von OpenStreetMap, die Schriften der Seiten von Google Fonts, neue Versionen von GitHub. Die Gesänge und Rufe zum Vergleichen kommen von Xeno-canto, gefunden über GBIF.

Ihr Mikrofon hört auch Menschen. In vielen Ländern gelten Regeln für Aufnahmen von Nachbarn oder der Straße: Stellen Sie es mit Bedacht auf, und schalten Sie den Stimmenfilter ein.

## Lizenzen

Der Code steht unter der [MIT-Lizenz](LICENSE). Für das, was er nutzt, gilt das nicht immer:

- **BirdNET V2.4**, dessen leichte Version auch in `engine/models` liegt, steht unter [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/): **keine kommerzielle Nutzung**. BirdNET ist ein Projekt des Cornell Lab of Ornithology und der Technischen Universität Chemnitz ([BirdNET-Analyzer](https://github.com/birdnet-team/BirdNET-Analyzer)).
- **BirdNET V3** steht unter Apache 2.0, mit Nutzungsregeln, die Sie beim Herunterladen annehmen.
- **Perch V2** und **YAMNet** (Stimmen und Hunde) sind Modelle von Google unter Apache 2.0.
- **Vogelfotos** bleiben unter der Lizenz ihres Urhebers, oft ohne kommerzielle Nutzung.

## Mitmachen

- [Einen Fehler melden](https://github.com/ernens/birdash/issues), oder über den roten Käfer oben auf der Website.
- [Fragen, vorschlagen, Ihre Station zeigen](https://github.com/ernens/birdash/discussions).
- Den Code ändern: [CONTRIBUTING.md](CONTRIBUTING.md) für den Anfang (auf Englisch), [ARCHITECTURE.de.md](ARCHITECTURE.de.md), um zu verstehen, wie alles zusammenhält.
- Ein Sicherheitsproblem melden: [SECURITY.md](.github/SECURITY.md) (auf Englisch).
