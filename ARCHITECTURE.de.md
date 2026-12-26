# Wie BirdStation aufgebaut ist

[English](ARCHITECTURE.md) | [Français](ARCHITECTURE.fr.md) | **Deutsch** | [Nederlands](ARCHITECTURE.nl.md)

Eine Zusammenfassung, um die Teile einzuordnen. Die Einzelheiten stehen auf Englisch in [ARCHITECTURE.md](ARCHITECTURE.md): Diese Fassung wird mit dem Code gepflegt.

```mermaid
flowchart LR
  mic([Mikrofon]) --> rec[record.sh<br>Aufnahmen von 45 s]
  rec --> eng[Engine, Python<br>BirdNET, Perch]
  eng --> db[(birds.db)]
  eng --> clips[(Töne, MP3)]
  db --> srv[Server, Node.js<br>port 7474]
  val[(birdash.db<br>Urteile, Wetter)] <--> srv
  srv --> caddy[Caddy<br>ports 80, 443]
  clips --> caddy
  site[public/<br>Seiten, Vue 3] --> caddy
  caddy --> you([Browser])
  srv --> out([Nachrichten, MQTT, Sicherung])
```

Zwei Programme, die nur Dateien teilen. Die **Engine** (Python, `engine/`) hört zu und schreibt die Erkennungen. Der **Server** (Node.js, `server/`) antwortet den Seiten und erledigt den Rest. Eines kann ohne das andere anhalten. Die **Website** (`public/`) besteht aus einfachen Dateien, ohne Build-Schritt.

## Vom Ton zur Erkennung

1. `arecord` nimmt ohne Pause auf, in Dateien von 45 Sekunden; mehrere Programme können das Mikrofon teilen.
2. Sind die Filter an, wird eine Aufnahme mit Stimme oder Gebell verworfen.
3. Der Ton wird nur für die Modelle bereinigt: Die Ausschnitte behalten den ursprünglichen Ton.
4. BirdNET hört in Abschnitten von 3 Sekunden, Perch von 5.
5. Eine Erkennung des zweiten Modells unter 85 % braucht im selben Moment ein Echo beim ersten.
6. Arten, die diese Woche nicht hier leben, werden verworfen.
7. Eine Art, die vor weniger als 5 Minuten gehört wurde, wird nicht erneut notiert, außer ab 99,5 %.
8. Die Erkennung wird in `birds.db` geschrieben, ihr Ausschnitt als MP3.

## Wo die Daten liegen

| Datenbank | Inhalt |
|---|---|
| `birds.db` | die Erkennungen und was daraus gezählt wird; die von BirdNET-Pi lässt sich unverändert nutzen |
| `birdash.db` | was ein Mensch beurteilt hat, und das Wetter Stunde für Stunde |
| `config/taxonomy.db` | Ordnungen und Familien, nach eBird |

Die angezeigten Zahlen lesen die Sicht `active_detections`, die nach dem Hören abgelehnte Erkennungen auslässt. Die Einstellungen der Station stehen in `/etc/birdnet/birdnet.conf`.

## Dienste

| Dienst | Aufgabe |
|---|---|
| `birdengine-recording` | nimmt auf |
| `birdengine` | analysiert |
| `birdengine-stability` | hört schwache Erkennungen erneut, standardmäßig aus |
| `birdash` | Server, auf `127.0.0.1:7474` |
| `caddy` | als einziger zum Netz offen |
| `ttyd` | Terminal im Browser, standardmäßig aus |

## Wo im Code nachsehen

| Für | Siehe |
|---|---|
| die Modelle, ihre Schwellen und Prüfungen | `engine/engine.py`, `engine/models.py`, [engine/ENGINE.md](engine/ENGINE.md) |
| was eine Seite als Antwort bekommt | `server/routes/`, eine Datei pro Thema |
| wie eine Zahl berechnet wird | `server/lib/`, die ersten Zeilen jeder Datei sagen, warum |
| eine Seite | `public/<Seite>.html`, und `public/js/bird-vue-core.js` für den gemeinsamen Rahmen |
| die Texte | `public/i18n/`, vier Sprachen, gleiche Schlüssel |
| Farben und Größen | `public/css/bird-styles.css`, [docs/THEMES.md](docs/THEMES.md) |
| ein Update | `scripts/update.sh`, `scripts/migrations/` |
