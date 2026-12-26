# Birdash — Inventaire UI pour tests Playwright

Source : repo `birdash` à HEAD (v1.55.18, commit `3bd245d`).
Dernière mise à jour : 2026-05-15 (rafraîchi depuis le Pi en production READ-ONLY).

> **TL;DR sélecteurs** : 297 `data-testid` posés (commits `591e684`, `59697d7`,
> `cb60fd6`, `2911554`, `3bd245d`). Le shell global (nav + header +
> mobile-nav + modals) en plombe 64. Les compléments P0/P1/P2 restants
> sont listés en § 7.

---

## 0. Contrat de sécurité

Cet inventaire a été produit **READ-ONLY** sur une station Pi en production
(`https://192.168.2.217/birds/`) contenant des données réelles. Toutes les
visites n'utilisent que des navigations + lectures de DOM et de réseau.
**Aucune** des actions suivantes n'a été effectuée pendant la collecte :
clic sur Save / Apply / Reset settings ; clic sur les boutons de revue
(✓ ? ✗) ou ★ favoris ; export CSV / eBird ; spectro « ▶ Démarrer » ;
options de thème / langue (persistées via `/api/settings`) ; power tiles ;
banner / modal update ; bug-report submit ; purge / trash / restore /
delete ; appel de `/api/apply-update`. Aucun POST/PUT/PATCH/DELETE n'a été
émis par l'opérateur ; seules les requêtes spontanées de Birdash
(`POST /api/query` notamment) sont visibles dans les traces réseau. La
contrainte d'origine — *« ne pas détruire, effacer, corrompre, perturber »* —
est respectée intégralement.

---

## 1. Architecture & contraintes

- **Framework** : Vue 3 chargé en CDN global (`js/vue.global.prod.min.js`).
  Aucun build : chaque `*.html` est un shell autonome qui boote Vue
  (`createApp(...).mount('#app')`). Le router est *côté serveur* (Caddy)
  + des `<a href="X.html">` côté client — pas de SPA history-based.
- **Bundle commun** : `public/js/bird-vue-core.js` (shell `<birdash-shell>`,
  nav, header, modals globaux, composables `useI18n`, `useTheme`, `useNav`,
  `useFilterPeriod`, `useFilterConfidence`, `useChart`, `useAudio`,
  `useFavorites`, etc.). `public/js/bird-config.js` déclare la nav.
- **Caddy** sert n'importe quel chemin `*.html` avec le shell ; un fichier
  inexistant donne **200** et fallback sur **`overview.html`** (via
  `try_files {path} /overview.html` dans le bloc `@birds`, et
  `redir / /birds/` pour la racine — migration 024).
  Toujours **vérifier `document.title`** ou `<h1>` après navigation pour
  distinguer un 404 silencieux.
- **Redirections observées au boot** (côté JS, en plus du fallback Caddy) :
  - `index.html` → `overview.html`
  - `login.html` → `overview.html` (si déjà authentifié)
  - `recent.html` → `calendar.html`
  - `gallery.html` → `recordings.html`
  - `stats.html?tab=models` → `models.html`
- **i18n** : 4 langues chargées au boot (`/birds/i18n/{fr,en,de,nl}.json`).
  Le titre passe de `BirdStation — <i18n_key>` à `<siteName> — <traduction>`
  ≈ 1–2 s après le `load` event. **Toujours attendre 3-5 s** ou
  `page.waitForFunction(() => document.title.includes('—'))` avant assertion.
  `species.html` rend `<station> — <espèce>` (1.94.0).
- **Service Worker** : `sw.js` actif en production. En dev local sur cert
  auto-signé l'enregistrement échoue (`SSL certificate error … sw.js`) — à ignorer.
- **Auth interceptor** : un wrapper `fetch` redirige vers `login.html`
  sur 401 (sauf endpoints `/api/auth/*`).
- **Cert auto-signé** : lancer Playwright avec `ignoreHTTPSErrors: true`.

---

## 2. Routes canoniques

Source : `public/js/bird-config.js` lignes 50–88. **26 pages** distinctes.

| Section (i18n) | id config | URL | Notes |
|---|---|---|---|
| Accueil | `overview` | `overview.html` | dashboard d'entrée |
| Accueil | `today` | `today.html` | la journée en détail |
| En direct | `dashboard` | `dashboard.html` | « Traitement en direct » — chaque enregistrement, étape par étape |
| En direct | `liveboard` | `liveboard.html` | mosaïque KPI kiosque |
| En direct | `dashboard_kiosk` | `dashboard-kiosk.html` | « Bird Pulse » — affichage TV |
| En direct | `spectrogram` | `spectrogram.html` | spectro live |
| Historique | `calendar` | `calendar.html` | calendrier mensuel |
| Historique | `timeline` | `timeline.html` | journal d'une journée |
| Historique | `detections` | `detections.html` | liste filtrable multi-jour |
| Historique | `review` | `review.html` | file de validation |
| Espèces | `species` | `species.html` | fiche détail (deep-link `?species=X`) |
| Espèces | `rarities` | `rarities.html` | raretés |
| Espèces | `recordings` | `recordings.html` | meilleurs enregistrements |
| Espèces | `favorites` | `favorites.html` | watchlist en 4 buckets |
| Indicateurs | `quality` | `quality.html` | fiabilité mesurée à l'écoute |
| Indicateurs | `weather` | `weather.html` | météo & oiseaux |
| Indicateurs | `stats` | `stats.html` | stats générales |
| Indicateurs | `analyses` | `analyses.html` | groupes d'espèces |
| Indicateurs | `models` | `models.html` | Les deux modèles en service comparés, onglet voisin de Qualité |
| Indicateurs | `comparison` | `comparison.html` | rapport saisonnier |
| Indicateurs | `compare` | `compare.html` | comparaison période |
| Indicateurs | `phenology` | `phenology.html` | calendrier phénologique |
| Indicateurs | `migrations` | `migrations.html` | passages dans la région (1.126.0) : `migr-hero` (`data-sci`), `migr-now`, `migr-soon`, `migr-event` (`data-sci`, `data-kind`), `migr-here-{winter|summer}`, `migr-never`, `migr-calendar`, `migr-{heard|all|search|more|check}`, `migr-line`, `migr-announce`, `migr-state` (`data-state` = making, waiting, no_place) ; ailleurs : `header-migrations`, `overview-migration`, `overview-migration-{see|close}` |
| Station | `settings` | `settings.html` | config (10 onglets lazy) |
| Station | `system` | `system.html` | supervision |
| Station | `log` | `log.html` | log live (SSE) |
| Station | `purge` | `purge.html` | corbeille / purge des détections |

**Hors-nav** mais accessibles : `login.html`, `biodiversity.html`,
`gallery.html`→recordings, `recent.html`→calendar,
`index.html`→overview.

**Deep-links via querystring** :

- `species.html?species=<NomVernaculaire>`
- `phenology.html?species=<NomVernaculaire>`
- `review.html?species=<NomVernaculaire>&date=YYYY-MM-DD`
- `detections.html?species=<NomVernaculaire>`
- `stats.html?tab={models|...}`
- `timeline.html?date=YYYY-MM-DD`
- `settings.html#detection` (et autres ancres pour scroll-to)

---

## 3. Convention de sélecteurs

`data-testid` en **kebab-case, préfixé par contexte** :

| Préfixe | Portée |
|---|---|
| `nav-*` | Nav desktop (sections + items) |
| `nav-drawer-*` | Drawer mobile (sections + items) |
| `mobile-nav-*` | Bottom bar mobile |
| `header-*` | Tous utilitaires du header (search, bell, theme, lang, login…) |
| `species-card` | **Plat** — toute carte d'espèce, partout (today/dashboard/favorites). Discriminé par `data-species` / `data-sci` |
| `review-*` | review.html (sélection, actions, bulk, banner, delete) |
| `settings-*` | settings.html et tous les onglets (`settings-<tab>-<config-key>`) |
| `detections-*` | detections.html (liste, export, pagination, row) |
| `filter-period-*` | Composant `<filter-period>` (boutons 1d/7d/30d/…) |
| `filter-confidence-*` | Composant `<filter-confidence>` (slider/edit) |
| `filter-*` (autres) | Filtres globaux d'une page (`filter-species`, `filter-guild`, `filter-family`, `filter-order`, `filter-favorites-only`, `filter-new-species-only`, `filter-reset`) |
| `purge-*` | purge.html (rows, actions, vue Active/Corbeille) |
| `update-banner-*`, `update-modal-*` | Bannière + modal d'auto-update |
| `bug-report-*`, `power-*` | Modals globaux |

Pour les éléments répétés en `v-for`, ajouter aussi un **attribut data
discriminant** : `:data-species`, `:data-sci`, `:data-date`, `:data-time`,
`:data-reason`, `:data-theme`, `:data-lang`, `:data-model`, `data-bucket`,
`:data-confidence`, `:data-chip`.
Cela permet de cibler `[data-testid="species-card"][data-sci="Turdus merula"]`.

**Anti-pattern** : ne pas réintroduire `data-test=` (l'ancienne convention
de `detection.html`, migrée vers `data-testid` au commit `59697d7`).

---

## 4. Couverture actuelle des `data-testid`

Mesures relevées en live au 2026-05-15. Le shell global (nav + header +
mobile-nav + modals) ajoute systématiquement **53** testids à chaque page.

| Page | Total interactifs | data-testid | aria-only | href-only | Testids spécifiques page |
|---|---:|---:|---:|---:|---|
| `overview.html` | — | — | — | — | réécrite en 1.115.0, voir 6.1 |
| `today.html` | — | — | — | — | réécrite en 1.109.0, voir 6.2 |
| `dashboard.html` | — | — | — | — | réécrite en 1.111.0, voir 6.3 |
| `liveboard.html` | 5 | 0 | 0 | 4 | — (sans shell : iframe-like) |
| `dashboard-kiosk.html` | 5 | 0 | 0 | 4 | — (sans shell) |
| `spectrogram.html` | 107 | 53 | 1 | 10 | — |
| `calendar.html` | 95 | 53 | 3 | 11 | — |
| `timeline.html` | 101 | 53 | 0 | 10 | — |
| `detections.html` | 367 | 78 | 50 | 110 | `detections-export-csv`, `detections-export-ebird`, `detections-list`, `detections-pagination`, `detections-result-count`, `detections-row`, `filter-family`, `filter-favorites-only`, `filter-guild`, `filter-new-species-only`, `filter-order`, `filter-reset`, `filter-species`, `filter-species-placeholder`, `filter-species-trigger` |
| `review.html` | 494 | 71 | 43 | 10 | `review-action-confirm`, `review-action-doubtful`, `review-action-reject`, `review-confidence-filter`, `review-list`, `review-reject-by-reason`, `review-row`, `review-row-play`, `review-row-spectro`, `review-select-all`, `review-select-row`, `review-show-more` (+ `filter-period-*`, `review-bulk-*`, `review-go-purge` rendus conditionnellement) |
| `species.html` | 161 | 60 | 6 | 20 | `species-detail-header`, `species-detail-title`, `species-detection-row`, `species-favorite`, `species-next`, `species-picker`, `species-prev` |
| `rarities.html` | 217 | 63 | 34 | 25 | — |
| `recordings.html` | 255 | 63 | 8 | 118 | — |
| `favorites.html` | 116 | 55 | 8 | 10 | `favorites-remove`, `species-card` |
| `quality.html` | 101 | 53 | 0 | 16 | — |
| `weather.html` | 118 | 53 | 0 | 10 | — |
| `stats.html` | 164 | 64 | 27 | 11 | — |
| `analyses.html` | 188 | 64 | 7 | 10 | — |
| `comparison.html` | — | — | — | — | réécrite en 1.107.0, voir 6.20 |
| `compare.html` | 101 | 53 | 0 | 10 | — |
| `phenology.html` | 96 | 53 | 0 | 10 | — |
| `settings.html` | 153 | 96 | 0 | 10 | 42 spécifiques onglet `detection` au boot — `settings-tab-{detection|audio|notif|station|services|species|backup|database|terminal|external-display|monitoring}`, `settings-save-bar`, `settings-save`, `settings-reset-defaults`, `settings-tabs`, et tous les `settings-detection-*` listés ci-dessous |
- **BirdNET V3** (1.127.0) : `settings-detection-mode-{both|v3_perch|v3_birdnet|birdnet|v3|perch}`, `settings-detection-v3`, `-v3-accept`, `-v3-install`, `-v3-progress`, `-v3-error`, `settings-detection-trial`, `-trial-on`, `settings-detection-birdnet3-confidence`, `settings-detection-birdnet3-sf-thresh`, `settings-detection-check`.
- **Trois modèles distingués** (1.128.0) : `BIRDASH.DETECTORS`, `detectorName`, `detectorTexts(t)`, `DETECTOR_MARKS`, `modelClass`, `familySql` ; côté serveur `lib/detectors.js` (`family`, `familySql`, `only`, `signature`, `inService`, `pairOf`, `rulesOf`). `species-model-note` (remplace `species-perch-note`), `st-month-models`, légendes `data-kind`/`data-sig` (`perch|birdnet3|birdnet3+perch`), `models-check` (`data-id` = `second|first`), Comparer `data-detector`.
| `system.html` | 93 | 53 | 0 | 10 | — |
| `log.html` | 96 | 53 | 0 | 10 | — |
| `purge.html` | — | — | — | — | réécrite en 1.110.0, voir 6.26 |

**Settings — testids présents au boot (onglet `detection` actif)** :
`settings-detection-audiofmt`, `…-birdnet-confidence`, `…-birdnet-echo-confidence`,
`…-channels`, `…-dog-filter-cooldown-sec`, `…-dog-filter-enabled`,
`…-dog-filter-threshold`, `…-dual-confirm-enabled`, `…-extraction-length`,
`…-model-option`, `…-noisy-throttle-enabled`, `…-overlap`,
`…-perch-confidence`, `…-perch-min-margin`, `…-perch-standalone-confidence`,
`…-privacy-filter-delete-audio`, `…-privacy-filter-enabled`,
`…-privacy-filter-threshold`, `…-profile-load`, `…-profile-save-as`,
`…-profile-select`, `…-profiles`, `…-range-filter-perch-ebird`,
`…-recording-length`, `…-sensitivity`, `…-sf-thresh`,
`…-throttle-bypass-confidence`, `…-throttle-cooldown-seconds`.
Les autres onglets (`audio`, `notif`, `station`, `backup`, `services`,
`species`, `database`, `external-display`, `terminal`, `monitoring`)
chargent leurs templates en lazy → leurs ~130 testids supplémentaires
n'apparaissent qu'après clic sur l'onglet correspondant.

**Total testids ≈** 53 shell + 219 spécifiques pages = **272** uniques en
production observée (settings ajoute encore ~130 quand tous ses onglets
sont visités).

---

## 5. Comportements asynchrones

### 5.1 SSE — EventSource (toujours pas de WebSocket)

Confirmé en live, **3 endpoints SSE** consommés au boot des pages
suivantes :

| Page | URL SSE | Usage |
|---|---|---|
| `dashboard.html` | `GET /api/audio/monitor` | niveau du micro (barres animées) |
| `dashboard.html` | `GET /api/live/engine` | chaque étape de chaque enregistrement, santé toutes les 10 s |
| `liveboard.html` | `GET /api/audio/monitor` | micro level kiosque |
| `liveboard.html` | `GET /api/logs` | flux pour ticker kiosque |
| `log.html` | `GET /api/logs` | log live complet (le flux exact peut être amorcé après une interaction, pas systématiquement au boot) |
| `settings.html` onglet audio | `GET /api/audio/monitor` | preview niveaux pendant la config |
| `spectrogram.html` | (pas d'SSE au boot ; flux audio bin start sur « ▶ Démarrer ») | — |

### 5.2 Polling global (bird-vue-core.js)

| Cadence | Fonction | Endpoint / effet |
|---|---|---|
| 1 000 ms | tick d'un countdown UI | (UI only) |
| 2 000 ms | `_updatePollTimer` | `GET /api/update-status` |
| 5 min | `refreshAllAlerts` | recharge la bell, le nombre à vérifier (`bell-review-count`, `bell-review`, `bell-unseen`) et le bandeau update |
| 10 min | `loadBirdsAlerts` | rare/nouvelles espèces pour la bell |

### 5.3 Polling par page (mesuré ou tiré du source)

| Page | Cadence | Cible |
|---|---|---|
| `today.html` | 60 s | `refresh` (recharge le jour, passe au suivant à minuit) |
| `dashboard.html` | aucun | tout arrive par les deux flux ; ils se ferment quand l'onglet est caché |
| `dashboard-kiosk.html` | 10 s | horloge |
| `dashboard-kiosk.html` | 30 s | refresh-all + now-marker |
| `dashboard-kiosk.html` | 10 min | météo |
| `liveboard.html` | 10 s | horloge |
| `liveboard.html` | 30 s | refresh-all |
| `liveboard.html` | 10 min | météo |
| `spectrogram.html` | 1 s | horloge |
| `spectrogram.html` | variable | détections live micro |
| `overview.html` | 60 s / 20 s | accueil, à l'instant |
| `system.html` | 5–10 s | services + santé + hardware |
| `settings.html` (audio tab) | 5 s | niveau sonore |
| `settings.html` (external-display tab) | 5 s | status TFT |
| `settings.html` (backup tab) | 2 s | progression backup |
| `timeline.html` | variable | tick UI |
| `log.html` | flux SSE | pas de polling — `EventSource` direct |
| `purge.html` | 5 s | `/api/purge/stats`, seulement tant que des totaux se recalculent |

### 5.4 Endpoints `/api/*` rencontrés (catalogue consolidé)

```
/api/notifications/history       /api/analysis-status
/api/apprise
/api/audio/boost                 /api/audio/config
/api/audio/devices               /api/audio/monitor (SSE)
/api/audio-device                /api/auth/status
/api/backup-{config,history,progress,schedule,status}
/api/birdweather/status          /api/bug-report/status
/api/calendar/month?from=&to=&conf=
/api/calendar/months?conf=
/api/calendar/weather?from=&to=
/api/detection-profiles          /api/detections/bbox?file=
/api/favorites                   /api/favorites/stats
/api/flagged-detections?dateFrom=&dateTo=&limit=
/api/hardware                    /api/health
/api/languages                   /api/logs (SSE)
/api/live/engine (SSE)           /api/live/last?n=&conf=
/api/biodiversity?from=&lang=
/api/models /api/models/compare  /api/network-info
/api/notes?com_name=…            /api/photo?sci=…
/api/purge/{stats,species,list,summary,file}
/api/query (POST, multiplexé)
/api/quality?from=               /api/range-filter/preview?threshold=
/api/rare-today?date=            /api/seasons/report?season=&year=
/api/services                    /api/settings
/api/storage /api/database        /api/setup/status
/api/species-info?sci=&lang=     /api/species-lists
/api/species-names?lang=         /api/species-videos?sci=
/api/system-health               /api/taxonomy?lang=
/api/timeline?date=&minConf=&maxEvents=
/api/update-status               /api/weather?days=
/api/weather/match-summary       /api/weather/range?from=&to=
/api/weather/species-by-condition?codes=|precip_min=|temp_max=|wind_min=
/api/weather/species-heatmap?top= /api/weather/species-profile?species=
/api/home
/api/home/news
```

### 5.5 Implications Playwright

- **SSE** : `page.route('**/api/audio/monitor', …)` peut casser le mic preview
  → désactiver ou mock-er. Idem pour `/api/logs`.
- **Polling court** : un test qui modifie une détection puis vérifie l'UI
  doit attendre ≤ 60 s ou intercepter `/api/query` pour stub-er la réponse.
- **i18n** : préférer `page.waitForFunction(() => document.title.includes('—') && !document.title.startsWith('BirdStation —'))`
  à `expect(page).toHaveTitle(…)` strict.
- **Cert** : `ignoreHTTPSErrors: true` côté config + `--ignore-https-errors`
  côté MCP.
- **SW** : ignorer les warnings `SSL certificate error … sw.js` en dev.
- **Redirections silencieuses** : `index.html`, `gallery.html`, `recent.html`,
  `login.html` (si auth) redirigent **avant** que le test
  ait le temps d'observer la page demandée. Toujours vérifier `location.href`
  après navigation.

---

## 6. Inventaire détaillé par page

### 6.0 Shell global (présent sur toutes les pages avec birdash-shell)

- **Nav desktop** : `nav-{section-home|section-realtime|section-history|section-species|section-indicators|section-system}` (6 sections) + `nav-{overview|today|dashboard|liveboard|dashboard_kiosk|spectrogram|calendar|timeline|detections|review|species|rarities|recordings|favorites|quality|weather|stats|analyses|models|comparison|compare|phenology|settings|system|log|purge}` (26 items).
- **Mobile bottom nav** : `mobile-nav`, `mobile-nav-{overview|today|species|stats|more}`.
- **Header utils** : `header-{model-link|search-toggle|search-input|search-clear|search-results|search-result(*data-sci)|login|logout|birdweather|bug-report|power|tasks *(seulement pendant une tâche)*|tasks-panel|task(*data-kind)|notifications|notifications-panel|theme-toggle|theme-menu|theme-option(*data-theme)|lang-toggle|lang-menu|lang-option(*data-lang)}`.
- **Modals globaux** : `update-banner`, `update-banner-view`, `update-modal`, `update-modal-{close|install|skip|defer|rollback|rollback-failed|reload|force|dismiss}` ; `bug-report-modal`, `bug-report-{close|title|description|attach-logs|cancel|submit}` ; `power-modal`, `power-{close|restart-service|reboot|shutdown|confirm-cancel|slide-track|slide-cancel}`.
- **Skip link** « Aller au contenu » : présent partout, sans testid (P2 — `header-skip-link` à poser).

### 6.1 `overview.html` — Accueil (1.115.0)

- **H2** : la date du jour, `overview-title` ; lien `overview-today` ; phrase du jour `overview-reading` (`:data-level` = less, same, more)
- **Testids** : `overview-sky`, `overview-hero` (`:data-sci`, `:data-kind` = first, back, rare, season, record, sound), `overview-hero-play`, `overview-confirm`, `overview-reject`, `overview-undo`, `overview-next`, `overview-live`, `overview-last`, `overview-live-play`, `overview-news`, `overview-news-all`, `overview-news-card`, `overview-sound`, `overview-sound-play`, `overview-hours`, `overview-birds`, `overview-bird`, `overview-awaited`, `overview-failed`
- **API** : `GET /api/home` (toutes les 60 s), `GET /api/live/last?n=5` (toutes les 20 s), `GET /api/weather?days=1` (30 min), `POST /api/bulk-validate` ; rien depuis un onglet caché.

### 6.2 `today.html` — Aujourd'hui (1.109.0)

- **Title** : `<station> — Aujourd'hui`, ou la date du jour affiché
- **H1** : `Aujourd'hui`
- **Adresse** : `?date=AAAA-MM-JJ&filter=new|rare|review|unsure&sci=<nom scientifique>` ; `?species=<nom commun>` est compris. Sans date, le jour en cours, qui change à minuit.
- **Testids spécifiques** : `today-title` (`data-date`), `today-prev`, `today-next`, `today-pick`, `today-line`, `today-hours`, `today-hour` (`data-hour`, `data-n`), `today-filter` (`data-filter` = `all|new|rare|review|unsure`), `today-sort`, `today-search`, `species-card` (`data-sci`), `today-card-play`, `today-card-open`, `today-player` (`data-sci`), `today-trust`, `today-species-favorite`, `today-now` (`data-time`, `data-status`), `today-play`, `freq-toggle`, `spectro-expand`, `today-listening`, `today-clean`, `today-moment` (`data-time`, `data-status`), `today-more`. Conditionnels : `today-ask` (`data-left`), `today-start`, `today-hour-clear`, `today-back` (autre jour), `today-off` (jour non enregistré), `today-confirm` et `today-reject`, ou `today-done` et `today-undo`, `today-why`, `today-failed`.
- **API au boot** : shell standard, `GET /api/today`, `GET /api/today/moments?date=&sci=` (sauf sur téléphone, où rien n'est ouvert d'office), `GET /api/weather/range`, `GET /api/detections/bbox` ; validation : `POST /api/bulk-validate`.
- **Rafraîchissement** : toutes les 60 s et au retour sur l'onglet, sauf pendant une écoute.

### 6.3 `dashboard.html` — Traitement en direct (réécrite en 1.111.0)

- **Title** : `<station> — Traitement en direct`
- **H1** : `Traitement en direct`
- **Testids spécifiques** : `live-state` (`data-state` = `ok|wait|unknown|catching|late|engine|recorder|link`), `live-flow`, `live-db`, `live-bar-capture`, `live-step-first`, `live-step-second` (`data-on`), `live-result`, `live-hour`, `live-cell` (`data-kind` = `now|birds|aside|empty|off`), `live-filter` (`data-filter`), `live-list`, `live-rec` (`data-id`), `live-item` (`data-v` = `kept|again|aside|excluded`, `data-why`), `live-day`. Conditionnels : `live-mic-down`, `live-more`, `live-last` (`data-time`, `data-status`), `live-listen`, `live-confirm`, `live-reject`, `live-undo`, `live-other`.
- **API au boot** : shell standard, `GET /api/live/last?n=6`, **SSE** `GET /api/live/engine` et `GET /api/audio/monitor` ; validation : `POST /api/bulk-validate`.
- **Animations** : barres `.prog` (styles communs) ; arrêtées avec `prefers-reduced-motion`.

### 6.4 `liveboard.html` — Live Board

- **Title** : `BirdStation — Live Board` *(reste en anglais, pas de re-rendu i18n du titre)*
- **H1** : absent
- **Interactive** : 5 / 0 / 0 / 4
- **Testids spécifiques** : aucun.
- **Critical missing testids** : bouton `d-fullscreen` → `liveboard-fullscreen`. Les 4 `<a>` href-only sont des deep-links vers d'autres pages (déjà stables).
- **API au boot** : `GET /api/audio/monitor` (SSE), `GET /api/logs` (SSE), `GET /api/species-names`, `GET /api/update-status`, `GET /api/weather?days=1`, `POST /api/query`.
- **Notes** : **Pas de shell birdash-vue** (mode kiosque dédié). Polling 10 s horloge / 30 s refresh-all / 10 min météo.

### 6.5 `dashboard-kiosk.html` — Bird Pulse / Kiosk

- **Title** : `BirdStation — Kiosk` *(pas de re-rendu i18n)*
- **H1** : absent
- **Interactive** : 5 / 0 / 0 / 4
- **Testids spécifiques** : aucun.
- **Critical missing testids** : `k-fullscreen` → `kiosk-fullscreen`.
- **API au boot** : `GET /api/species-names`, `GET /api/update-status`, `GET /api/weather?days=1`, `POST /api/query`.
- **Notes** : Idem liveboard — pas de shell, conçu pour affichage TV.

### 6.6 `spectrogram.html` — Spectrogramme live

- **Title** : `Heinsch, Belgium — Spectrogramme live`
- **H1** : `Live`
- **Interactive** : 107 / 53 / 1 / 10
- **Testids spécifiques** : aucun — uniquement le shell.
- **Critical missing testids** :
  - `<select>` source (Live Micro / Réécoute détections) → `spec-source`
  - Bouton « ▶ Démarrer » → `spec-start` *(⚠ déclenche un flux audio — pas à cliquer en READ-ONLY)*
  - Pills gain (Off/+6/+12/+18/+24) → `spec-gain-{value}`
  - Pills HP / LP (mêmes valeurs que today) → `spec-{hp|lp}-{value}`
- **API au boot** : shell standard + `POST /api/query`. Le flux audio binaire n'est ouvert qu'après « Démarrer ».
- **Notes** : Polling 1 s horloge.

### 6.7 `calendar.html` — Calendrier

- **Title** : `Heinsch, Belgium — Calendrier`
- **H1** : `Calendrier`
- **Interactive** : 95 / 53 / 3 / 11
- **Testids spécifiques** (1.89.0) : `cal-strip`, `cal-prev-month`, `cal-next-month`, `cal-title` (ouvre le sélecteur), `cal-year-picker`, `cal-py-{année}`, `cal-pm-{0..11}`, `cal-today`, `cal-grid` (cellules `:data-date`), `cal-panel`, `cal-panel-weather`, `cal-panel-first`, `cal-signal-chip` `:data-species` `:data-date`.
- **Adresse** : `?date=YYYY-MM-DD` (jour sélectionné) ou `?month=YYYY-MM`.
- **API au boot** : `GET /api/calendar/month?from=2026-05-01&to=2026-05-31&conf=0.7` (data driver), `GET /api/calendar/weather?from=&to=`, shell standard, `POST /api/query`. Sélecteur : `GET /api/calendar/months?conf=0.7`.
- **Notes** : Pas de polling actif.

### 6.8 `timeline.html` — Chronologie

- **Title** : `Heinsch, Belgium — Chronologie`
- **H1** : `Chronologie`
- **Interactive** : 101 / 53 / 0 / 10
- **Testids spécifiques** : aucun.
- **Critical missing testids** :
  - Navigation jour (`‹` / `›`) → `tl-prev-day`, `tl-next-day`
  - `<input type="date">` → `tl-date-input`
  - Slider confiance → `tl-confidence`
  - Toggle mode (« Moments marquants » / « Toutes les détections ») → `tl-mode` `:data-mode`
  - Filtres : pastilles `tl-filter-{type}` (`aria-pressed`, 1.117.0) ; `tl-density`, `tl-reset` (zoom)
- **API au boot** : `GET /api/timeline?date=2026-05-15&minConf=0.475&maxEvents=8`, shell standard, `POST /api/query`.
- **Notes** : URL synchronisée avec `?date=YYYY-MM-DD`.

### 6.9 `detections.html` — Détections

- **Title** : `Heinsch, Belgium — Détections`
- **H1** : `Détections`
- **Interactive** : 367 / 78 / 50 / 110
- **Testids spécifiques** : `detections-export-csv`, `detections-export-ebird`, `detections-list`, `detections-pagination`, `detections-result-count`, `detections-row`, `filter-family`, `filter-favorites-only`, `filter-guild`, `filter-new-species-only`, `filter-order`, `filter-reset`, `filter-species`, `filter-species-placeholder`, `filter-species-trigger`.
- **Critical missing testids** :
  - `<button ▶>` × N (play par ligne) → `detections-row-play` (avec `:data-id`)
  - Bouton spectro / actions par ligne (s'il existe) → `detections-row-spectro`
  - Checkbox de sélection par ligne, si applicable → `detections-row-select`
- **API au boot** : `GET /api/favorites`, `GET /api/taxonomy?lang=fr`, shell standard, `POST /api/query`.
- **Notes** : 50 boutons ont `aria-label` (donc ciblables) — c'est la page la mieux a11y-fournie.

### 6.10 `review.html` — À valider

- **Title** : `Heinsch, Belgium — À valider`
- **H1** : `À valider`
- **Interactive** : 494 / 71 / 43 / 10
- **Testids spécifiques** (1.93.0) : `review-toolbar`, `review-counts`, `review-unreviewed`, `review-view-{list|groups|sheet}`, `review-source` (planche), `review-status`, `review-sort`, `review-hide-done`, `review-keys-btn`, `review-reason-all`, `review-reason` (`data-reason` = code de règle, `aria-pressed`, un second appui retire la règle), `review-selbar`, `review-select-all`, `review-select-filter`, `review-confidence-filter`, `review-range`, `review-list`, `review-row`, `review-select-row`, `review-row-play`, `review-row-spectro`, `review-action-{confirm|doubtful|reject}`, `review-pager`, `review-{prev|next}`, `review-groups`, `review-group` (`data-sci`, `data-reason`), `review-group-{see|confirm|doubtful|reject}`, `review-sample-play`. Conditionnels : `review-bulk-bar`, `review-bulk-{confirm|doubtful|reject}`, `review-ask`, `review-ask-{cancel|go}`, `review-undo`, `review-undo-btn`, `review-keys`, `review-species-filter-banner`, `review-clear-species-filter`, `review-go-purge`, `review-empty`.
- **Planche** (1.125.0, `?view=sheet&source=unjudged`) : `review-sheet` (`data-sci`), `sheet-queue`, `sheet-species` (`data-sci`, `aria-current`), `sheet-crop-{clip|call|box}`, `sheet-settings`, `sheet-set`, `sheet-{low|high|span|contrast|cols|gain|highpass|fade|reset}`, `sheet-cell` (`data-key`, `data-state` = wait, ok, gone, failed), `sheet-mark`, `sheet-detail` (`data-key`), `sheet-{before|listen|after|large}`, `sheet-one-{confirm|doubtful|reject}`, `sheet-bar`, `sheet-marked-{reject|doubtful|confirm}`, `sheet-unmark`, `sheet-others-{confirm|reject}`, `sheet-progress`, `sheet-empty`.
- **Notes** : pas de `confirm()` du navigateur ; les actions de masse passent par `review-ask` (aperçu) puis `review-undo` (10 s).
- **API au boot** : `GET /api/weather/range?from=&to=`, shell standard, `POST /api/query`.
- **Notes** : Pas de polling automatique. Note du commit `b73b7da` (mai 2026) : la modal de suppression locale n'existe plus — la suppression se fait via `purge.html`.

### 6.11 `species.html` — Détail espèce

- **Title** : `<station> — Fauvette à tête noire` (1.94.0)
- **H1** : `Espèces`
- **Interactive** : 161 / 60 / 6 / 20
- **Testids spécifiques** (1.94.0) : `species-back`, `species-detail-header`, `species-detail-title`, `species-favorite`, `species-prev`, `species-picker`, `species-next`, `species-size`, `species-wingspan`, `species-weight`, `species-kpis`, `species-below`, `species-none-at-threshold`, `species-best`, `species-best-row`, `species-best-play`, `species-recent`, `species-detection-row`, `species-detection-play`, `species-month-hour`, `species-perch-note`.
- **Critical missing testids** :
  - Arrows `‹` / `›` (`sp-arrow`) — déjà couvert par `species-prev`/`-next` mais pose à vérifier sur deux occurrences.
  - Boutons « Définir par défaut » / « Bannir » → `species-set-default`, `species-ban`
  - Carousel vidéos (`▶ 4` `sp-video-thumb`) → `species-video-thumb` `:data-idx`
  - Bouton « 🔗 Partager » → `species-share`
  - Textarea note perso → `species-personal-note`
- **API au boot** : `GET /api/notes?com_name=…`, `GET /api/species-info?sci=&lang=`, `GET /api/species-videos?sci=`, `GET /api/weather/species-profile?species=`, shell standard, `POST /api/query`.

### 6.11b `lifelist.html` — Liste de vie (1.95.0)

- **Title** : `<station> — Liste de vie`
- **Cartes (1.116.0)** : `ll-kpi-{new|recent|check}` filtrent (`aria-pressed`) ; `ll-kpi-all` informe.
- **Testids spécifiques** : `ll-kpi-{all|new|recent|check}`, `ll-search`, `ll-sort`, `ll-chip-{all|new|recent|confirmed|check}`, `ll-row` (`data-sci`, `data-status` = `confirmed` / `check` / vide), `ll-first` (écoute de la première détection), `ll-check-btn`. Conditionnels : `ll-check-panel`, `species-check` (panneau partagé avec les raretés, 1.96.0), `ll-confirm`, `ll-reject`, `ll-undo`.
- **Adresse** : `?f=new|recent|confirmed|check`, `?sort=`, `?q=`.
- **API au boot** : shell standard, `POST /api/query` (species_stats, validations). Vérifier : `POST /api/bulk-validate`.

### 6.12 `rarities.html` — Raretés (1.96.0)

- **Title** : `<station> — Raretés`
- **Règle** : rare = au plus N détections (réglage `rarityThreshold`, 10 par défaut) sur tout l'historique, au seuil de confiance ; la période ne fait que choisir les espèces rares entendues pendant ce temps.
- **Testids spécifiques** : `rr-filters-toggle` (téléphone), `rr-threshold`, `rr-kpi-heard`, `rr-kpi-{rare|once|new|check}`, `rr-recent-row`, `rr-recent-play`, `rr-sort`, `rr-row` (`data-sci`, `data-status`), `rr-ebird`, `rr-check-btn`. Conditionnels : `rr-check-panel`, `species-check`, `species-check-play`, `ll-confirm`, `ll-reject`, `ll-undo`.
- **Adresse** : `?p=1d|7d|30d|90d|1y`, `?from=&to=`, `?max=`, `?f=once|new|check`, `?sort=`.
- **API au boot** : shell standard, `POST /api/query` (species_stats, validations, daily_stats), `GET /api/ebird-regional`, `GET /api/weather/range`. Vérifier : `POST /api/bulk-validate`.

### 6.13 `recordings.html` — Meilleurs enregistrements (1.97.0)

- **Title** : `<station> — Meilleurs enregistrements`
- **Règle** : un extrait par espèce (nom scientifique) : confirmé à la main, puis trouvé par les deux modèles à ±3 s (les deux au-dessus du seuil), puis la confiance, puis le plus récent ; seuls les 40 extraits les plus sûrs d'une espèce et ses extraits confirmés sont comparés.
- **Testids spécifiques** : `rc-filters-toggle` (téléphone), `rc-count`, `rc-sort`, `rc-card` (`data-sci`, `data-ok`, `data-agree`), `rc-season` (1.97.1), `rc-play`, `rc-spectro` (petit spectrogramme dessiné pour les cartes visibles, 1.97.1), `rc-download`, `rc-more`.
- **Adresse** : `?p=1d|7d|90d|1y|all`, `?from=&to=`, `?sort=date|conf|n|species`.
- **API au boot** : shell standard, `POST /api/query` (une requête `WITH`, puis `monthly_stats` et `hourly_stats`), `GET /api/weather/range` ; les sons des cartes visibles pour leur spectrogramme.

### 6.14 `favorites.html` — Favoris (1.98.0)

- **Title** : `<station> — Favoris`
- **Filtres (1.116.0)** : `fv-kpi-active` et `fv-kpi-dormant` sont des boutons (`aria-pressed`), un second appui enlève le filtre ; `fv-kpi-total` et `fv-kpi-today` informent.
- **Testids spécifiques** : `fv-kpi-{total|active|today|dormant}`, `fv-notify` (`data-on`), `fv-search`, `fv-add-btn`, `species-card` (`data-species`, `data-group` = `active|recent|dormant|never`), `fv-state`, `fv-season`, `fv-last`, `fv-play`, `fv-spectro`, `favorites-remove`. Conditionnels : `fv-sync`, `fv-add`, `fv-add-search`, `fv-add-item` (`data-sci`), `fv-undo`, `fv-undo-btn`, `fv-empty`.
- **API au boot** : `GET /api/favorites`, `GET /api/favorites/stats?conf=` (dernière détection date et heure, totaux au seuil, par nom scientifique ; `notify_favorites`), `POST /api/query` (saisonnalité, espèces entendues pour l'ajout), `GET /api/weather/range`, shell standard.

### 6.15 `quality.html` — Qualité de détection (1.104.0)

- **Title** : `<station> — Qualité de détection`
- **H1** : `Qualité`
- **Adresse** : `?range=30d|90d|1y|all` (blocs sous « Période » ; la fiabilité ne dépend pas de la période).
- **Testids spécifiques** : `quality-headline`, `quality-draw` (vers `review.html?mode=calibration`), `quality-reliability`, `quality-detector` (`data-detector`), `quality-thresholds`, `quality-who` (`data-who` = `both|birdnet|perch`), `quality-threshold` (`data-th`), `quality-choice`, `quality-period` (`data-period`), `quality-species`, `quality-list` (`data-list` = `doubted|never`), `quality-card` (`data-sci`), `quality-listen`, `quality-confirm`, `quality-reject`, `quality-undo`, `quality-more`, `quality-agreement`, `quality-chain`, `quality-step` (`data-step`), `quality-days`. Conditionnels : `quality-old`, `quality-progress`, `quality-warning`, `quality-round`, `quality-agreement-none`, `quality-agreement-row` (`data-sci`), `quality-change`, `quality-failed`.
- **API au boot** : shell standard, `GET /api/quality?from=` ; `GET /api/groups/clip` après un rejet ; validation : `POST /api/bulk-validate`. Tirage : `GET /api/quality/random-sample?balanced=1`.

### 6.16 `weather.html` — Météo & Oiseaux (1.101.0)

- **Title** : `<station> — Météo & Oiseaux`
- **H1** : `Météo & Oiseaux`
- **Testids spécifiques** : `wx-today`, `wx-forecast`, `wx-effects`, `wx-effect` (`data-cond` = `frost|heat|rain|wind|fog|storm`, `data-ratio`), `wx-species`, `wx-lb` (`data-cond`), `wx-temp`, `wx-search`, `wx-search-summary`.
- **Adresse** : `?temp_min=&temp_max=&precip_min=&precip_max=&wind_min=&wind_max=&hour_min=&hour_max=&date_from=&date_to=&codes=` (unités de l'API : °C, mm/h, km/h ; la page convertit en °F et mph si besoin).
- **API au boot** : `GET /api/weather?days=30` (journalier sur 30 jours, horaire aujourd'hui et demain), `POST /api/query` (détections par jour), `GET /api/weather/effects?conf=` (effets à saison et heure égales, espèces, espèce × température), `GET /api/weather/search?…&conf=` (recherche), shell standard.

### 6.17 `stats.html` — Statistiques (1.99.0)

- **Title** : `<station> — Statistiques`
- **H1** : `Statistiques`
- **Période par défaut** : 12 derniers mois ; filtres en tête de page sur téléphone.
- **Testids spécifiques** : `stats-reset`, `stats-refresh`, `stats-export-csv`, `stats-qplay`, `st-kpi-{total|species|new|per-day|rich|days}`, `st-main-chart`, `st-main-metric` (`data-metric` = `perDay|totals`, semaines et mois), `st-yoy-metric` (`data-metric` = `rich|perDay`), `st-trends`, `st-trend-mode` (`data-mode` = `year|season`, 1.99.1), `st-trend` (`data-side` = `rising|falling`, `data-sci`), `st-month-year` (`data-year`), `st-new`. Conditionnels : `st-period-note` (changement de détecteurs ou panne dans la période), `st-trends-warn` (les deux années comparées n'ont pas les mêmes détecteurs ; nomme les changements), `st-season-not-yet` (même saison impossible : détecteurs différents ou trop peu de jours).
- **API au boot** : `GET /api/trends?from=&to=&conf=&fdow=` (un seul appel : phases des modèles et pannes, chiffres de la période, année par année, espèces par mois, listes de l'année, espèces en hausse ou en baisse), shell standard.

### 6.18 `models.html` — Modèles (1.105.0)

- **Title** : `<station> — Modèles`
- **H1** : `Modèles`
- **Adresse** : `?range=30d|90d|1y|all`. L'ancienne adresse `stats.html?tab=models` y renvoie.
- **Testids spécifiques** : `models-headline`, `models-engine` (`data-detector`), `models-choice`, `models-period` (`data-period`), `models-days`. Avec deux modèles et des réglages datés : `models-tile` (`data-kind` = `both|perch|birdnet`), `models-species`, `models-kind` (`data-kind` = `all|both|perch|birdnet`), `models-row` (`data-sci`, `data-kind`), `models-checks`, `models-histogram`. Conditionnels : `models-short` (moins de 14 jours comparables), `models-single`, `models-none`, `models-tag` (`data-tag` = `confirmed|refuted|once|below`), `models-listen`, `models-confirm`, `models-reject`, `models-undo`, `models-more`, `models-check` (`data-id`), `models-checks-none`, `models-event`, `models-failed`.
- **Modèle à l'essai** (1.127.0, `js/bird-trial.js`, `#trial`, `GET /api/trial`, `/api/trial/songs`, `POST /api/trial/judge`) : `trial`, `trial-state`, `trial-waiting`, `trial-score` (`data-score`), `trial-short`, `trial-tile` (`data-kind` = `both|trial|station`), `trial-verdicts`, `trial-row` (`data-sci`), `trial-open`, `trial-songs`, `trial-song`, `trial-play`, `trial-right`, `trial-wrong`, `trial-more`. Absent sans essai en cours ni passé.
- **API au boot** : shell standard, `GET /api/models/compare?from=` ; `GET /api/groups/clip` après un rejet ; validation : `POST /api/bulk-validate`.

### 6.19 `analyses.html` — Analyses par groupe (1.103.0)

- **Title** : `<station> — Analyses par groupe`
- **H1** : `Analyses par groupe`
- **Adresse** : `?by=guild|family|order&key=<groupe>&range=30d|90d|1y|all`, `?by=favorites`, `?by=list&key=<sci>,<sci>` ; `?species=<nom commun>&sci=<sci>` ouvre la guilde de l'espèce et la marque. L'ancienne guilde `waterbirds` ouvre `waterfowl`.
- **Testids spécifiques** : `groups-choice`, `groups-kind` (`data-kind`), `groups-period` (`data-period`), `groups-card` (`data-key`), `groups-head` (`data-key`), `groups-back`, `groups-select`, `groups-csv`, `groups-weeks`, `groups-year` (`data-year` = `typ` ou une année), `groups-line` (`data-sci`), `groups-check`, `groups-check-card` (`data-sci`), `groups-listen`, `groups-confirm`, `groups-reject`, `groups-undo`, `groups-check-all`, `groups-hours`, `groups-sun`, `groups-years`, `groups-yearline`, `groups-table`, `groups-species` (`data-sci`). Conditionnels : `groups-detectors` (détecteurs différents un an plus tôt), `groups-search` et `groups-tag-remove` (sélection libre), `groups-empty`, `groups-failed`.
- **API au boot** : shell standard, `POST /api/query` (liste des espèces), `GET /api/taxonomy`, `GET /api/groups`, puis `GET /api/groups/detail` ; `GET /api/groups/clip` après un rejet ; validation : `POST /api/bulk-validate` ; export : `POST /api/export/detections`.

### 6.20 `comparison.html` — Saisons (1.107.0, onglet de Statistiques)

- **Title** : `<station> — Hiver 2026–2027` (la saison affichée)
- **H1** : `Saisons`
- **Adresse** : `?s=winter-2026` (un hiver porte l'année où il commence) ; sans rien, la saison en cours. Les anciennes adresses `?season=winter&year=2027` (année de fin) sont comprises.
- **Testids spécifiques** : `season-name` (`data-season`), `season-prev`, `season-next`, `season-pick`, `season-headline`, `season-arrivals`, `season-departures`, `season-move` (`data-sci`, `data-unsure`), `season-more`, `season-years`, `season-year` (`data-season`), `season-species`, `season-sp` (`data-sci`), `season-species-more`, `season-best`. Conditionnels : `season-current` (autre saison affichée), `season-compared` ou `season-why` (`data-why` = `detectors|days|list`), `season-list-note`, `season-expected`, `season-expected-row` (`data-sci`), `season-fresh`, `season-card` (`data-sci`), `season-listen`, `season-confirm`, `season-reject`, `season-undo`, `season-failed`.
- **API au boot** : shell standard, `GET /api/seasons/report?s=` ; écoute : `GET /api/groups/clip` ; validation : `POST /api/bulk-validate`.

### 6.21 `compare.html` — Comparer (1.102.0)

- **Title** : `<station> — Comparer`
- **H1** : `Comparer`
- **Adresse** : `?a=<sci>&b=<sci>&range=30d|90d|1y|all` (`year` et `season` des anciens liens valent `1y`) ; sans espèces, la première paire de la station.
- **Testids spécifiques** : `compare-choice`, `compare-species` (`data-side` = `a|b`, champ avec flèches et Entrée), `compare-swap`, `compare-period` (`data-period`), `compare-pairs` (`data-kind` = `pairs|classics`, champ avec recherche), `compare-pair` (`data-a`, `data-b`), `compare-verdict` (`data-verdict` = `more|chance|rarely|few`), `compare-card` (`data-side`), `compare-checked`, `compare-moments`, `compare-moment`, `compare-listen`, `compare-confirm`, `compare-reject`, `compare-undo`, `compare-weeks`, `compare-year` (`data-year`). Conditionnel : `compare-same` (deux fois la même espèce).
- **API au boot** : shell standard, `POST /api/query` (liste des espèces), `GET /api/compare/pairs`, `GET /api/compare?a=&b=&from=&conf=` ; validation : `POST /api/bulk-validate`.

### 6.22 `phenology.html` — Calendrier phénologique (1.100.0)

- **Title** : `<station> — Phénologie`
- **H1** : `Calendrier phénologique observé`
- **Adresse** : `?species=<nom commun>&sci=<nom scientifique>` (le nom scientifique l'emporte) ; sans espèce, la plus détectée.
- **Testids spécifiques** : `ph-species`, `ph-mode` (`data-mode` = `presence|abundance|hourly`), `ph-status`, `ph-ribbon`, `ph-typical`, `ph-year-row` (`data-year`, 52 cases `.pb-c` avec `data-heard`, `data-state` = `ok|na|future`), `ph-legend`, `ph-phases`. Conditionnels : `ph-week-zoom`, `ph-arrivals` (espèce présente une partie de l'année).
- **API au boot** : shell standard, `POST /api/query` (liste des espèces depuis `species_stats`), `GET /api/phenology?sci=&conf=` ; au clic sur une semaine, `POST /api/query` (heures, premières et dernières heures, meilleures détections, par nom scientifique et dates).

### 6.23 `settings.html` — Configuration

- **Title** : `Heinsch, Belgium — Configuration`
- **H1** : `Configuration`
- **Interactive** : 153 / 96 / 0 / 10 (au boot, onglet `detection` actif)
- **Testids spécifiques** : `settings-tabs`, `settings-save-bar`, `settings-save`, `settings-reset-defaults`, `settings-tab-{detection|audio|notif|station|services|species|backup|database|terminal|external-display|monitoring}` (11), plus 28 `settings-detection-*` au boot — voir § 4 pour la liste complète. Les autres onglets sont lazy : leurs ~130 testids n'apparaissent qu'à l'ouverture.
- **Critical missing testids** :
  - Boutons info (`info-btn` × N « i ») → `settings-info` `:data-key`
  - Indicateur « save dirty » → `settings-save-msg` (existant côté JS mais pas relevé ici car non visible au boot)
- **API au boot** : énorme — `GET /api/{notifications/history, apprise, audio/{boost, config, devices}, backup-{config,history,progress,schedule}, detection-profiles, languages, models, range-filter/preview?threshold=, services, settings, settings/auto-purge, species-lists}`, plus shell standard.

### 6.24 `system.html` — Supervision

- **Title** : `Heinsch, Belgium — Système`
- **H1** : `Supervision`
- **Interactive** : 93 / 53 / 0 / 10
- **Testids spécifiques** : aucun.
- **Critical missing testids** :
  - Tabs (Santé / Modèle / Données / Externe / Terminal / Configuration) (`sys-tab-btn`) → `system-tab` `:data-tab`
  - Actions service (start/stop/restart par ligne) → `system-service-action` `:data-service` `:data-action`
- **API au boot** : `GET /api/{audio-device, backup-status, hardware, health, network-info, services, system-health}` + shell.

### 6.25 `log.html` — Log live

- **Title** : `Heinsch, Belgium — Log live`
- **H1** : `Log live`
- **Interactive** : 96 / 53 / 0 / 10
- **Testids spécifiques** (1.120.0) : `log-state`, `log-pause`, `log-clear`, `log-filter` (`data-filter` = `all|detection|birdweather|error|api|recording|cleanup`), `log-lines`.
- **Critical missing testids** :
  - Boutons « ⏸ Pause » / « Effacer » (`rv-btn-outline`) → `log-pause`, `log-clear`
  - Filtres (Tous / 🟢 Détections / 🔵 BirdWeather / 🔴 Erreurs / ⚙️ API) (`log-filter`) → `log-filter` `:data-channel`
- **API au boot** : shell standard. Le flux SSE `/api/logs` peut être amorcé après une interaction (Pause/Resume) ou immédiatement selon l'auto-start.

### 6.26 `purge.html` — Purge / Corbeille (réécrite en 1.110.0)

- **Title** : `<station> — Purge`
- **H1** : `Purge`
- **Adresse** : `?view=trash&status=&sci=&from=&to=&min=&max=&det=&nosound=1&batch=` ; les anciens `?species=` (nom commun) et `?date=` sont compris.
- **Testids spécifiques** : `purge-tab-active`, `purge-tab-trash`, `purge-choice` (`data-choice` = `rejected|below|nosound`), `purge-filters`, `purge-species`, `purge-species-menu`, `purge-from`, `purge-to`, `purge-detector`, `purge-status`, `purge-min`, `purge-max`, `purge-nosound`, `purge-reset`, `purge-none`. Conditionnels : `purge-result`, `purge-page`, `purge-trash-all`, `purge-trash-selected`, `purge-row` (`data-key`, `data-status`), `purge-row-spectro`, `purge-row-trash`, `purge-row-restore`, `purge-prev`, `purge-next`, `purge-dialog` (`data-state` = `wait|ask|run`), `purge-held`, `purge-word`, `purge-cancel`, `purge-go`, `purge-stop`, `purge-done`, `purge-undo`, `purge-failures`, `purge-pending`, `purge-failed`, `purge-batches`, `purge-batch` (`data-batch`), `purge-restore-batch`, `purge-delete-batch`, `purge-empty`, `purge-restore-selected`, `purge-delete-selected`.
- **API au boot** : shell standard, `GET /api/purge/stats`, `GET /api/purge/species`, puis `GET /api/purge/list` si un choix est fait. Écritures : `POST /api/purge/{trash,restore,delete,stop}` (à ne jamais lancer sur une vraie station dans un test).

### 6.27 `biodiversity.html` — Biodiversité (1.106.0, hors-nav, onglet de Statistiques)

- **Title** : `<station> — Biodiversité`
- **H1** : `Biodiversité`
- **Adresse** : `?range=30d|90d|1y|all` (12 mois par défaut).
- **Testids spécifiques** : `bio-choice`, `bio-period` (`data-period`), `bio-csv`, `bio-headline`, `bio-kind` (`data-kind` = `regular|frequent|occasional|brief`), `bio-names`, `bio-months`, `bio-metric` (`data-metric` = `effective|perDay`), `bio-calendar`, `bio-sort` (`data-sort` = `share|month|name`), `bio-cal-row` (`data-sci`), `bio-cal-more`, `bio-trust`, `bio-trust-kind` (`data-trust` = `confirmed|doubted|few|unheard`), `bio-card` (`data-sci`), `bio-listen`, `bio-cards-more`, `bio-turnover`, `bio-turn` (`data-month`), `bio-turn-more`, `bio-tree`, `bio-order` (`data-order`). Conditionnels : `bio-effective`, `bio-mixed` (détecteurs changés dans la période), `bio-turn-settings` (réglages changés entre les deux mois), `bio-confirm`, `bio-reject`, `bio-undo`, `bio-failed`.
- **API au boot** : shell standard, `GET /api/biodiversity?from=&lang=` ; écoute : `GET /api/groups/clip` ; validation : `POST /api/bulk-validate`.

### 6.28 Pages-redirection (non-instrumentables sans bypass)

| Source | Cible observée | Recommandation |
|---|---|---|
| `index.html` | `today.html` | Tester avec `goto('index.html')` puis assert sur `today` |
| `login.html` | `overview.html` *(si déjà auth)* | Tester en context non-auth pour voir le vrai formulaire — `header-login`, inputs, bouton submit attendus (P1) |
| `recent.html` | `calendar.html` | Confirmer redirect côté Caddy |
| `gallery.html` | `recordings.html` | Idem |
| `stats.html?tab=models` | `models.html` | Ancienne adresse |

---

### Infobulles (1.116.0, toutes les pages)

- Une seule bulle, `#bird-tip` (`role="tooltip"`, classe `on` quand elle est visible) : l'attribut `title` de l'élément survolé est retiré le temps de l'affichage, puis remis. Un test qui lit `title` doit le faire avant de survoler.
- Réglage : `settings.html#station`, `settings-tip-clear` (curseur de 0 à 80) et `settings-tip-value` ; `localStorage.birdash_tip_clear`, 50 par défaut.

## 7. Backlog d'instrumentation P0/P1/P2

Reconstitué à partir du crawl 2026-05-15. Priorisé par impact test.

### P0 — actions destructives ou load-bearing sans hook stable

- [x] **purge.html** : fait en 1.110.0, voir 6.26.
- [ ] **review.html** : valider que `review-bulk-bar` apparaît dans le DOM
  (même `display:none`) pour permettre l'assert sans condition.
- [ ] **settings.html** : `settings-save-bar` n'existe que s'il y a des modifications ; après un enregistrement réussi elle disparaît et un message bref s'affiche. `settings-save-msg` ne porte plus que les erreurs.

### P1 — utile pour des tests E2E sérieux

- [x] **dashboard.html** : fait en 1.111.0, voir 6.3.
- [ ] **spectrogram.html** : `spec-source`, `spec-start` (avec note d'avertissement READ-ONLY), `spec-{gain|hp|lp}-*`, `spec-fmax`.
- [x] **calendar.html** : `cal-{prev|next}-month`, `cal-year-picker`, `cal-signal-chip` + `:data-species` `:data-date` (1.89.0).
- [ ] **timeline.html** : `tl-{prev|next}-day`, `tl-date-input`, `tl-confidence`, `tl-mode`, `tl-filter` `:data-filter`.
- [ ] **detections.html** : `detections-row-play` (avec `:data-id`), `detections-row-spectro`, `detections-row-select`.
- [ ] **rarities.html** : `rarities-threshold`, `rarities-refresh`, `rarities-reset`, `rarities-kpi-*`.
- [ ] **recordings.html** : `recordings-tab`, `recordings-sort`, `recordings-search`, `recordings-select-all`, `recordings-row-{play|spectro}`.
- [ ] **favorites.html** : `favorites-filter-input`, `favorites-resync-banner`, `favorites-resync`.
- [x] **quality.html** : `quality-period`, `quality-list`, `quality-card`, `quality-threshold` (1.104.0).
- [ ] **weather.html** : `weather-preset` (5 valeurs), `weather-{temp|wind|precip}-{min|max}`, `weather-toggle`.
- [ ] **stats.html** : `stats-tab`, `stats-reset`, `stats-refresh`, `stats-export-csv`, `stats-qplay`, `stats-models-col` `:data-col`.
- [x] **analyses.html** : `groups-kind`, `groups-period`, `groups-card`, `groups-line`, `groups-check-card` (1.103.0).
- [x] **compare.html** : `compare-species` `:data-side`, `compare-swap`, `compare-period` (1.102.0).
- [ ] **phenology.html** : `phenology-species-trigger`, `phenology-suggestion` `:data-species`.
- [ ] **system.html** : `system-tab`, `system-service-action` `:data-service` `:data-action`.
- [ ] **log.html** : `log-pause`, `log-clear`, `log-filter` `:data-channel`.
- [ ] **liveboard.html / dashboard-kiosk.html** : `liveboard-fullscreen`, `kiosk-fullscreen` ; et **réparer l'i18n du titre** (reste en `BirdStation —`).

### P2 — finition / cosmétique

- [ ] **species.html** : `species-set-default`, `species-ban`, `species-video-thumb` `:data-idx`, `species-share`, `species-personal-note`. Plus carrousel photos (`species-thumb-{i}`), profil météo (`species-weather-bar-row`).
- [ ] Skip-link partagé : `header-skip-link` (présent partout, sans hook).
- [ ] Mobile drawer overlay : wrapper `mobile-drawer` (les items ont déjà `nav-drawer-*`).
- [ ] **species.html** : régression i18n du `<title>` qui devient
  `BIRDASH — <espèce>` au lieu de `<siteName> — <espèce>` — incohérent
  avec les 25 autres pages.

### Hygiène

- [ ] Quand une page est instrumentée, mettre à jour les sections § 4 et § 6 ci-dessus.
- [ ] Si un `v-model` est ajouté dans `settings/*.html`, relancer
  `python3 /tmp/instrument-settings.py` (ou le réintégrer dans `scripts/`)
  pour auto-injecter le testid manquant.
- [ ] Surveiller la dérive du `<title>` non-i18n sur `liveboard.html`,
  `dashboard-kiosk.html`, `comparison.html`, `species.html`.

---

## 8. Exemple Playwright

Avec les testids posés, un test peut maintenant ressembler à :

```js
test('valide une détection depuis review', async ({ page }) => {
  await page.goto('https://192.168.2.217/birds/review.html');
  await page.getByTestId('filter-period-7d').click();

  const row = page.locator('[data-testid="review-row"]').first();
  await expect(row).toBeVisible();
  await row.getByTestId('review-action-confirm').click();

  await expect(row).toHaveAttribute('data-validation', 'confirmed');
});

test('change la sensibilité BirdNET', async ({ page }) => {
  await page.goto('https://192.168.2.217/birds/settings.html');
  await page.getByTestId('settings-tab-detection').click();
  await page.getByTestId('settings-detection-sensitivity').fill('1.25');
  await page.getByTestId('settings-save').click();
  await expect(page.getByTestId('settings-save-msg')).toContainText(/ok|saved/i);
});

test('filtre detections par espèce via deep-link', async ({ page }) => {
  await page.goto('https://192.168.2.217/birds/detections.html?species=Turdus%20merula');
  await page.waitForFunction(() => document.title.includes('—') && !document.title.startsWith('BirdStation —'));
  await expect(page.getByTestId('detections-result-count')).toContainText(/\d+/);
  await page.getByTestId('filter-reset').click();
});
```
