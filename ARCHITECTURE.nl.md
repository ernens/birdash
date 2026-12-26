# Hoe BirdStation in elkaar zit

[English](ARCHITECTURE.md) | [Français](ARCHITECTURE.fr.md) | [Deutsch](ARCHITECTURE.de.md) | **Nederlands**

Een samenvatting om de onderdelen te plaatsen. De details staan in het Engels in [ARCHITECTURE.md](ARCHITECTURE.md): die versie wordt samen met de code bijgehouden.

```mermaid
flowchart LR
  mic([Microfoon]) --> rec[record.sh<br>opnames van 45 s]
  rec --> eng[Engine, Python<br>BirdNET, Perch]
  eng --> db[(birds.db)]
  eng --> clips[(Geluiden, MP3)]
  db --> srv[Server, Node.js<br>port 7474]
  val[(birdash.db<br>oordelen, weer)] <--> srv
  srv --> caddy[Caddy<br>ports 80, 443]
  clips --> caddy
  site[public/<br>Paginas, Vue 3] --> caddy
  caddy --> you([Browser])
  srv --> out([Meldingen, MQTT, back-up])
```

Twee programma's die alleen bestanden delen. De **engine** (Python, `engine/`) luistert en schrijft de detecties. De **server** (Node.js, `server/`) antwoordt de pagina's en doet de rest. Het ene kan stoppen zonder het andere. De **site** (`public/`) bestaat uit gewone bestanden, zonder bouwstap.

## Van geluid naar detectie

1. `arecord` neemt zonder onderbreking op, in bestanden van 45 seconden; meerdere programma's kunnen de microfoon delen.
2. Staan de filters aan, dan valt een opname met een stem of geblaf weg.
3. Het geluid wordt alleen voor de modellen opgeschoond: de fragmenten houden het oorspronkelijke geluid.
4. BirdNET luistert per 3 seconden, Perch per 5.
5. Een detectie van het tweede model onder 85 % heeft op hetzelfde moment een echo bij het eerste nodig.
6. Soorten die deze week niet hier leven, vallen weg.
7. Een soort die minder dan 5 minuten geleden is gehoord, wordt niet opnieuw genoteerd, behalve vanaf 99,5 %.
8. De detectie wordt in `birds.db` geschreven, haar fragment als mp3.

## Waar de gegevens staan

| Database | Inhoud |
|---|---|
| `birds.db` | de detecties en wat eruit wordt geteld; die van BirdNET-Pi kan ongewijzigd dienen |
| `birdash.db` | wat iemand heeft beoordeeld, en het weer uur per uur |
| `config/taxonomy.db` | orden en families, volgens eBird |

De getoonde cijfers lezen de weergave `active_detections`, die op gehoor afgewezen detecties weglaat. De instellingen van het station staan in `/etc/birdnet/birdnet.conf`.

## Diensten

| Dienst | Taak |
|---|---|
| `birdengine-recording` | neemt op |
| `birdengine` | analyseert |
| `birdengine-stability` | herbeluistert zwakke detecties, standaard uit |
| `birdash` | server, op `127.0.0.1:7474` |
| `caddy` | als enige open naar het netwerk |
| `ttyd` | terminal in de browser, standaard uit |

## Waar kijken in de code

| Voor | Zie |
|---|---|
| de modellen, hun drempels en controles | `engine/engine.py`, `engine/models.py`, [engine/ENGINE.md](engine/ENGINE.md) |
| wat een pagina als antwoord krijgt | `server/routes/`, één bestand per onderwerp |
| hoe een cijfer wordt berekend | `server/lib/`, de eerste regels van elk bestand zeggen waarom |
| een pagina | `public/<pagina>.html`, en `public/js/bird-vue-core.js` voor het gemeenschappelijke kader |
| de teksten | `public/i18n/`, vier talen, dezelfde sleutels |
| kleuren en groottes | `public/css/bird-styles.css`, [docs/THEMES.md](docs/THEMES.md) |
| een update | `scripts/update.sh`, `scripts/migrations/` |
