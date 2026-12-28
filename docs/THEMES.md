# Theme system

BirdStation ships **22 themes**, the automatic one included, built on a single design-token system in
[`public/css/bird-styles.css`](../public/css/bird-styles.css). This document
covers the architecture, the cascade tricks that keep it small, and how to
add a new theme.

## At a glance

| ID            | Mode  | Accent          | Notes                                |
|---------------|-------|-----------------|--------------------------------------|
| `auto`        | both  | emerald → teal  | Follows OS `prefers-color-scheme`    |
| `forest`      | dark  | emerald         | Default                              |
| `night`       | dark  | violet          |                                      |
| `paper`       | light | teal            |                                      |
| `ocean`       | dark  | cyan            |                                      |
| `dusk`        | dark  | rose            |                                      |
| `sepia`       | light | warm brown      | Reading-optimized parchment palette  |
| `waddenzee`   | light | creek blue      | The Wadden Sea before sunset, wild: Fraunces titles, five drawings, see below |
| `noordzee`    | light | deep sea blue   | The Belgian coast on a windy morning: Jost titles, four drawings, see below |
| `colonial`    | light | moss green      | The notebook of a naturalist about 1930: IM Fell English titles, four drawings, see below |
| `jungle`      | dark  | mint green      | The rain forest at nightfall: Playfair Display titles, four drawings, see below |
| `lab`         | light | teal            | Specimen-label sans — Archivo Narrow + Source Serif 4 |
| `solar-light` | light | Solarized teal  | Schoonover's Solarized Light         |
| `solar-dark`  | dark  | Solarized teal  | Schoonover's Solarized Dark          |
| `nord`        | dark  | Frost cyan      | Arctic Ice Studio Nord               |
| `midnight-galaxy`   | dark  | lavender   |                                |
| `golden-hour`       | dark  | amber      |                                |
| `modern-minimalist` | dark  | light grey |                                |
| `arctic-frost`      | light | deep ice blue | Pack ice under the northern lights: Outfit titles, four drawings, see below |
| `desert-rose`       | light | dusty rose |                                |
| `botanical-garden`  | light | bottle green | Shown as « Royal Glasshouse »: the Royal Greenhouses of Laeken, see below |
| `hicontrast`  | dark  | saturated green | WCAG AAA target                      |

The active theme is set via `data-theme="..."` on `<html>` and persisted in
`localStorage` under the key `birdash_theme`. The button of the header opens a
window (`ThemeWindow` in `bird-vue-core.js`) with a picture and a line about each
theme; the list itself is the `THEMES` array there. A picture is not an image: it
carries the `data-theme` of its theme and is drawn with its real tokens.

## Token reference

All themes declare the same set of CSS custom properties. Code throughout
the app reads these — never raw hex values.

### Surfaces (per theme)

```
--bg-deep      darkest layer (header, scrim base)
--bg-page      page background
--bg-card      card / panel surface (= --surface-1)
--bg-card2     hovered / nested card surface (= --surface-2)
--bg-hover     interactive hover state (= --surface-3)
--bg-input     form field background
--border       neutral border
--border-light slightly lighter border for emphasis
```

The three `--surface-*` aliases are declared once at `:root` and resolve via
the cascade — they always follow the active theme's `--bg-*` values.

### Text (per theme)

```
--text-main   body text — required to clear WCAG AA on --bg-card
--text-muted  secondary text — also required to clear AA on --bg-card
--text-faint  decorative ONLY (placeholders, separators) — not body-safe
```

`--text-faint` does not need to clear AA. It's flagged in the source as
"decorative only" so reviewers don't reach for it for body text.

### Accent (per theme)

```
--accent       brand color
--accent-dim   slightly darker variant for hover/active states
--on-accent    foreground color for text/icons sitting on --accent
               (handpicked per theme — not derivable from accent alone)
```

### Accent-derived (computed once globally)

```
--accent-glow  color-mix(in srgb, var(--accent) 12%, transparent)
--focus-ring   color-mix(in srgb, var(--accent) 45%, transparent)
```

These are declared **once at `:root`** and re-evaluate per theme automatically
because CSS variables resolve at the use site (not the declaration site).
A new theme only needs to set `--accent`; the glow and focus ring follow.

### Semantic palette

```
--success  positive feedback (validation OK, healthy state)
--info     informational (neutral notices)
--warning  caution (review pending, slow)
--danger   error (failure, destructive action)
--amber    semantic amber for warnings/highlights
--blue     legacy alias of --info — kept for back-compat
```

`--amber` / `--amber-dim` / `--warning` are declared globally with dark-mode
defaults. **Light themes (paper, sepia, solar-light) override them locally**
because the dark-mode amber is too bright on a white background.

### Shadows & overlays (per theme)

```
--shadow         large card / modal shadow
--shadow-card    subtle resting card shadow
--overlay-scrim  modal/drawer backdrop
--overlay-line   subtle separator (e.g. dashed timeline lines)
```

Dark themes share `--overlay-line: rgba(255,255,255,.10)` via the dark-common
selector group. Light themes override it with a dark tint
(`rgba(28,25,23,.10)` etc.) so separators stay visible on white.

### Spectrogram & scrollbar

```
--bg-spectro       spectrogram canvas background — always dark, even in
                   light themes (the spectro is a dark visual surface)
--text-spectro     freq/time labels overlaid on the spectro
--scrollbar-thumb  custom scrollbar thumb
--scrollbar-track  custom scrollbar track
```

### Data-viz palette

Defaults live at `:root` and suit dark themes. The light ones and a few others
bring their own abundance colours; Paper and Royal Glasshouse also bring the times
of the day. Phenology uses both; the categorical ones are there for charts to come
and, through `--viz-*`, for Royal Glasshouse.

```
--data-night   --data-dawn   --data-day    --data-dusk
--data-abundance-0 ... --data-abundance-3   (few → many: many stands out the most)
--data-cat-1   ...   --data-cat-8           (categorical palette)
```

A theme may also bring its own colours for the series drawn by the pages:
`--viz-0` (quiet) to `--viz-9`, each a `#rrggbb`. The pages ask for them with
`var(--viz-1, #5a9e3a)` in CSS and `BIRDASH.tone(1, '#5a9e3a', opacity)` in a
canvas; a theme without them keeps the colours it always had. Slots: 1 main series
and BirdNET, 2 second series, 3 BirdNET V3, 4 Perch and rain, 5 rare, 6 confirmed,
7 the two others together, 8 spare, 9 temperature and « more than usual ».

JS code reading these tokens does so via `var(--data-night)` in inline
`style` attributes — the browser re-resolves them on every paint, so a
theme switch instantly re-colors charts without any JS recompute.

## Cascade tricks worth knowing

### 1. `:root` and `[data-theme="..."]` have the same specificity

Both selectors have specificity (0,1,0). This is the single most important
thing to remember when editing this file:

> **When `:root` and a theme block declare the same property, source order
> wins, not specificity.**

That's why the file is structured as:

1. `:root { ... shared theme defaults ... }` ← defines fallbacks
2. `[data-theme="forest"], ...` ← theme blocks override defaults
3. `:root { ... font, radius, data-viz palette ... }` ← non-theme constants
4. Auto-light `@media` block ← must come AFTER both `:root` and theme blocks

What a theme changes of block 3 is written **right after it**, in « What a theme
changes of the block above » (`tests/themes.test.js` refuses it before). If you add
a new shared default to the first `:root` block, every theme can
override it. If you add it to the second `:root` block (or later), you've
locked it for everyone.

### 2. CSS variables resolve lazily (at use-site)

This is what makes `--accent-glow` work as a single global declaration:

```css
:root {
  --accent-glow: color-mix(in srgb, var(--accent) 12%, transparent);
}
```

When an element inside `[data-theme="paper"]` reads `--accent-glow`, the
browser resolves `var(--accent)` *on that element*, not on `:root`. So it
picks up paper's accent (`#0d9488`), not the default. One declaration
covers every present and future theme.

### 3. Selector grouping for shared subsets

Tokens that are identical across multiple themes live in a shared selector
group, not duplicated in each theme. The clearest example is the dark-common
group near the bottom of the theme section:

```css
[data-theme="forest"], [data-theme="night"], [data-theme="ocean"],
[data-theme="dusk"], [data-theme="auto"], [data-theme="hicontrast"],
[data-theme="solar-dark"], [data-theme="nord"] {
  --overlay-line: rgba(255,255,255,.10);
}
```

When you add a new dark theme, register it here so it inherits the dark
overlay line for free.

### 4. The `auto` theme

```css
:root, [data-theme="forest"], [data-theme="auto"] {
  /* forest tokens — auto inherits these as the dark default */
}

@media (prefers-color-scheme: light) {
  [data-theme="auto"] {
    /* paper tokens re-declared here — overrides the dark defaults */
  }
}
```

The `@media` block must come **after** the global `:root` data-viz palette,
otherwise the dark data colors leak into auto's light variant. Same cascade
gotcha as #1: equal specificity → source order wins.

## Adding a new theme

A new theme is roughly 30 lines:

1. **Declare the tokens** in `bird-styles.css`, after the existing themes:

   ```css
   [data-theme="my-theme"] {
     --bg-deep:      #...;
     --bg-page:      #...;
     --bg-card:      #...;
     --bg-card2:     #...;
     --bg-hover:     #...;
     --bg-input:     #...;
     --border:       #...;
     --border-light: #...;

     --accent:     #...;
     --accent-dim: #...;
     --on-accent:  #...;

     --danger:  #...;
     --success: #...;
     --info:    #...;
     --blue:    #...;

     --text-main:  #...;
     --text-muted: #...;
     --text-faint: #...;

     --bg-spectro:      #...;
     --text-spectro:    #...80; /* accent + 50% alpha */
     --scrollbar-thumb: #...;
     --scrollbar-track: #...;

     --shadow:        0 4px 24px rgba(0,0,0,.50);
     --shadow-card:   0 1px 3px rgba(0,0,0,.35), 0 1px 2px rgba(0,0,0,.20);
     --overlay-scrim: rgba(0,0,0,.70);
   }
   ```

   You do **not** need to declare `--accent-glow`, `--focus-ring`,
   `--surface-1/2/3`, `--amber`, `--amber-dim`, `--warning` — they're
   inherited from the global `:root` block and resolve via the cascade.

2. **If the theme is dark**, register it in the dark-common selector group
   so it inherits `--overlay-line: rgba(255,255,255,.10)`:

   ```css
   [data-theme="forest"], ..., [data-theme="my-theme"] {
     --overlay-line: rgba(255,255,255,.10);
   }
   ```

3. **If the theme is light**, declare its own light overlay-line and amber
   palette inside the theme block:

   ```css
   --overlay-line: rgba(28,25,23,.10); /* dark separator on light bg */
   --amber:        #d97706;
   --amber-dim:    #92400e;
   --warning:      #d97706;
   ```

4. **Optional: data-viz overrides.** If your theme is light or has a
   distinct palette, override the data-viz tokens in a second block placed
   **after** the second `:root` (« Polices & constantes »), or they are locked
   by it (see the first cascade trick):

   ```css
   [data-theme="my-theme"] {
     --data-night: #...;
     --data-dawn:  #...;
     --data-day:   #...;
     --data-dusk:  #...;
     /* abundance and categorical overrides if relevant */
   }
   ```

5. **Add the picker preview** by appending one rule:

   ```css
   .theme-dot[data-t="my-theme"] {
     --preview-accent: #...;
     --preview-card:   #...;
     --preview-bg:     #...;
   }
   ```

   The base `.theme-dot` rule consumes these via a 3-band linear-gradient.

6. **Register in the picker** by adding one line to the `THEMES` array in
   `public/js/bird-vue-core.js`:

   ```js
   { id:'my-theme', label:'My Theme' },   // dark:true for a dark one
   ```

   and a line about it, `th_d_my_theme`, in the four files of `public/i18n/`.

7. **Work out the colours that are read.** Text in the colour of the accent, of
   a danger or of a species status uses the `-ink` version (`--accent-ink`,
   `--danger-ink`…), dark or light enough for this theme's cards:

   ```bash
   node scripts/theme-inks.js
   ```

   Then `npm test`: `tests/charte.test.js` measures the contrast of every theme.

That's the entire process. No JS color logic, no Vue changes, no rebuild.

### Optional: deep UI treatment

Most themes stop after step 7 — they re-skin everything via the token system
alone. A few go further (`colonial`, `jungle`, `arctic-frost`, `waddenzee`, `noordzee`, `botanical-garden`) by adding
component-specific overrides for a stronger atmosphere. The pattern is
opt-in and entirely scoped to `[data-theme="..."]` so no other theme is
affected. Typical extras:

- **Custom typography** — `@import` Google Fonts at the top of
  `bird-styles.css` (must precede any `:root`), then override `--font-display`
  / `--font-body` *after* the `:root "Polices & constantes"` block so the
  cascade picks up the theme value. See `waddenzee` for Fraunces,
  `colonial` for IM Fell English.
- **Body backdrop** — a fixed SVG asset under `public/img/` painted via
  `body::before` (`z-index:-2`) plus a tinted veil via `body::after`
  (`z-index:-1`). Optionally an ultra-slow `@keyframes` drift, gated behind
  `@media (prefers-reduced-motion: no-preference)`.
- **Component-specific gradients** — `.card`, `.kpi-card`, `.app-header`,
  `.btn-primary`, `.spectro`, modal overlays. Use the theme's accent color
  with low alpha for hairlines and shadows; keep AA contrast on cards.
- **Custom scrollbars** (`scrollbar-color` + `::-webkit-scrollbar-thumb`),
  empty-state silhouettes (inline SVG `data:` URI), italic placeholders.

Important cascade note for fonts: `:root` and `[data-theme="..."]` share
specificity (0,1,0). The `:root "Polices & constantes"` block sits *after*
the theme blocks in `bird-styles.css`, so a theme's `--font-display`
override **must** come *after* that `:root` to win — otherwise it silently
falls back to Plus Jakarta Sans.

## Accessibility notes

- Every `--text-main` and `--text-muted` clears WCAG AA on its own
  `--bg-card`. The high-contrast theme clears AAA. If you change a muted
  text color, run a contrast check before committing.
- `--text-faint` is decorative only and is **not** required to clear AA.
  It's used for placeholder text, dimmed separators, decorative grid lines.
- The `prefers-reduced-motion` media query disables the theme cross-fade
  transition for users who request it. Don't add other animations to the
  shell containers without honoring this query.
- The `auto` theme is a real `prefers-color-scheme` listener — when an OS
  user toggles their system theme, Birdash flips live without a reload.

## Token-driven philosophy

Avoid hardcoded colors anywhere outside `bird-styles.css`. The token system
is the single source of truth. Concretely:

- **Don't** write `color: #fff` on a `var(--accent)` background — use
  `color: var(--on-accent)`. White breaks any future light-on-light theme.
- **Don't** write `box-shadow: 0 4px 12px rgba(0,0,0,.3)` — use
  `var(--shadow)` or `var(--shadow-card)`. Hardcoded black shadows look
  terrible on the paper / sepia / solar-light themes.
- **Don't** write `background: rgba(0,0,0,.5)` for a modal scrim — use
  `var(--overlay-scrim)`.
- **Don't** write hardcoded chart colors — use the `--data-*` palette.
- **Don't** give a page its own sizes, corners or buttons: they are at the end
  of `bird-styles.css` (`.btn`, `.chip`, `.seg`, `.tabs`, `.in`, `.card`,
  `--t1` to `--t7`), the same on every page.
- **Don't** invent new tokens locally in HTML `<style>` blocks. If you need
  a new semantic token, add it to `bird-styles.css` so every theme can set it.

The handful of remaining hardcoded `rgba(0,0,0,...)` values in the codebase
are intentional: they sit on top of bird photos or the spectrogram canvas,
which are always visually dark regardless of the UI theme. They don't track
the active theme — and that's correct.

## Royal Glasshouse (`botanical-garden`)

The former « Botanical Garden », redrawn in 1.129.0 after the Royal Greenhouses of
Laeken, in Brussels. The id has not changed, so that whoever had chosen it keeps it.
What the theme takes from the place, and from where it was read or seen:

| In the greenhouses | In the theme |
|---|---|
| Iron painted green, darker inside, paler and patinated outside | `--gh-green` for the header and the navigation, `--gh-patina` for frames and lines |
| 36 ribs meeting at the lantern of the Winter Garden (1874-1876) | `glasshouse-vault.svg`, behind the page |
| The heads of the ribs held three by three, around loops shaped like palmettes | the fans under the navigation, `glasshouse-frieze.svg`, and in the vault |
| Round-headed bays, small roses in the corners, an openwork crown on the lantern | `glasshouse-dome.svg`, in the header |
| Panes that turn pearly, blue or mauve in the light | `--bg-card`, and the blue and mauve of the charts |
| Columns of white marble, light gravel, gilded finials | `--bg-page`, `--gh-champagne`, `--gh-brass` |
| Tree ferns and palms, fuchsias, geraniums | `glasshouse-fern.svg` where a page has nothing yet, the green and the plum of the charts |

Sources: the [inventory of the architectural heritage of Brussels](https://monument.heritage.brussels/fr/Bruxelles_Laeken/Avenue_du_Parc_Royal/A002/36609)
for the facts, its photographs and those of Wikimedia Commons for the colours and
the shapes. The four drawings were made for this theme: no photograph or plan is
copied, and they are not a survey of the building. Titles are set in Old Standard TT,
a typeface modelled on scientific printing at the end of the 19th century; text and
figures stay in Inter.

Rules it keeps: ornaments only behind the page, in the header, under the navigation
and in empty places; no texture, no blur of its own, no motion; the corners, sizes
and gaps are those of the shared sheet.

## Noordzee (`noordzee`)

New in 1.132.0: the Belgian coast on a clear, windy morning. `waddenzee` is another
sea, the one behind the Dutch, German and Danish islands, and stays a theme of its own.

| On the coast | In the theme |
|---|---|
| The sea wall in the shade, the silty sea | `--nz-deep` for the header and the navigation, `--accent` and `--nz-sea` |
| Pearl sky, pale sand, cabins painted white | `--bg-page`, `--bg-card2` and `--bg-deep`, `--bg-card` |
| Oilskins, buoys | `--nz-oilskin` for what is chosen, `--danger` |
| Marram grass, cabins with a coloured door, the pier, sails | `noordzee-coast.svg`, in the header |
| The Lange Nelle, the lighthouse of Ostend, white with two blue waves since 1994 | the lighthouse of the same drawing, simplified |
| Striped beach cloth | `noordzee-awning.svg`, under the navigation and at the top of a window |
| Low tide between two groynes | `noordzee-beach.svg`, behind the page |
| A gull on its stake | `noordzee-gull.svg` where a page has nothing yet |
| Sea lavender and samphire of the salt marsh, grey shrimps | three of the colours of the charts |

The drawings were made for this theme: no photograph, no map and no work of art is
copied. Titles are set in Jost, after the geometric types of the thirties; text and
figures stay in Inter. Behind the text the beach lies under a mist (`--mist`): the
text, the secondary text and the links keep a contrast of 4.5 over the darkest part of
the drawing. It clears on the sides of a wide screen, where there is no text. No motion.

## Waddenzee (`waddenzee`)

Redrawn in 1.133.0. The Wadden Sea lies behind the islands of the Netherlands, Germany
and Denmark: sand and mud that the tide covers twice a day. Where Noordzee shows what
people built on a coast, this theme shows a shore with nobody on it.

| On the shore | In the theme |
|---|---|
| Dunes held by marram grass | `waddenzee-dunes.svg`, at the foot of the header; the navigation is the sand itself, `--wz-sand` |
| Common reed, its brown heads bent by the wind, gulls in front of a low sun | `waddenzee-reeds.svg`, in the header |
| The edge of the sand, in the wind | `waddenzee-sand.svg`, under the navigation and at the top of a window |
| Mudflats and creeks at low water, reeds in the foreground | `waddenzee-flats.svg`, behind the page |
| The oystercatcher, its red bill | `waddenzee-bird.svg` where a page has nothing yet; `--wz-bill` for what is chosen |
| Samphire, sea lavender, heather | three of the colours of the charts |

The drawings were made for this theme. Titles, and scientific names in italics, are set
in Fraunces; text and figures in Inter. The page lies under the same mist as in
Noordzee. The slow drift of the former backdrop is gone: it repainted the whole window
all the time, for a movement hardly seen.

## Colonial, Jungle and Arctic Frost

Redrawn in 1.134.0. The three share one set of rules, « NATURALISTS » in
`bird-styles.css`: a dark header with its drawing, an edge under the navigation, a
scene behind the page under the same mist as in Noordzee, a drawing where there is
nothing yet. A theme only brings its tokens, `--nt-*` among them (`--nt-band` the
header, `--nt-glow` and `--nt-mark` what is chosen, on it and elsewhere, `--nt-header`,
`--nt-frieze`, `--nt-scene`, `--nt-empty` the drawings, `--nt-veil` how thick the mist
is), its type and its colours for the charts.

| | `colonial` | `jungle` | `arctic-frost` |
|---|---|---|---|
| The idea | the field notebook of a naturalist, about 1930 | the rain forest at nightfall | pack ice under the northern lights |
| Header | leather; a feather, a compass, speckled eggs, a magnifier, a label | the canopy against the light; a toucan, a hummingbird, palms | polar night; aurora, mountains, icebergs, a snowy owl, terns |
| Under the navigation | the sewn edge of the cover | hanging leaves | icicles |
| Behind the page | a survey sheet with its contour lines | palms, split leaves, lianas, fireflies | floes, snow, puffins, a low sun |
| Nothing yet | a feather on its page | a toucan | two puffins |
| What is chosen | brass | the beak of the toucan | the green of the aurora |

`colonial` keeps its id and its name; it shows the work of a naturalist and nothing of
a colony: no map of a real place, no emblem, no people. The contour lines are computed
from random hills. All the drawings were made for these themes.

## The header, from side to side

Since 1.135.0 the drawing in the header of `noordzee`, `colonial`, `jungle` and
`arctic-frost` runs across the whole width: a coast, the lines of a survey sheet, a
canopy, a range of mountains under the aurora. One file each (`--nt-header`), 2560 by
100. It lies at 55 % in the middle and at 20 % behind the words and the buttons (a little
less in `arctic-frost`, whose snow is light); below
1331 px, where they take all the room, at 20 % everywhere. The lighthouse, the feather,
the toucan and the owl stand in the middle only, so that none of them ends up behind a
word. `waddenzee` has its dunes across the header since 1.133.0.
