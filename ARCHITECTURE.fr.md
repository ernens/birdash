# Comment BirdStation est construit

[English](ARCHITECTURE.md) | **Français** | [Deutsch](ARCHITECTURE.de.md) | [Nederlands](ARCHITECTURE.nl.md)

Un résumé pour situer les pièces. Le détail, en anglais, est dans [ARCHITECTURE.md](ARCHITECTURE.md) : c'est la version tenue à jour avec le code.

```mermaid
flowchart LR
  mic([Micro]) --> rec[record.sh<br>enregistrements de 45 s]
  rec --> eng[Moteur, Python<br>BirdNET, Perch]
  eng --> db[(birds.db)]
  eng --> clips[(Sons, MP3)]
  db --> srv[Serveur, Node.js<br>port 7474]
  val[(birdash.db<br>écoutes, météo)] <--> srv
  srv --> caddy[Caddy<br>ports 80, 443]
  clips --> caddy
  site[public/<br>Pages, Vue 3] --> caddy
  caddy --> you([Navigateur])
  srv --> out([Notifications, MQTT, sauvegarde])
```

Deux programmes qui ne partagent que des fichiers. Le **moteur** (Python, `engine/`) écoute et écrit les détections. Le **serveur** (Node.js, `server/`) répond aux pages et fait le reste. L'un peut s'arrêter sans l'autre. Le **site** (`public/`) est fait de fichiers simples, sans étape de construction.

## Du son à la détection

1. `arecord` enregistre sans interruption, par fichiers de 45 secondes ; plusieurs programmes peuvent partager le micro.
2. Si les filtres sont activés, un enregistrement avec une voix ou un aboiement est écarté.
3. Le son est nettoyé pour les modèles seulement : les extraits gardent le son d'origine.
4. BirdNET écoute par 3 secondes, Perch par 5.
5. Une détection du second modèle sous 85 % doit avoir un écho chez le premier au même moment.
6. Les espèces qui ne vivent pas ici cette semaine sont écartées.
7. Une espèce entendue il y a moins de 5 minutes n'est pas notée de nouveau, sauf à 99,5 %.
8. La détection est écrite dans `birds.db` et son extrait en MP3.

## Où sont les données

| Base | Contenu |
|---|---|
| `birds.db` | les détections et ce qui en est compté ; celle de BirdNET-Pi peut servir telle quelle |
| `birdash.db` | ce qu'une personne a jugé, et la météo heure par heure |
| `config/taxonomy.db` | ordres et familles, d'après eBird |

Les chiffres affichés lisent la vue `active_detections`, qui laisse de côté les détections rejetées à l'oreille. Les réglages de la station sont dans `/etc/birdnet/birdnet.conf`.

## Services

| Service | Rôle |
|---|---|
| `birdengine-recording` | enregistre |
| `birdengine` | analyse |
| `birdengine-stability` | réécoute les détections faibles, éteint par défaut |
| `birdash` | serveur, sur `127.0.0.1:7474` |
| `caddy` | le seul ouvert au réseau |
| `ttyd` | terminal dans le navigateur, éteint par défaut |

## Où regarder dans le code

| Pour | Voir |
|---|---|
| les modèles, leurs seuils, leurs contrôles | `engine/engine.py`, `engine/models.py`, [engine/ENGINE.md](engine/ENGINE.md) |
| ce que répond une page | `server/routes/`, un fichier par sujet |
| comment un chiffre est calculé | `server/lib/`, les premières lignes de chaque fichier disent pourquoi |
| une page | `public/<page>.html`, et `public/js/bird-vue-core.js` pour le cadre commun |
| les textes | `public/i18n/`, quatre langues, mêmes clés |
| les couleurs et les tailles | `public/css/bird-styles.css`, [docs/THEMES.md](docs/THEMES.md) |
| une mise à jour | `scripts/update.sh`, `scripts/migrations/` |
