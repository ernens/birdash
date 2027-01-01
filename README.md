# BirdStation

[![Release](https://img.shields.io/github/v/release/ernens/birdash?label=release&color=2ea26f)](https://github.com/ernens/birdash/releases)
[![Tests](https://img.shields.io/github/actions/workflow/status/ernens/birdash/ci.yml?branch=main&label=tests)](https://github.com/ernens/birdash/actions/workflows/ci.yml)
[![MIT licence](https://img.shields.io/badge/licence-MIT-2ea26f.svg)](LICENSE)

**English** | [Français](README.fr.md) | [Deutsch](README.de.md) | [Nederlands](README.nl.md)

**A Raspberry Pi and a microphone tell you which birds sing around your home, day and night.**

BirdStation records the sound, names the birds with BirdNET and Perch, keeps every song to listen to again, and shows it all on a site that lives on your Pi. No account, no subscription, no cloud: once installed, the detection works without the internet.

<img src="screenshots/en/overview.webp" width="100%" alt="Home page: how the day compares with the usual ones, the headline bird, what sings right now and the news of the week">

[What you get](#what-you-get) · [Tour](#a-tour-of-the-pages) · [Detectors](#the-detectors) · [Hardware](#hardware) · [Install](#install) · [Update](#update) · [From outside](#see-your-station-from-outside) · [Privacy](#privacy) · [Licences](#licences) · [Take part](#take-part)

## What you get

- **Two detectors that check each other.** What only one of them believes it hears is dropped unless it is very sure. BirdNET V2.4, BirdNET V3 and Perch V2 can be combined in six ways.
- **Every song can be heard again**, with its spectrogram and a box around the call. You confirm or reject with one key, alone or in series. If it is another bird, you name it: the models say what else they hear.
- **Figures that stay honest.** Days without recording and changes of detector are marked, a species that nobody has confirmed says so, and the station can measure how often it is right.
- **Years of history**: arrivals and departures, seasons, seldom heard species, life list, effect of the weather, migration calendar for your region.
- **Messages when it matters**: a new species, a rare one, a migrant that is back, or a station that stopped listening.
- **A site for everyone at home**, on a phone, a computer or a wall screen, in English, French, German, Dutch, Spanish and Italian, with species names in 36 languages and 22 themes.

## A tour of the pages

### Home

**Home** compares the day with the usual ones at the same hour, puts one bird in the headline, says what sings right now, and offers the clearest recording of the day. **Today** takes the day species by species: listen, look, confirm or reject on the spot, for today or any past day.

<img src="screenshots/en/today.webp" width="100%" alt="Today: the day hour by hour, songs to check, and one card per species">

### Listen and look closer

One click on any spectrogram opens it large: zoom, slow playback, loop, filters, and the place where the model heard the bird. The scale is in decibels above the background noise. A reference recording from [Xeno-canto](https://xeno-canto.org) can stand under it, at the same scale, with the species that sound alike beside it.

<img src="screenshots/en/spectro-modal.webp" width="100%" alt="Enlarged spectrogram with the box around the call and the listening tools">

### Check

The station sets aside what looks odd: a day bird in the middle of the night, a migrant out of season, a species from another continent, an isolated and weak detection. You go through them one by one, by group, or on a sheet that lays the songs of one species side by side at the same scale.

<img src="screenshots/en/review-sheet.webp" width="100%" alt="To check: the songs of one species side by side on a sheet">

### Species

Each species has its page: photos, size, status, best recordings, hours, months, years, and your notes. Around it are the **life list**, the **seldom heard species**, the best **recordings** and your **favourites**. **Curiosities** gathers the surprising things the station heard: nights when a mimic copied thirty species, birds travelling in the dark, mistakes of the detector.

<img src="screenshots/en/species.webp" width="100%" alt="Page of one species: photos, figures, links and recordings">

### Indicators

**Statistics** count per day really recorded, so that an outage does not look like a decline. Next to them: biodiversity, seasons, phenology, weather, groups of species, and two species compared.

<img src="screenshots/en/stats.webp" width="100%" alt="Statistics: activity per recorded day, with the changes of detector and the outages marked">

**Migrations** sets what usually passes within 100 km, from ten years of public observations, against what your station hears.

<img src="screenshots/en/migrations.webp" width="100%" alt="Migrations: the bird passing now, those expected soon and those here for the winter">

**Listening report** says what the station can say of a year, a season or a month to somebody who was not there: the species confirmed by ear, apart from those only reported, the hours of listening, the method and the limits. It prints, or saves as a PDF.

**Recorders** takes in the card of an AudioMoth, a Song Meter or any recorder whose files have the date in their name. The station checks what it holds, analyses it behind its own work, and keeps the birds of that place apart, with a report of their own.

### Quality and models

How many of the detections are right? You listen to a random draw without seeing the answer, and the station gives a figure with its margin of error. **Models** shows what each detector brings that the others miss, and lets a new one listen on trial without writing anything.

<img src="screenshots/en/models.webp" width="100%" alt="Models: species found by both detectors or by only one, and the model on trial">

### On a phone

<img src="screenshots/phone.webp" width="100%" alt="Four pages on a phone">

### Themes

Twenty themes, dark and light, plus one that follows your device. [How they are made](docs/THEMES.md).

<img src="screenshots/themes.webp" width="100%" alt="The home page in six themes">

<details>
<summary><b>All the other pages in pictures</b></summary>

| | |
|---|---|
| **Wall screen**<br><img src="screenshots/en/liveboard.webp" width="100%" alt="Wall screen, list"> | **Wall screen, mosaic**<br><img src="screenshots/en/dashboard-kiosk.webp" width="100%" alt="Wall screen, mosaic"> |
| **Calendar**<br><img src="screenshots/en/calendar.webp" width="100%" alt="Calendar"> | **Timeline**<br><img src="screenshots/en/timeline.webp" width="100%" alt="Timeline"> |
| **Detections**<br><img src="screenshots/en/detections.webp" width="100%" alt="Detections"> | **To check, as a list**<br><img src="screenshots/en/review.webp" width="100%" alt="To check, as a list"> |
| **Share**<br><img src="screenshots/en/share.webp" width="100%" alt="Share"> | **Curiosities**<br><img src="screenshots/en/curiosities.webp" width="100%" alt="Curiosities"> |
| **Life list**<br><img src="screenshots/en/lifelist.webp" width="100%" alt="Life list"> | **Seldom heard**<br><img src="screenshots/en/rarities.webp" width="100%" alt="Seldom heard species"> |
| **Recordings**<br><img src="screenshots/en/recordings.webp" width="100%" alt="Recordings"> | **Favourites**<br><img src="screenshots/en/favorites.webp" width="100%" alt="Favourites"> |
| **Biodiversity**<br><img src="screenshots/en/biodiversity.webp" width="100%" alt="Biodiversity"> | **Seasons**<br><img src="screenshots/en/comparison.webp" width="100%" alt="Seasons"> |
| **Phenology**<br><img src="screenshots/en/phenology.webp" width="100%" alt="Phenology"> | **Weather and birds**<br><img src="screenshots/en/weather.webp" width="100%" alt="Weather and birds"> |
| **Compare two species**<br><img src="screenshots/en/compare.webp" width="100%" alt="Compare two species"> | **Group analysis**<br><img src="screenshots/en/analyses.webp" width="100%" alt="Group analysis"> |
| **Quality**<br><img src="screenshots/en/quality.webp" width="100%" alt="Quality"> | **Live processing**<br><img src="screenshots/en/dashboard.webp" width="100%" alt="Live processing"> |
| **Monitoring**<br><img src="screenshots/en/system.webp" width="100%" alt="Monitoring"> | **Purge**<br><img src="screenshots/en/purge.webp" width="100%" alt="Purge"> |
| **Settings, detection**<br><img src="screenshots/en/settings-detection.webp" width="100%" alt="Settings, detection"> | **Settings, audio**<br><img src="screenshots/en/settings-audio.webp" width="100%" alt="Settings, audio"> |
| **Settings, notifications**<br><img src="screenshots/en/settings-notif.webp" width="100%" alt="Settings, notifications"> | **Settings, station**<br><img src="screenshots/en/settings-station.webp" width="100%" alt="Settings, station"> |
| **Settings, services**<br><img src="screenshots/en/settings-services.webp" width="100%" alt="Settings, services"> | **Settings, species**<br><img src="screenshots/en/settings-species.webp" width="100%" alt="Settings, species"> |
| **Settings, backup**<br><img src="screenshots/en/settings-backup.webp" width="100%" alt="Settings, backup"> | **Settings, database**<br><img src="screenshots/en/settings-database.webp" width="100%" alt="Settings, database"> |
| **Listening report**<br><img src="screenshots/en/report.webp" width="100%" alt="Listening report"> | **Recorders**<br><img src="screenshots/en/recorders.webp" width="100%" alt="Recorders"> |

</details>

The pictures come from a real station; its name and position are replaced. The photos of birds belong to their authors, named in [CREDITS.md](screenshots/CREDITS.md).

## The detectors

| Detector | Listens by | Time for 45 s of sound on a Pi 5 | Licence |
|---|---|---|---|
| **BirdNET V2.4** | 3 s | about 3 s | CC BY-NC-SA 4.0, no commercial use |
| **Perch V2** (Google) | 5 s | about 6 s | Apache 2.0 |
| **BirdNET V3** | 3 s | about 5.6 s | Apache 2.0 and BirdNET's acceptable use policy |

**BirdNET V2.4 + Perch** is what the installer sets up, and what we recommend. When Perch is less than 85 % sure, BirdNET must have heard the same bird at the same moment, or the detection is dropped. This removes most of the wind and engines taken for geese or ravens.

**BirdNET V3** came out in November 2026. It is downloaded from **Settings → Detection** (99 MB) and works alone, with Perch or with V2.4. Start with the trial: it listens beside your usual models and changes nothing in your detections, until you have seen what it brings at your place. Its speed has been measured on a Pi 5 only.

Before the models, two filters can drop recordings with a **human voice** or a **barking dog**. After them, a **regional list** drops species that do not live near you at this time of the year.

Perch comes in three sizes, chosen by the installer for your Pi: [the files and their measurements](https://huggingface.co/ernensbjorn/perch-v2-int8-tflite).

## It works with

- **[BirdWeather](https://app.birdweather.com)**: your detections and their sounds, if you give a station number.
- **[eBird](https://ebird.org)**: what is seen around you, with a free key.
- **[Observation.org](https://observation.org)**, Observations.be and Waarnemingen.be: the page Share prepares what you confirmed by ear, one observation per species and day, with its sound. You hand it over yourself; the import was tried on Observations.be.
- **[Raven](https://www.ravensoundsoftware.com)** and **[Audacity](https://www.audacityteam.org)**: the page Detections exports up to 200 clips with each song marked, or the whole table with your answers, the hours listened to and the settings of the station.
- **Telegram, ntfy, Discord, e-mail and a hundred others**, through [Apprise](https://github.com/caronc/apprise), with the photo of the bird and a summary every Monday.
- **Home Assistant** and any MQTT server: each detection, and the station declared on its own.
- **Prometheus and Grafana**: figures at `/birds/api/metrics`.
- **Your backup place**: a USB disk or folder, a NAS (NFS, SMB, SFTP, WebDAV), S3 or Google Drive. The station reads a copy back once a month, and goes back to any of them from **Settings → Backup**, or from a terminal when the site no longer opens (`node scripts/restore.js list`).
- **A damaged database does not leave you with a blank page**: the station says what happened, keeps recording, and offers to go back to a copy.

## Hardware

| | Recommended | Also works |
|---|---|---|
| Raspberry Pi | Pi 5, 4 or 8 GB | Pi 4; Pi 3 with the light version of Perch |
| System | Raspberry Pi OS 64-bit, Bookworm or Trixie | |
| Storage | SSD | SD card: the installer then keeps the sounds for 30 days |
| Microphone | any USB microphone, or a USB sound card and a microphone | |

A clip-on microphone with a four-contact plug (TRRS) needs a TRRS to TRS adapter on most USB sound cards. The place counts more than the price: outside, sheltered from rain and wind, away from the road.

## Install

On a Raspberry Pi with an internet connection, as your usual user:

```bash
curl -sSL https://raw.githubusercontent.com/ernens/birdash/main/bootstrap.sh | bash
```

Then open `http://yourpi.local/birds/`. A short assistant asks for the position of the station and its microphone.

The installer puts everything in `~/birdash`: Node.js, Python, Caddy, the databases, the models and the services. It guesses the position of the station from your internet address, once, with [ipapi.co](https://ipapi.co); correct it on the map.

<details>
<summary><b>Details and other ways</b></summary>

**To read before you run**, the same thing by hand:

```bash
git clone https://github.com/ernens/birdash.git ~/birdash
cd ~/birdash
./install.sh            # asks before starting; --yes does not ask
```

**Without BirdNET V2.4**, whose licence forbids commercial use:

```bash
curl -sSL https://raw.githubusercontent.com/ernens/birdash/main/bootstrap.sh | BIRDASH_SKIP_BIRDNET=1 bash
```

**`sudo` without a password.** Updates started from the site have no keyboard to type a password on. The installer offers to allow it for your user (`/etc/sudoers.d/010_pi-nopasswd`). Anyone who can open a session as this user then has full rights on the Pi: keep its password and its keys safe.

**Little memory.** Up to 4 GB, the installer sets up compressed memory (`scripts/configure_zram.sh`).

**The terminal in the site** is installed but switched off. It needs a password: Settings → Station, then Settings → Services.

</details>

## Update

When a version comes out, a banner shows it at the top of the pages, with its notes: install now, later, or skip it. The station copies its databases first, checks itself after the restart, and brings the previous version back by itself if the new one does not start.

From a terminal:

```bash
bash ~/birdash/scripts/update.sh      # to the latest version
```

What changed: [CHANGELOG.md](CHANGELOG.md).

## See your station from outside

As installed, anyone on your home network can look at the station **and change it**, without signing in. **Never open it to the internet in this state.**

1. In **Settings → Station → Security & access**, create a name and a password, then choose **Public read-only** (all can look, you alone can change) or **Protected** (sign-in for everything).
2. Put an encrypted connection in front. A tunnel does it without opening your router: [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/), [Tailscale](https://tailscale.com/kb/1223/funnel). Point it to `http://localhost:80`.

In the open state, the station answers only to its IP address and to the names of a home network. If you open it there under a name of your own, write this name in the same card, **Other names of the station**.

In **Public read-only**, the recordings can be heard by all. Think of the voices they may hold: the voice filter in Settings → Detection drops these recordings.

## Privacy

BirdStation sends no usage statistics and has no server of its own. If you agree, and only then, your station downloads one small file a month from GitHub, whose public download count tells how many stations exist: nothing about yours is sent (Settings → Station). Detections and recordings stay on your Pi, and leave it only by what you set up: BirdWeather, notifications, MQTT, backup, or a bug report.

To work, the station asks for the weather from Open-Meteo, the migrations from GBIF and, with a key, the sightings from eBird: these receive its position. Photos and texts come from iNaturalist, Wikipedia and Wikidata, map pictures from OpenStreetMap, the fonts of the pages from Google Fonts, new versions from GitHub. The songs and calls to compare a clip with come from Xeno-canto, looked up through GBIF.

Your microphone also hears people. In many countries, recording your neighbours or a public street has rules: place it with care, and switch on the voice filter.

## Licences

The code is under the [MIT licence](LICENSE). What it uses is not all so:

- **BirdNET V2.4**, whose light version is also in `engine/models`, is under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/): **no commercial use**. BirdNET is a project of the Cornell Lab of Ornithology and Chemnitz University of Technology ([BirdNET-Analyzer](https://github.com/birdnet-team/BirdNET-Analyzer)).
- **BirdNET V3** is under Apache 2.0 with an acceptable use policy that you accept when you download it.
- **Perch V2** and **YAMNet** (voices and dogs) are Google models under Apache 2.0.
- **Photos of birds** stay under the licence of their author, often without commercial use.

## Take part

- [Report a bug](https://github.com/ernens/birdash/issues), or use the red beetle at the top of the site.
- [Ask, suggest, show your station](https://github.com/ernens/birdash/discussions).
- Change the code: [CONTRIBUTING.md](CONTRIBUTING.md) to start, [ARCHITECTURE.md](ARCHITECTURE.md) to understand how it holds together.
- Report a security problem: [SECURITY.md](.github/SECURITY.md).
