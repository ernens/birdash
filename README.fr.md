# BirdStation

[![Release](https://img.shields.io/github/v/release/ernens/birdash?label=version&color=2ea26f)](https://github.com/ernens/birdash/releases)
[![Tests](https://img.shields.io/github/actions/workflow/status/ernens/birdash/ci.yml?branch=main&label=tests)](https://github.com/ernens/birdash/actions/workflows/ci.yml)
[![MIT licence](https://img.shields.io/badge/licence-MIT-2ea26f.svg)](LICENSE)

[English](README.md) | **Français** | [Deutsch](README.de.md) | [Nederlands](README.nl.md)

**Un Raspberry Pi et un micro vous disent quels oiseaux chantent autour de chez vous, jour et nuit.**

BirdStation enregistre le son, reconnaît les oiseaux avec BirdNET et Perch, garde chaque chant pour le réécouter, et montre le tout sur un site qui vit dans votre Pi. Pas de compte, pas d'abonnement, pas de cloud : une fois installée, la détection fonctionne sans internet.

<img src="screenshots/fr/overview.webp" width="100%" alt="Accueil : la journée comparée aux jours habituels, l'oiseau à la une, ce qui chante à l'instant et les nouvelles de la semaine">

[Ce que vous obtenez](#ce-que-vous-obtenez) · [Visite](#visite-des-pages) · [Détecteurs](#les-détecteurs) · [Matériel](#matériel) · [Installer](#installer) · [Mettre à jour](#mettre-à-jour) · [De l'extérieur](#voir-votre-station-de-lextérieur) · [Vie privée](#vie-privée) · [Licences](#licences) · [Participer](#participer)

## Ce que vous obtenez

- **Deux détecteurs qui se contrôlent.** Ce qu'un seul des deux croit entendre est écarté, sauf s'il en est très sûr. BirdNET V2.4, BirdNET V3 et Perch V2 se combinent de six façons.
- **Chaque chant peut être réécouté**, avec son spectrogramme et un cadre autour du cri. Vous confirmez ou rejetez d'une touche, un par un ou en série. Si c'est un autre oiseau, vous le nommez : les modèles disent ce qu'ils entendent d'autre.
- **Des chiffres honnêtes.** Les jours sans enregistrement et les changements de détecteur sont marqués, une espèce que personne n'a confirmée le dit, et la station peut mesurer combien de fois elle a raison.
- **Des années d'histoire** : arrivées et départs, saisons, espèces peu entendues, liste de vie, effet de la météo, calendrier des migrations de votre région.
- **Des messages quand cela compte** : une nouvelle espèce, une rare, un migrateur de retour, ou une station qui n'écoute plus.
- **Un site pour toute la maison**, sur téléphone, ordinateur ou écran mural, en français, anglais, allemand, néerlandais, espagnol et italien, avec les noms d'espèces en 36 langues et 22 thèmes.

## Visite des pages

### Accueil

**Accueil** compare la journée aux jours habituels à la même heure, met un oiseau à la une, dit ce qui chante à l'instant et propose l'enregistrement le plus net du jour. **Aujourd'hui** prend la journée espèce par espèce : écouter, regarder, confirmer ou rejeter sur place, pour aujourd'hui ou pour n'importe quel jour passé.

<img src="screenshots/fr/today.webp" width="100%" alt="Aujourd'hui : la journée heure par heure, les chants à vérifier et une carte par espèce">

### Écouter et regarder de près

Un clic sur un spectrogramme l'ouvre en grand : zoom, lecture ralentie, boucle, filtres, et l'endroit où le modèle a entendu l'oiseau. L'échelle est en décibels au-dessus du bruit de fond. Un enregistrement de référence de [Xeno-canto](https://xeno-canto.org) peut se placer dessous, à la même échelle, avec à côté les espèces qui se ressemblent à l'oreille.

<img src="screenshots/fr/spectro-modal.webp" width="100%" alt="Spectrogramme agrandi, avec le cadre autour du cri et les outils d'écoute">

### Vérifier

La station met de côté ce qui semble étrange : un oiseau de jour en pleine nuit, un migrateur hors saison, une espèce d'un autre continent, une détection faible et isolée. Vous les passez en revue une par une, par groupe, ou sur une planche qui montre les chants d'une espèce côte à côte, à la même échelle.

<img src="screenshots/fr/review-sheet.webp" width="100%" alt="À vérifier : les chants d'une espèce côte à côte sur une planche">

### Espèces

Chaque espèce a sa page : photos, taille, statut, meilleurs enregistrements, heures, mois, années, et vos notes. Autour d'elle : la **liste de vie**, les **espèces peu entendues**, les meilleurs **enregistrements** et vos **favoris**. **Curiosités** rassemble ce que la station a entendu de surprenant : des nuits où un imitateur a copié trente espèces, des oiseaux qui voyagent dans le noir, des erreurs du détecteur.

<img src="screenshots/fr/species.webp" width="100%" alt="Page d'une espèce : photos, chiffres, liens et enregistrements">

### Indicateurs

Les **statistiques** comptent par jour réellement enregistré, pour qu'une panne ne ressemble pas à un déclin. À côté : biodiversité, saisons, phénologie, météo, groupes d'espèces, et deux espèces comparées.

<img src="screenshots/fr/stats.webp" width="100%" alt="Statistiques : activité par jour enregistré, avec les changements de détecteur et les pannes marqués">

**Migrations** met en regard ce qui passe d'habitude à moins de 100 km, d'après dix ans d'observations publiques, et ce que votre station entend.

<img src="screenshots/fr/migrations.webp" width="100%" alt="Migrations : l'oiseau qui passe, ceux attendus bientôt et ceux qui passent l'hiver ici">

**Rapport d'écoute** dit ce que la station peut dire d'une année, d'une saison ou d'un mois à quelqu'un qui n'y était pas : les espèces confirmées à l'oreille, à part de celles seulement signalées, les heures d'écoute, la méthode et les limites. Il s'imprime, ou s'enregistre en PDF.

**Enregistreurs** accueille la carte d'un AudioMoth, d'un Song Meter ou de tout appareil dont les fichiers portent la date dans leur nom. La station vérifie ce qu'elle contient, l'analyse derrière son propre travail, et garde à part les oiseaux de ce lieu, avec leur rapport.

### Qualité et modèles

Combien de détections sont justes ? Vous écoutez un tirage au sort sans voir la réponse, et la station donne un chiffre avec sa marge d'erreur. **Modèles** montre ce que chaque détecteur apporte et que les autres manquent, et laisse un nouveau modèle écouter à l'essai sans rien enregistrer.

<img src="screenshots/fr/models.webp" width="100%" alt="Modèles : espèces trouvées par les deux détecteurs ou par un seul, et le modèle à l'essai">

### Sur un téléphone

<img src="screenshots/phone.webp" width="100%" alt="Quatre pages sur un téléphone">

### Thèmes

Vingt thèmes, sombres et clairs, plus un qui suit votre appareil. [Comment ils sont faits](docs/THEMES.md) (en anglais).

<img src="screenshots/themes.webp" width="100%" alt="L'accueil dans six thèmes">

<details>
<summary><b>Toutes les autres pages en images</b> (en anglais)</summary>

| | |
|---|---|
| **Écran mural**<br><img src="screenshots/en/liveboard.webp" width="100%" alt="Écran mural"> | **Écran mural, mosaïque**<br><img src="screenshots/en/dashboard-kiosk.webp" width="100%" alt="Écran mural, mosaïque"> |
| **Calendrier**<br><img src="screenshots/en/calendar.webp" width="100%" alt="Calendrier"> | **Chronologie**<br><img src="screenshots/en/timeline.webp" width="100%" alt="Chronologie"> |
| **Détections**<br><img src="screenshots/en/detections.webp" width="100%" alt="Détections"> | **À vérifier, en liste**<br><img src="screenshots/en/review.webp" width="100%" alt="À vérifier, en liste"> |
| **Partager**<br><img src="screenshots/en/share.webp" width="100%" alt="Partager"> | **Curiosités**<br><img src="screenshots/en/curiosities.webp" width="100%" alt="Curiosités"> |
| **Liste de vie**<br><img src="screenshots/en/lifelist.webp" width="100%" alt="Liste de vie"> | **Peu entendues**<br><img src="screenshots/en/rarities.webp" width="100%" alt="Peu entendues"> |
| **Enregistrements**<br><img src="screenshots/en/recordings.webp" width="100%" alt="Enregistrements"> | **Favoris**<br><img src="screenshots/en/favorites.webp" width="100%" alt="Favoris"> |
| **Biodiversité**<br><img src="screenshots/en/biodiversity.webp" width="100%" alt="Biodiversité"> | **Saisons**<br><img src="screenshots/en/comparison.webp" width="100%" alt="Saisons"> |
| **Phénologie**<br><img src="screenshots/en/phenology.webp" width="100%" alt="Phénologie"> | **Météo et oiseaux**<br><img src="screenshots/en/weather.webp" width="100%" alt="Météo et oiseaux"> |
| **Comparer deux espèces**<br><img src="screenshots/en/compare.webp" width="100%" alt="Comparer deux espèces"> | **Analyses par groupe**<br><img src="screenshots/en/analyses.webp" width="100%" alt="Analyses par groupe"> |
| **Qualité**<br><img src="screenshots/en/quality.webp" width="100%" alt="Qualité"> | **Traitement en direct**<br><img src="screenshots/en/dashboard.webp" width="100%" alt="Traitement en direct"> |
| **Supervision**<br><img src="screenshots/en/system.webp" width="100%" alt="Supervision"> | **Purge**<br><img src="screenshots/en/purge.webp" width="100%" alt="Purge"> |
| **Réglages, détection**<br><img src="screenshots/en/settings-detection.webp" width="100%" alt="Réglages, détection"> | **Réglages, audio**<br><img src="screenshots/en/settings-audio.webp" width="100%" alt="Réglages, audio"> |
| **Réglages, notifications**<br><img src="screenshots/en/settings-notif.webp" width="100%" alt="Réglages, notifications"> | **Réglages, station**<br><img src="screenshots/en/settings-station.webp" width="100%" alt="Réglages, station"> |
| **Réglages, services**<br><img src="screenshots/en/settings-services.webp" width="100%" alt="Réglages, services"> | **Réglages, espèces**<br><img src="screenshots/en/settings-species.webp" width="100%" alt="Réglages, espèces"> |
| **Réglages, sauvegarde**<br><img src="screenshots/en/settings-backup.webp" width="100%" alt="Réglages, sauvegarde"> | **Réglages, base de données**<br><img src="screenshots/en/settings-database.webp" width="100%" alt="Réglages, base de données"> |
| **Rapport d'écoute**<br><img src="screenshots/en/report.webp" width="100%" alt="Rapport d'écoute"> | **Enregistreurs**<br><img src="screenshots/en/recorders.webp" width="100%" alt="Enregistreurs"> |

</details>

Les images viennent d'une vraie station ; son nom et sa position sont remplacés. Les photos d'oiseaux appartiennent à leurs auteurs, nommés dans [CREDITS.md](screenshots/CREDITS.md).

## Les détecteurs

| Détecteur | Écoute par | Temps pour 45 s de son sur un Pi 5 | Licence |
|---|---|---|---|
| **BirdNET V2.4** | 3 s | environ 3 s | CC BY-NC-SA 4.0, pas d'usage commercial |
| **Perch V2** (Google) | 5 s | environ 6 s | Apache 2.0 |
| **BirdNET V3** | 3 s | environ 5,6 s | Apache 2.0 et règles d'usage de BirdNET |

**BirdNET V2.4 + Perch** : c'est ce que l'installateur met en place, et ce que nous conseillons. Quand Perch est sûr à moins de 85 %, BirdNET doit avoir entendu le même oiseau au même moment, sinon la détection est écartée. Cela supprime l'essentiel du vent et des moteurs pris pour des oies ou des corbeaux.

**BirdNET V3** est sorti en novembre 2026. Il se télécharge dans **Réglages → Détection** (99 Mo) et fonctionne seul, avec Perch ou avec V2.4. Commencez par l'essai : il écoute à côté de vos modèles habituels et ne change rien à vos détections, le temps de voir ce qu'il apporte chez vous. Sa vitesse n'a été mesurée que sur un Pi 5.

Avant les modèles, deux filtres peuvent écarter les enregistrements où l'on entend une **voix humaine** ou un **chien qui aboie**. Après eux, une **liste régionale** écarte les espèces qui ne vivent pas près de chez vous à cette période de l'année.

Perch existe en trois tailles, choisies par l'installateur selon votre Pi : [les fichiers et leurs mesures](https://huggingface.co/ernensbjorn/perch-v2-int8-tflite).

## Fonctionne avec

- **[BirdWeather](https://app.birdweather.com)** : vos détections et leurs sons, si vous donnez un numéro de station.
- **[eBird](https://ebird.org)** : ce qui est vu autour de vous, avec une clé gratuite.
- **[Observation.org](https://observation.org)**, dont Observations.be et Waarnemingen.be : la page Partager prépare ce que vous avez confirmé à l'écoute, une observation par espèce et par jour, avec son extrait. Vous la déposez vous-même ; l'import a été essayé sur Observations.be.
- **[Raven](https://www.ravensoundsoftware.com)** et **[Audacity](https://www.audacityteam.org)** : la page Détections exporte jusqu'à 200 extraits avec chaque chant marqué, ou tout le tableau avec vos réponses, les heures écoutées et les réglages de la station.
- **Telegram, ntfy, Discord, e-mail et une centaine d'autres**, par [Apprise](https://github.com/caronc/apprise), avec la photo de l'oiseau et un résumé chaque lundi.
- **Home Assistant** et tout serveur MQTT : chaque détection, et la station qui se déclare toute seule.
- **Prometheus et Grafana** : les mesures sur `/birds/api/metrics`.
- **Votre lieu de sauvegarde** : disque USB ou dossier, NAS (NFS, SMB, SFTP, WebDAV), S3 ou Google Drive.

## Matériel

| | Conseillé | Convient aussi |
|---|---|---|
| Raspberry Pi | Pi 5, 4 ou 8 Go | Pi 4 ; Pi 3 avec la version légère de Perch |
| Système | Raspberry Pi OS 64 bits, Bookworm ou Trixie | |
| Stockage | SSD | carte SD : l'installateur garde alors les sons 30 jours |
| Micro | tout micro USB, ou une carte son USB et un micro | |

Un micro-cravate à fiche à quatre contacts (TRRS) demande un adaptateur TRRS vers TRS sur la plupart des cartes son USB. L'emplacement compte plus que le prix : dehors, à l'abri de la pluie et du vent, loin de la route.

## Installer

Sur un Raspberry Pi relié à internet, avec votre utilisateur habituel :

```bash
curl -sSL https://raw.githubusercontent.com/ernens/birdash/main/bootstrap.sh | bash
```

Ouvrez ensuite `http://votrepi.local/birds/`. Un petit assistant demande la position de la station et son micro.

L'installateur met tout dans `~/birdash` : Node.js, Python, Caddy, les bases de données, les modèles et les services. Il devine la position de la station d'après votre adresse internet, une seule fois, avec [ipapi.co](https://ipapi.co) ; corrigez-la sur la carte.

<details>
<summary><b>Détails et autres façons</b></summary>

**Pour lire avant de lancer**, la même chose à la main :

```bash
git clone https://github.com/ernens/birdash.git ~/birdash
cd ~/birdash
./install.sh            # demande avant de commencer ; --yes ne demande pas
```

**Sans BirdNET V2.4**, dont la licence interdit l'usage commercial :

```bash
curl -sSL https://raw.githubusercontent.com/ernens/birdash/main/bootstrap.sh | BIRDASH_SKIP_BIRDNET=1 bash
```

**`sudo` sans mot de passe.** Une mise à jour lancée depuis le site n'a pas de clavier pour taper un mot de passe. L'installateur propose de l'autoriser pour votre utilisateur (`/etc/sudoers.d/010_pi-nopasswd`). Toute personne qui peut ouvrir une session avec cet utilisateur a alors tous les droits sur le Pi : gardez bien son mot de passe et ses clés.

**Peu de mémoire.** Jusqu'à 4 Go, l'installateur met en place une mémoire compressée (`scripts/configure_zram.sh`).

**Le terminal du site** est installé mais éteint. Il lui faut un mot de passe : Réglages → Station, puis Réglages → Services.

</details>

## Mettre à jour

Quand une version sort, un bandeau l'annonce en haut des pages, avec ses nouveautés : installer, plus tard, ou ignorer. La station se contrôle après le redémarrage, et si quelque chose échoue, un clic ramène la version précédente.

Depuis un terminal :

```bash
bash ~/birdash/scripts/update.sh      # vers la dernière version
```

Ce qui a changé : [CHANGELOG.md](CHANGELOG.md) (en anglais).

## Voir votre station de l'extérieur

Telle qu'installée, toute personne sur votre réseau peut regarder la station **et la modifier**, sans se connecter. **Ne l'ouvrez jamais à internet dans cet état.**

1. Dans **Réglages → Station → Sécurité & accès**, créez un nom et un mot de passe, puis choisissez **Lecture publique** (tous regardent, vous seul modifiez) ou **Protégé** (connexion pour tout).
2. Mettez une connexion chiffrée devant. Un tunnel le fait sans ouvrir votre box : [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/), [Tailscale](https://tailscale.com/kb/1223/funnel). Dirigez-le vers `http://localhost:80`.

En mode ouvert, la station ne répond qu'à son adresse IP et aux noms d'un réseau local. Si vous l'y ouvrez sous un nom à vous, écrivez ce nom dans la même carte, **Autres noms de la station**.

En **Lecture publique**, tout le monde peut écouter les enregistrements. Pensez aux voix qu'ils peuvent contenir : le filtre des voix, dans Réglages → Détection, écarte ces enregistrements.

## Vie privée

BirdStation n'envoie aucune statistique d'utilisation et n'a pas de serveur à elle. Si vous l'acceptez, et seulement alors, votre station télécharge un petit fichier par mois sur GitHub, dont le compteur public de téléchargements dit combien de stations existent : rien n'est envoyé sur la vôtre (Réglages → Station). Les détections et les enregistrements restent sur votre Pi, et n'en sortent que par ce que vous réglez : BirdWeather, notifications, MQTT, sauvegarde, ou un signalement de bug.

Pour fonctionner, la station demande la météo à Open-Meteo, les migrations à GBIF et, avec une clé, les observations à eBird : ceux-ci reçoivent sa position. Les photos et les textes viennent d'iNaturalist, de Wikipédia et de Wikidata, les images de carte d'OpenStreetMap, les polices des pages de Google Fonts, les nouvelles versions de GitHub. Les chants et les cris de comparaison viennent de Xeno-canto, trouvés par GBIF.

Votre micro entend aussi les gens. Dans beaucoup de pays, enregistrer ses voisins ou la rue obéit à des règles : placez-le avec soin, et activez le filtre des voix.

## Licences

Le code est sous [licence MIT](LICENSE). Ce qu'il utilise ne l'est pas toujours :

- **BirdNET V2.4**, dont la version légère se trouve aussi dans `engine/models`, est sous [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) : **pas d'usage commercial**. BirdNET est un projet du Cornell Lab of Ornithology et de l'université technique de Chemnitz ([BirdNET-Analyzer](https://github.com/birdnet-team/BirdNET-Analyzer)).
- **BirdNET V3** est sous Apache 2.0, avec des règles d'usage que vous acceptez en le téléchargeant.
- **Perch V2** et **YAMNet** (voix et chiens) sont des modèles de Google sous Apache 2.0.
- **Les photos d'oiseaux** restent sous la licence de leur auteur, souvent sans usage commercial.

## Participer

- [Signaler un bug](https://github.com/ernens/birdash/issues), ou avec la coccinelle rouge en haut du site.
- [Demander, proposer, montrer votre station](https://github.com/ernens/birdash/discussions).
- Modifier le code : [CONTRIBUTING.md](CONTRIBUTING.md) pour commencer (en anglais), [ARCHITECTURE.fr.md](ARCHITECTURE.fr.md) pour comprendre comment l'ensemble tient.
- Signaler un problème de sécurité : [SECURITY.md](.github/SECURITY.md) (en anglais).
