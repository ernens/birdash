# Taking part in BirdStation

Thank you for coming this far. A bug well described is worth as much as code.

## Without writing code

- **A bug**: the red beetle at the top of the site fills in most of the report, with secrets masked. Or an [issue](https://github.com/ernens/birdash/issues), with the version, the Raspberry Pi, and what you expected.
- **An idea**: [Discussions](https://github.com/ernens/birdash/discussions/categories/ideas) first, so that nobody works for nothing.
- **A translation**: the texts are in `public/i18n/`. A sentence that sounds wrong in your language is a bug. Spanish and Italian still wait for somebody who speaks them and knows birds.
- **Security**: never in public, see [SECURITY.md](.github/SECURITY.md).

## With code

You need Node.js 18 or later. A Raspberry Pi is only needed for the engine and the sound.

```bash
git clone https://github.com/ernens/birdash.git
cd birdash
npm install
npm test
npm run lint
```

The best place to try a change is a real station: clone your branch there, or run a second server beside the first on another port (`BIRDASH_PORT=7480 node server/server.js`) and look at it through a second Caddy site. The pages expect to live under `/birds/`, with the API at `/birds/api/`.

**Never try an engine against the real database**: it writes where `[output] local_db` of `engine/config.toml` says, and `BIRDASH_DB` does not change that.

Then:

1. a branch from `main`, one subject per pull request;
2. the tests pass, and a new behaviour has its own;
3. an entry in [CHANGELOG.md](CHANGELOG.md): what changes for the person using the station;
4. for a page, a picture before and after.

## How things are done here

[ARCHITECTURE.md](ARCHITECTURE.md) says where everything is. The rest is habit:

- **No build step.** What is in the repository is what the browser gets. Vue 3 and Chart.js are files of the repository.
- **One look.** Sizes, corners, buttons and colours come from the end of `public/css/bird-styles.css`; a page does not make its own. `tests/charte.test.js` checks it. Themes: [docs/THEMES.md](docs/THEMES.md).
- **Every language at once.** A new text goes into each file of `public/i18n/`, under the same key. `tests/languages.test.js` checks it.
- **Say what is known, and how well.** A figure drawn from few listens says so. Days without recording are not days without birds. Models are not compared across a change of settings.
- **No waiting.** Heavy work goes to its own process; the server answers meanwhile.
- **Nothing private in a log, an answer or a picture.** Position, keys and addresses are masked.
- **Migrations can run twice.** They name no user and no home folder. `npm run lint:migrations` checks it.
- Two spaces, `camelCase` in JavaScript, `kebab-case` in CSS. Comments say why.

Messages of commits: `feat:`, `fix:`, `docs:` or `chore:`, then one line in English.

## Adding a page

1. `public/my-page.html`, from a page that looks like it.
2. Its place in the menu: `nav` in `public/js/bird-config.js`, and `nav_my_page` in every language.
3. Its data: a file in `server/routes/`, listed in `server/server.js`, with its test in `tests/`.
4. Its line in `scripts/_pages.mjs`: `npm run smoke` opens it and `npm run screenshots` takes its picture.
5. Its line in ARCHITECTURE.md: `tests/docs.test.js` asks for it.

## Adding a language to the site

1. Copy `en.json` to `pl.json`, say, in `public/i18n/`, `public/i18n/help/` and `server/i18n/`, and translate the three, `_meta` included. Keep what is between braces and the tags.
2. Add `pl` to `LANGS` in `public/js/bird-vue-core.js`, and to `LANGS_DRAFT` until somebody who speaks it has read it.
3. Run the tests: they name what is missing.

Names of species already exist in 36 languages.

## Pictures of the README

```bash
npm run screenshots -- http://yourpi.local                      # all of them, about 12 minutes
npm run screenshots -- http://yourpi.local --only today,stats   # some of them
```

They are taken on a real station without writing anything on it. The name of the station, its position, addresses and accounts are replaced, and a picture in which one is still seen is not saved. Add your own words with `--hide "My town,My disk"`, and look at every picture before publishing it.

## Licence

[MIT](LICENSE). What you send is under the same licence.
