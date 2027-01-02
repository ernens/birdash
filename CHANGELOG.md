# Changelog

All notable changes to BirdStation are documented here.

## [1.169.0] — 2027-01-02

### Added
- Species page: a click on a photo, the large one or a thumbnail, opens the photos as large as the window, whole, with their author. Arrows, keyboard, swipe and thumbnails go from one to the next; Escape or a click beside the photo closes.

### Fixed
- **Species page: the thumbnails are there from the first visit.** Since 1.166.0, which replaced the odd photos, a species not yet opened showed a single photo; the others were fetched at that moment but shown at the next visit only. The page now waits for them, their place is kept, and they appear without reloading.
- The photos and texts of the species are also fetched ahead, one species every half minute, so that most are ready before they are opened. Weekly renewal no longer waits for a visit either.
- A very long address no longer meets a slow pattern in the check of the names of the station (code analysis, without effect in practice).

## [1.168.2] — 2027-01-01

### Security
- **A station open without a password no longer answers to just any name.** A malicious site could make its own name lead to the address of the Pi; the browser of the owner then took its orders for those of the station (DNS rebinding), and a firewall does not stop that. Such a station now answers to its IP address, to names of a home network (`bird.local`, `bird.lan`, `bird`…) and to those you add. Stations with a sign-in were not concerned, and do not change.

### Added
- Settings, Station: "Other names of the station". **Only if you open an unprotected station under a name of your own, such as `birds.example.org`:** it will say that it does not know this name. Open it once by its IP address and add the name there.

### Fixed
- Settings, Station: the link about opening the station to the internet leads to its chapter again.

## [1.168.1] — 2027-01-01

Speed again, with the same figures. The times are those of a Raspberry Pi 5 with 490 000 detections.

### Changed
- **Weather, compared like with like: 0.2 s instead of 1.5 to 2 s** on opening. **Two species compared, the pairs of the station: at once** instead of 2 to 3 s. **Migrations, in the header and on the home page:** the forecast of the wind, asked on the internet, is no longer waited for (up to 2.7 s).
- Statistics: 0.1 s instead of 1 s on the first opening and after each answer. Biodiversity, Seasons, Quality and the species page start from the same reading.
- The figures of a day that is over are read once and kept in memory (about 20 MB). They are read in small steps in the minute after the start, and an answer makes its own day only to be read again.

## [1.168.0] — 2027-01-01

Comfort and speed. The times are those of a Raspberry Pi 5 with 490 000 detections.

### Added
- The name and the logo of the header lead to the home page.
- To check, when everything is done: the page says so with the same words in its three views, and proposes what else there is to listen to, with its number: a longer period, the songs under the threshold, the species to confirm for the first time. A page that is done while others remain is no longer said to be empty: it has a button to go on.

### Changed
- **After each answer on the whole history, 0.1 s instead of 3.4 s.** The songs to check are kept day by day: an answer makes its days to be read again, not all of them. The first reading of the whole history takes as long as before, but no longer holds up the other pages.
- **Species page: how far the species can be believed, 0.1 s instead of 2 s.** Drawing songs at random was slowed in the same way (up to 12 s, now 0.04 s).
- Listening report of a year: 1.2 s instead of 2.4 s, with the same content.
- "The models have changed": one line to open, with the same words, on Statistics, Biodiversity, Seasons and Analyses. So are the notes about the period on Statistics.
- Header: the BirdWeather and problem icons are no longer red, which should announce a problem. Every icon has the same colour under the pointer.
- Home page, "What's new": with one to three birds, they take the whole width.

### Fixed
- To check, on the smallest phones: a long reason no longer widens the page in German and Dutch.

## [1.167.0] — 2027-01-01

The phone. Nothing changes on a computer.

### Changed
- Header: one line (the name, the search, the bell) instead of three. With the bar of the bottom, it takes 13 % of the screen instead of 23 %.
- One menu instead of two. It shows every page at once, with nothing to unfold, then the theme, the language, BirdWeather, the problem report, the power, and signing in or out.
- Bar of the bottom: "To check", with the number of songs that wait, takes the place of "Trends", which is in the menu.
- To check: the song comes first, with its four answers under it and a large button to listen. The choices are behind "Filters", the boxes behind "Select".
- Filters open in a window that comes from the bottom, the same one on To check, Detections, Seldom heard and Recordings.
- Statistics: the period on one line, the six figures, then the notes about the period on one line to open.
- Favourites: the four figures on one line, the alert on one line; the search and the addition beside the title.
- Without "Refresh" on Statistics nor "The whole day in detail" on the home page: changing the period, and "Today" in the bar, do the same.

## [1.166.1] — 2027-01-01

### Fixed
- Menu: the pages Listening report and Recorders were shown as "report" and "recorders" in every language. Their names existed, the menu did not ask for them. The tab of the browser now names them too, as well as the life list, in the language chosen. A test refuses a page of the menu without a name.
- Header: the colour under the pointer has the same size on every icon (BirdWeather, problem report, power, migrations, bell), and the icons too.

## [1.166.0] — 2027-01-01

Nine corrections, found by looking at every page with the data of a station, on a computer and on a phone.

### Fixed
- Models: the result of a model on trial could not be read since 1.145.0. Its card had been cut to one line by the style of the trace of the sound, which used the same class name. The two names are now apart, and a test refuses such short names.
- Species page: the other photos of a species were those of its most voted observations on iNaturalist, often the oddest ones (a statue, a sign, a predator). They are now the photos chosen there for the page of the species. The old ones are replaced the next time each species is opened; the main photo and the choices made on the station stay.
- Timeline: "Dawn chorus" could appear beside a song of the night, for a bird heard again at dawn. A tag that speaks of an hour is shown only at that hour. The first bird after sunrise keeps its own moment in January, when nearly every bird is also a first of the year.
- Life list, on a phone: the menu of the order no longer runs out of its card.
- Dates in words: "1er janvier" in French, months written the French way (juin, juil, août), one way of writing them on every page.
- System: figures written as in the language chosen; the detections of today and yesterday count from the threshold shown, as on the other pages, and say so.
- Live processing: the buttons Confirm, Another bird and Reject are aligned.
- Statistics, Weather, Seldom heard, System, Today, Life list, Calendar and Settings (Services): the page no longer moves while it is being read. On Statistics, the figures now come before the notes about them.
- Settings and setup assistant: the eleven questions asked before something that cannot be taken back appear in the window of the station, no longer in that of the browser. Cancel is chosen first; Escape means no.

## [1.165.0] — 2027-01-01

### Added
- **Recorders**, a new page of the menu Station: the card of an AudioMoth, of a Song Meter, or of any recorder whose WAV files have the date in their name, analysed by the station.
  - Each place has its own detections, clips, answers and report. Nothing is added to the birds of the station.
  - The files come from your computer, or from a reader plugged into the Pi, which is read without writing on it.
  - Before anything starts, the page shows the recorder, the dates, the hours of sound, the time the analysis will take, and what deserves a look: days without sound, an empty battery, a recorder that noted itself elsewhere, files already analysed.
  - The analysis runs behind the station, whose own microphone always goes first. It can be paused, and goes on after a power cut. So does the sending of the files.
  - A recording in which somebody speaks is never analysed nor kept. Nothing is sent outside.
- **Listening report: a choice of place**, as soon as a recorder gave something. Its species can be confirmed by ear there, like those of the station.

### Changed
- The page Report is now called **Listening report**, in the menu as on paper.
- Listening report: on a period of ten days or less, each day has its date under the bars. On less than a week, a species heard on one day only is no longer left out for that.

### Fixed
- **Listening report: detections that came from another device are told**, with their dates. They were counted like those of the station without a word.

## [1.164.0] — 2026-12-31

### Added
- **Report**, a new page of the menu Indicators: what the station can say of a year, a season, a month or two dates, to somebody who was not there. It is printed, or saved as a PDF, by the browser.
  - The species come in three ranks and are never added up: confirmed by ear, reported and to be confirmed, not kept. A species is not kept when three of its songs were listened to and rejected, when it is only heard out of its season, or for a day or two only.
  - When the station listened, and when it did not; the accuracy of the detectors where it was measured; the method and its changes; what the report cannot tell.
  - *To listen to first*: the clearest sounds of the species nobody confirmed, those that two detectors agree on first. One song recognised moves a species up.
  - A place, an author and a remark can be added. They stay in the browser. The position follows the setting of Settings, Station.

### Changed
- Share: the rows that are listened to and answered are now shared with the page Report. Nothing changes in their use.

## [1.163.0] — 2026-12-31

### Added
- **Detections: « Export » replaces « CSV »**, with three choices that follow the filters of the page:
  - *Table and method*: the detections with your answers and how they were given, the hours listened to, the settings of the station and their changes, and a notice that explains each column and the limits.
  - *Sounds for Raven and Audacity*: up to 200 clips, the latest, the surest or drawn at random, with each song already marked.
  - *Only the table (CSV)*: the file as before.
- Rejected detections and songs set aside stay out unless you ask for them, and the notice says so.
- **Settings, Station: the position in the exported files**, to the kilometre or exact, chosen once for all the exports and for the page Share.

### Changed
- The page Share no longer asks for the precision of the place each time: it follows the setting, to the kilometre as long as nothing is chosen there. A choice made before on the page itself is not carried over.
- The page Share names **Observation.org** in every language. Observations.be and Waarnemingen.be are part of it.

### Fixed
- **The page of a species was empty** as soon as songs of that species, drawn at random, had been judged by ear (since 1.151.0). A test now checks that every page is handed every name it uses.
- Settings, Backup: once a restore or a check is started there, its progress shows at once instead of at the next look.

## [1.162.0] — 2026-12-31

### Added
- **Quality: « How the station listens ».** Version, files of the models, microphone, volume, cut-offs, filters: what holds now, and each change with its date, beside the settings the engine already noted. It tells whether two periods can be compared.
- **Every detection has a name**, readable and always the same: station, date and time, model, species. It is the new last column, `Id`, of the CSV file of the page Detections. Those of the past have one too.
- **Purge, Trash: what was deleted for good** is remembered: how many detections, of which species and days, when, by whom or because their time was over.

### Fixed
- The automatic tests, run on a station, could open its own databases. They no longer can.

## [1.161.0] — 2026-12-31

### Added
- **Every answer is kept.** Confirming, rejecting or doubting a song used to replace the answer before, without a trace. A history now keeps when, by which account, what stood before, how many songs were answered at once and whether the sound had been played. The enlarged spectrogram shows it. The answers given so far are in it, marked as older.

### Fixed
- **« Undo » gives back the answer that stood before**, on every page. On most of them it erased everything, including the mark of a random draw.
- Phenology, time of day: the typical year showed the colour of the presence, close to the one of « Night ». It now shows when in the day the species is usually heard, and so do the hints of the weeks.
- An answer about a detection that does not exist is refused.

### Changed
- Share: an answer that replaces a batch can be undone too.

## [1.160.0] — 2026-12-31

### Added
- **An update that fails puts the previous version back by itself**, with its modules, and says so. It used to stop with the new files in place.
- **Both databases are copied on the station before each update.** The copy is offered with the others in Settings, Backup. Without enough room, or while a backup runs, the update waits and says why.
- **A rescue page when the database no longer opens.** The site used to stop for good, with nothing to read. It now tells what happened (damaged, gone, disk full), offers to go back to a copy, and sends an alert. The recording goes on, and the sounds are analysed afterwards.
- When only the file of your listens is damaged, going back to a copy leaves the detections alone (`node scripts/restore.js run NAME --only-answers`).

### Changed
- An update started from the site is protected this way from the next one on: the one that brings 1.160.0 is still run by the former script.

### Fixed
- When the database was gone, the engine created an empty one in its place and went on. It now waits for the real one.
- After a full disk, the recording that was analysed again could lose a detection, taken for a repetition of itself.
- Going back to the previous version did not put its Python modules back.

## [1.159.0] — 2026-12-31

### Added
- **Settings, Backup: go back to a copy.** The station lists the copies, brings back the one you choose, checks it and shows it beside what it holds now. Once you agree, the site stops for about a minute while the recording goes on. What was there before is kept, and one button returns to it. If the site does not start with the copy, the former state comes back by itself. The settings of the copy can be put back too.
- The same from a terminal when the site no longer opens: `node scripts/restore.js list`, then `run NAME`. It is written in the `README.txt` beside the copies.
- **Once a month, the station reads back the copy it has just sent**: opened, checked and counted. An alert leaves if it cannot.
- An alert, and no older copy deleted, when a backup holds far fewer detections than the one before.
- A backup cut by a power failure is told, and a scheduled one starts again.

### Fixed
- **The links to the sounds are no longer erased when the sounds are away for a while.** Five minutes after a start, the engine erased the name of every clip it did not find. With a USB disk not mounted, or a database restored before its sounds, all of them went, for good. They are now set aside and come back with the files, and an alert tells when many are missing.
- The instructions for restoring by hand forgot the service `birdengine-stability`, which kept the database blocked.

## [1.158.0] — 2026-12-31

### Added
- **To review, sheet: 24, 50, 100 or 200 songs at a time**, beside the order. The choice is kept on the device and in the address. The songs near the screen are read first, and only the last ones used stay in memory, so that 200 take little more of it than 24.

### Changed
- The answers for a whole sheet (« Shown: n ») only go to the songs whose picture has been on the screen. The number grows as you scroll, and the bar says how many are left to see.

### Fixed
- Since 1.142.0 the sheet showed four texts of the page Share (« Mark as sent », « Marked as sent: n »…) for its own marks. Each page has its own words again.

## [1.157.0] — 2026-12-30

### Added
- The photo of the species, whole, before each song of « To review » (it was a small round crop) and of « Share » (there was none).

### Fixed
- **To review: the frame stayed on the former song** when a button of another one was used (listen, spectrogram, check box, another bird). The keys C, D, R, A and Space then answered for the framed song, not for the one just heard. The frame now goes to the row you use, by mouse, finger, arrows or Tab, before the button does its work. It goes back to a song whose answer is undone, and to the first song of a new page.

## [1.156.1] — 2026-12-30

### Security
- `mqtt`, which sends the detections to a home automation server (off unless you turned it on), goes from 5.15.1 to 5.18.1. Several of its faults let a hostile or faulty server stop the program.

### Changed
- `playwright`, used only by developers, goes from 1.59.1 to 1.66.1. It needs Node.js 20 or later; the stations do not use it.

## [1.156.0] — 2026-12-30

### Added
- **The photo of the species** before its name in the enlarged spectrogram, whole, without making the head of the window taller.

## [1.155.1] — 2026-12-30

### Security
- `minimatch`, used only to check the code, goes from 11.0.20 to 11.0.31 (a pattern made on purpose could keep the processor busy). The stations do not use it.
- Four tests wrote a temporary file under a name that could be guessed; each now has a folder of its own.

## [1.155.0] — 2026-12-30

### Changed
- The pictures of the calendar, the life list and the seldom heard species in the README are up to date with the words and the icons of the last versions.

## [1.154.0] — 2026-12-30

### Changed
- One drawing, one meaning. The star is kept for favourites: a new species in the calendar and in the hour by hour table has the sparkle already used in Detections, a rare one in the timeline and in that table the gem. A triangle plays the song where it stands; waves open the spectrogram, on every page (a dozen had a triangle or two arrows for it).
- The same words for the same thing: "Listen", "Stop", "Cancel", "Close", "See" and a few others were each written up to nine times; they now have one text in the six languages.
- German, Dutch and French address the reader formally everywhere: fourteen texts did not.
- "None" instead of "Off" in the filters of the live spectrogram.

### Fixed
- Supervision showed "HTTP 500", or "No data", when the station could not answer. It now says that the data cannot be read; the technical detail is shown on hover.
- A test of the curiosities page failed on a computer set to universal time, as GitHub's are.
- A link to a species the station never detected opened an empty page without a word. The page now says so.

## [1.153.0] — 2026-12-30

### Changed
- **The same keys in every window**: Escape closes the one on top, Tab stays inside it, and the keyboard then goes back to the button it came from. Share and Videos did not close with Escape; the question of To check, a moment of the Timeline and a service of Monitoring let Tab run behind them.
- **The page behind a window keeps quiet**: its shortcuts no longer answer. In To check, C, D and R could answer a song hidden by a window.
- **The bell works with the keyboard**: its alerts are links and buttons, Escape closes it. The confidence to type in Detections too.
- **Bigger buttons on phones and tablets**: 36 px at least in the header, 24 to 32 before; the small « i » answers a finger beside it.

### Fixed
- On phones, the panel of the bell was cut on the left. It takes the width of the screen, and its alerts are shown in full.

### Good to know
- While an action runs, or when a report is being written, Escape does nothing, as before.

## [1.152.0] — 2026-12-30

### Added
- **« Reset » on every page with filters**, the same button everywhere: every filter goes back to the usual choice. It is there only when one has been changed. To check, Recordings, Life list, Favourites and Today had none; elsewhere it had five different names.
- The dates of a period show under the mouse: « 30 d » is 01/12 → 30/12.

### Changed
- **One control for the period on ten pages**: 1 d, 7 d, 30 d, 90 d, 6 months, 1 year, All, each page with the buttons it needs. Biodiversity, Compare, Group analysis, Quality and Models had their own, with « 12 months » for one year.
- **The choices of a page stay in its address**: they are found again with Back or a reload, and can be sent. New: everything in Statistics, the species chosen in Recordings, the order in Today, the group and search in Favourites, and the tables of Biodiversity, Quality and Models.
- The address always says `p=` for a period. Older links with `range=` still work.

## [1.151.0] — 2026-12-30

### Changed
- **Every search of a species works the same**: accents and capitals do not count, and the scientific name works too. « mesange » found nothing in the header, Detections, Today and Recordings.
- **Percentages are written one way**, in the format of the language: no decimal in a list, one where the figure is the subject or under the mouse. Detections and the live spectrogram wrote « 71.3% » in every language. In Dutch, the sign follows the figure without a space.
- **One colour for one confidence**: green from 80 %, amber from 60 %, as shown. Seldom heard and Recordings turned green at 90 % only, the wall mosaic at 85 %.
- **Links to a species carry its scientific name**, and the page follows it first: a link keeps working when the names of the station change language.
- **CSV files**: accents read correctly by Excel for all of them, and the same column names (Species, Scientific_Name…). The average confidence of the statistics is now a number, without « % ». The life list is named `birdash-life-list-…`.

### Fixed
- A sound that cannot be played says so on every page. Species, Favourites, Recordings and To check stayed silent.

## [1.150.0] — 2026-12-30

### Added
- **A page that cannot read its data says so**, everywhere in the same words, with « Try again »; it also tries by itself every half minute. Eleven pages showed zeros, « no data » or an endless wait instead: Life list, Seldom heard, Detections, Recordings, Favourites, Calendar, Timeline, Phenology, Weather, Compare and the page of a species.
- **Songs and detections explained** by an « i » beside the totals of Today, Calendar, Timeline and Detections: one song heard by two detectors is two detections, so these pages do not show the same number.

### Changed
- **« Rare » now has one meaning**: missing from the recent eBird reports of the region and hardly present here, as on the home page, Today and Timeline. The page Rarities is called **Seldom heard**; the calendar and the weekly digest say « seldom heard » or « heard only once ». What they count has not changed.
- **Wall screens count songs**, like the home page and Today. They counted detections, so a bird heard by two detectors counted twice.
- A species to confirm is no longer called « To check », which is the name of the page where songs are answered.

### Fixed
- Life list: « last 30 days » covered 31.
- Seldom heard: « New in 2026 » counted only the seldom heard species under the same words as the Life list. It now says « Of which new in 2026 ».
- Migrations: the days a species was heard follow the confidence threshold of the station. They were always read at 70 %.
- « API unavailable » was shown in English in every language.

## [1.149.0] — 2026-12-30

### Added
- **Page Curiosities** (menu Species): the surprising things a station hears, found in its own detections. Mimics: the nights when a Marsh Warbler sang near the microphone and the species named at the same minutes; by day, a mimic and the bird it imitates named together much more often than by chance. Travellers of the night, with their months and the most varied nights. Day birds that sing in the dark. A case the station never heard is not shown.
- **Songs set aside.** A day bird that Perch alone names at night is listened to again by the other detectors of the station. If none hears it, the song is no longer counted nor shown, except on the page Curiosities, where « It was the bird » brings it back and a switch turns the rule off. For now: the Raven. Today and To check say when songs were set aside.
- To check: **« Possible imitation »**, for what is heard at night within five minutes of a mimic.

### Changed
- « Day bird at night » knows fifteen more species: Raven, jay, nuthatch, treecreepers, sparrows, greenfinch, tits, woodpeckers.

### Good to know
- Nothing is deleted. A song whose sound is gone cannot be listened to again and stays counted.
- The past is gone through forty clips at a time, every ten minutes, at the lowest priority, when nothing else runs: the totals of the Raven go down over a few hours.
- Why the Raven: on the station this was measured on, seven of its detections out of ten came at night, nearly all from Perch, and the two other detectors heard no raven in 137 of 140 of these clips. A few real calls were among them.

## [1.148.0] — 2026-12-30

### Added
- **Today: the weather of each hour above the day**, sun, clouds, rain or snow; temperature, rain and wind under the mouse. The hours to come are forecasts, and paler.
- **Today: « Species table »**, a window with every species of the day and its songs hour by hour, under the weather and the light of day. Sorted by number, by order of arrival or by name; the arrows change the day. A click on a number opens the songs of that hour, ready to be heard.

### Good to know
- The table counts songs, as the page does: a bird heard by two detectors at once is one song. An empty box says that nothing was heard; hatched, that the station was not listening.
- The colours have the same steps every day, so two days can be compared.
- Nothing more is asked of the station: the table reads the day the page already has.

### Fixed
- The « cloud » icon was open at the bottom.

## [1.147.0] — 2026-12-30

### Added
- **Recording of reference: hear only a part.** Drag on its picture or its trace, as on the clip: the part plays in a loop, and « One then the other » plays the two parts chosen.
- The edges of a loop can be dragged, on the clip and on the reference; a loop can also be drawn on the trace. Its length is written beside the player.

### Changed
- Enlarged spectrogram: the zoom in force is coloured (« To loop », « Species band », « 0–16 kHz », « Whole clip »), like the display choices. Asked again, it goes back to the usual view.
- The loop covers the trace too, with both its edges.
- The slow speeds apply to the recording of reference as well: the two are compared at the same speed.
- Numbers, date, temperature and wind follow the language and the units chosen in the settings.
- The keyboard goes to the window when it opens, stays in it, and comes back where it was.

### Fixed
- « Clean audio », quick: it cut below 850 Hz for every bird, in the voice of owls, pigeons or cranes. The cut now stays well under the voice of the species.
- After « One then the other », the loop chosen on the clip was still drawn but no longer played.

## [1.146.0] — 2026-12-30

### Added
- **« Black on white »** in the enlarged spectrogram: the sounds in black on a white background, as on Xeno-canto, with the trace and the scale. The choice is remembered on this device and also applies to the recordings of reference, to the window « Another bird » and to the blind listening. The small pictures of the lists keep their colours.

### Changed
- **The enlarged spectrogram fits on one screen**, from about 780 px of height: the Latin name beside the name, the call beside the weather, « Compare with a reference » in the row of the player. When there is still not enough room, the picture gives up some height before a scrollbar appears.
- The scrollbar stays inside the window, under its title: the rounded corners are whole again, and the title and the close button always in sight. On a phone the whole window scrolls, as before.
- The progress bar of the player is gone: the line that moves over the picture says the same. A click in the picture or the trace moves the playback, and so do the arrow keys. The recordings of reference keep theirs: they are longer than the part shown.
- Listening filters in columns: volume and cleaning, then high-pass and low-pass side by side.
- Reference: its species on the row of its title, on wide screens.

## [1.145.0] — 2026-12-29

### Added
- **The trace of the sound under the spectrograms**: how strong the sound is over time, in the enlarged view, under the recording of reference and in the window « Another bird ». Each call stands out, so the rhythm and the number of calls can be compared at a glance. It follows the zoom, the playback and the filters; a click moves the playback. « Sound trace », among the display choices of the enlarged view, hides it everywhere on this device.

### Good to know
- The trace only keeps the frequencies of the bird, written beside it in the enlarged view: of the whole sound, a hum or the wind would fill it. A frequency filter chosen by hand replaces that limit.
- Its height is relative to the loudest sound of the recording: it does not compare the loudness of two recordings. A distant bird hardly shows; the spectrogram remains better for it.
- Drawn by the browser from the sound already loaded: older clips have it too, and nothing more is stored.

## [1.144.1] — 2026-12-29

### Fixed
- **Share: the import file is accepted for its activity, life stage, method and counting method.** The first real import on Observations.be refused these four columns: the example of the site gives its words in French, the import only knows them in English. They are now written in English in every language (method: « sound trapped »), instead of French on French pages and nothing on the others. The notes stay in the language of the page.

## [1.144.0] — 2026-12-29

### Added
- **« Another bird »**, beside Confirm and Reject, wherever a song is judged one by one: To check, Share, Today, the home page, Live and the lists of species to check (key A in To check). The window plays the clip and asks which bird you hear. The models of the station listen to it again and say what else they hear there; a reference recording of each is one click away; any other bird is found by its name. « I don't know which » is an answer too.
- **The bird you name counts where a person's ear counts**: on its own page (« Recognised by ear »), in the life list and on the page Share, with a note that says what the detector had suggested. Not in the trends nor in the activity by hour, which stay those of the detectors.
- On the page of a species, what you heard when the model suggested it.

### Changed
- Share: with « Exact », the import file always gives the position to four decimals (about 10 m), and the choice is remembered on this device. « To the kilometre » is unchanged, and stays the choice of a new device.
- To check, as a list: below 1000 px the answers go under the song. Spanish menu on small tablets: no longer wider than the page.

### Good to know
- The models only suggest. On 361 songs confirmed by ear, the right species was among the first five of the other models 95 times out of 100, but they also named a wrong one on more than half of those songs. Nothing is ticked beforehand.
- The first answer of the model stays recorded as wrong, so the measures of reliability do not move. Everything can be undone.
- The clip of a corrected song is kept by the automatic cleaning and by the Purge page, like a confirmed one.
- Listening again takes a few seconds, on request only. A station too slow or short of memory leaves the search by name.

## [1.143.0] — 2026-12-29

### Added
- **Clips of 15 seconds**, a choice in Settings, Services: a bird that calls again is easier to recognise and to check. They begin 3 seconds before what the model listened to, up to 6 near the end of a recording, and are then a little shorter. The page says how much room a month takes either way. New stations start with 15 seconds; on the others nothing changes until you choose it.

### Changed
- **Clips keep the whole sound**, whatever their length: 48 kHz instead of 24, for the same size per second. Nothing was left above 12 kHz. Asked to listen to a clip again, BirdNET gave a score 14 points away from the first one on average; it is now 3 (70 detections of one day, those with a score of 30 % or more).
- Each clip says where the model listened, instead of having it guessed from the length.
- The sound of the day is judged on what the detector heard, not on another bird further on in the clip.
- On the validation sheet, a long clip is played from just before the song.

### Good to know
- Clips already kept do not change.
- With the voice filter off, a longer clip may hold more voices.
- The engine has to be restarted.

## [1.142.0] — 2026-12-29

### Added
- **Page « Share »** (menu History), month by month. First, one clear clip of each species that nobody confirmed yet, the least frequent first: listen, compare with a reference, answer. Then the observations that are ready for Observations.be, Waarnemingen.be or Observation.org: one per species and per day.
- **What would be questioned is set aside**: a day bird at night, a night bird by day, a species out of season, and what was confirmed with others in one click. Answers older than two months are not ticked.
- **A folder to download**: the import file and one clip per observation. The position is rounded to the kilometre unless you ask for the exact one. Nothing leaves the station by itself.
- **« Mark as sent »**, so that nothing is handed over twice. If the answer changes later, the page says so.
- The page also says what already goes to BirdWeather by itself.

### Removed
- **eBird export**, on the Detections page and in the API (`/api/export/ebird`). Its lists are for birds observed in person, not for what a recorder picks up on its own.

### Good to know
- The import file follows the example given by Observations.be. The words it accepts depend on the language of the site: in French, the method is « détecté par enregistrement audio ». In the other languages these columns stay empty, and the notes say how the bird was heard. The import itself has not been tried: start with one observation.

## [1.141.0] — 2026-12-28

### Added
- **Listening journal**, on the Quality page: hour by hour, when the station really listened, when rain or wind covered the songs, and when it was not listening. Then month by month, since the station counts its recordings.
- **Background noise and hum of the mains**, measured on every recording by the engine and kept by the hour. A new microphone, a cable or an isolator can now be judged before and after.
- Today and Statistics say how many hours were listened to, and how many were covered or missed: not hearing a species then does not prove it was absent.

### Good to know
- No figure is corrected: the detections stay as they are, the hours that hid some are shown beside them.
- The engine has to be restarted for the two levels to be measured.

## [1.140.0] — 2026-12-28

### Added
- **Compare a clip with a recording that is surely the species.** In the enlarged spectrogram, « Compare with a reference » puts a song or a call of Xeno-canto under the clip, at the same scale and with the same colours. Play one then the other, or ask for another one. It begins where the species is best heard.
- **Species that sound alike stand next to the proposed one**: hearing only the proposed species makes one hear it in the clip.
- **Page of a species: « Songs and calls »**, with what not to confuse it with, and the station's own best clip.
- The random listens and the blind listening can use a reference, only on request. The answer is then marked, and the Quality page shows both kinds apart: that will tell whether a reference changes the answers.
- Settings, Station: reference recordings can be turned off.

### Good to know
- The recordings are looked up through GBIF, without a key, with a position rounded to the degree. A sound is downloaded only when somebody listens to it, kept on the station, and never changed. Its author, number and licence are always shown.

### Changed
- `scripts/smoke.mjs` understands protected mode: it does not sign in, and checks that every page leads to the sign-in and that nothing is given out.

## [1.139.1] — 2026-12-28

### Security
- A badly formed cookie stopped the server, which came back five seconds later. Any device of the network could send one. Only the session cookie is read now, and an unreadable one counts as no session (CodeQL alert 165). More generally, a request that cannot be read is refused, and the server goes on.

### Fixed
- The check of all the pages and the tool for the screenshots accept the station's own https certificate.

## [1.139.0] — 2026-12-28

### Security
- **The whole database could be downloaded by anyone on the local network**, on a station that comes from BirdNET-Pi: the folder of the recordings has a link to the old program, and the site served all of it. Only the recordings are served now.
- **Protected mode: the recordings are closed as well.** The web server gave them out without asking who was listening.
- Changing the password signs every other device out. Over https, the session never travels in clear.

### Added
- **Settings, Station: https.** The page says whether the connection is encrypted, gives the certificate of the station with how to install it, and can send every http address to https. This last choice is only offered from a page already open over https, so that nobody locks themselves out.

### Fixed
- Protected mode: the station could no longer renew its https certificate, an update believed that it had failed, and notifications lost their photo. All three asked the station a question that it refused to answer.
- The menu fits on the smallest phones (320 px).
- Italian: « dall'8 marzo », « l'80% », « dall'11 ».
- The window of the release notes puts the keyboard on its close button.

### Changed
- Birdash is tested with Node 20 (Debian's) and Node 24.

## [1.138.1] — 2026-12-28

### Security
- An error of the Quality page is written to the log with a fixed name, no longer with a word taken from the address (CodeQL alerts 161 and 162). That word could only be one of three known ones: nothing could be done with it.

## [1.138.0] — 2026-12-28

### Added
- **Which species can be believed?** A table on the Quality page, the most detected species first: reliable, uncertain, often wrong, or not measured yet, from songs drawn at random and judged by ear. The same on the page of each species, with what can be seen without listening, which proves nothing on its own.
- **A draw species by species**: ten songs each, two species at a time, taken from different hours. The score and the detector are hidden. « I don't know » is an answer: it is shown apart, and is not counted as a mistake nor asked again.
- **A start date for the listens**, for a new microphone or once a background noise is gone: only recordings from that day on are drawn and counted. The blind listening of the Models page follows it. Older answers are kept.
- A mark beside the name of a species whose detections are uncertain or often wrong here: home, Today, recordings and favourites. Nothing on the others, and nothing is ever hidden or deleted because of it.

### Changed
- **Rejections made in a batch are no longer taken for listens.** When at least five songs were rejected in the same second, nothing says that anyone listened to them. The Quality, Models, Biodiversity, Seasons, Today, groups and comparison pages no longer doubt a species because of them; they are shown as « set aside in a batch ».
- In a random draw, songs are answered one at a time: no more selection of a whole page.
- The list « Species to review » of the Quality page gives way to the new table.

## [1.137.1] — 2026-12-28

### Fixed
- The check of the code on GitHub stopped at 1.137.0: one file used a shared function without saying where it comes from. Nothing changes on the station.

## [1.137.0] — 2026-12-28

### Added
- **Spanish and Italian.** The whole site, the help of the settings, the notifications, the weekly summary and the families of birds. Nobody who speaks them has read them yet: the language menu says so, and has a link to report a mistake.

### Changed
- A page loads its language, and English for what would be missing, instead of the four of them.
- On a first visit, a browser in a language that the site does not speak gets English, no longer French.
- To add a language: three files and one line. The texts that were in the code (help of the settings, conservation status, notifications, locked terminal) are now in these files.

### Fixed
- Dutch: the months of the phenology page no longer have a capital inside a sentence.
- Screen readers: the menus, the search and the names under the photos were in English or in the language of the station, whatever the language of the page.

### Removed
- 186 texts that no page used any more.

## [1.136.0] — 2026-12-28

### Added
- **Counting the stations, for those who agree.** Nobody knows how many BirdStations there are: the project has no server. After a week of detections, the home page asks once whether the station may be counted. If yes, it downloads one small file a month from GitHub, which counts the downloads. Nothing is sent: no identifier, no name, no place, no detections. Without a yes, the station is never counted. The choice, and the number of stations counted, are in Settings, Station tab.

## [1.135.0] — 2026-12-28

- **The drawings in the header of Noordzee, Colonial, Jungle and Arctic Frost now run across the whole page**, and are softer: dunes, sea and groynes, the gold lines of an old survey sheet, a canopy, a range of mountains under the aurora. They fade behind the name of the station, the search and the buttons. The header has them on a tablet and a phone too, fainter.

## [1.134.0] — 2026-12-27

- **Colonial, Jungle and Arctic Frost redrawn, each with its own world.** Colonial is the notebook of a naturalist about 1930: a sewn leather cover with a feather, a compass and speckled eggs, and an old survey sheet behind the page. Jungle is the rain forest at nightfall, with its toucan, palms, hanging leaves and fireflies. Arctic Frost is pack ice under the northern lights: a snowy owl, terns, puffins, and icicles under the menu.
- Each has its own eight colours for the charts, told apart by everyone, and text that stays readable over the drawings.

## [1.133.0] — 2026-12-27

- **The Waddenzee theme goes back to the wild.** Dunes and marram grass at the foot of the header, reeds bent by the wind with gulls in front of a low sun, sand for the menu, mudflats and creeks at low water behind the page, an oystercatcher at the edge of the reeds where there is nothing yet. Cards are plain, titles easier to read, and it has its own eight colours for the charts. Its backdrop no longer drifts: that repainted the whole window all the time.

## [1.132.0] — 2026-12-27

- **A new theme, Noordzee: the Belgian coast on a windy morning.** Sea-wall blue, pearl sky, pale sand, cards white as cabins, oilskin yellow for what is chosen. Four drawings made for it: the coast with its lighthouse in the header, a striped awning under the menu, the beach at low tide behind the page, a gull on its stake where there is nothing yet. Its eight colours for the charts are told apart by everyone. Waddenzee stays as it was.
- Themes: in the window where they are chosen, the picture of Royal Glasshouse and Noordzee shows their dark header; an empty place shows their drawing without the icon under it.

## [1.131.1] — 2026-12-27

- **Live spectrogram: the names of the birds no longer cover each other.** Each stands just above the usual frequencies of its species, marked on its line, or in the nearest free row, and keeps that row while the picture moves. A species heard again before its name has gone by adds a line and a count (×2, with the best score) instead of a second name. The list of the last detections is not covered either.

## [1.131.0] — 2026-12-27

- **Models, trial of BirdNET V3: who is right?** 20 songs drawn at random, half that only V3 heard, half that only the station heard, are listened to without the side nor the score, and the list by species is put away meanwhile. At the end the page gives the share right on each side with its margin: how many real songs V3 adds, how many it misses, how many mistakes each makes. These answers are kept apart, in `birdash.db`: they validate no detection.
- **The comparison counts one bird in one recording as one song.** Each model dates a song from its own best window, sometimes 30 s apart: the same bird was counted as missed by both. A little fewer songs « V3 only » and « station only », a little more heard by both.
- In the trial, a song the station had written under the display threshold said « the sound is no longer kept »: its clip can now be heard.

## [1.130.1] — 2026-12-27

- **BirdNET V3 loads with every version of the TFLite library.** Stations installed or updated with `ai-edge-litert` 2.2 or later got « MirrorPad paddings must be no greater… » instead of the trial: the length of the sound was given to the model after it had been prepared, and these versions refuse that order. The scores are the same.
- A second model that the library refuses no longer keeps the engine from starting: the station goes on with the first one, as it did when the file was missing.
- When the trial cannot run, the Models page no longer promises first results in a few minutes.

## [1.130.0] — 2026-12-27

**No more stray scrollbars**

- **Species page, thumbnails**: they share the exact width of the photo, videos included, whatever the screen: one row on a computer, full rows on a narrower one. Species with few photos show them whole. The description is no longer cut either, and the names of the months no longer run over the first hour of the table by month.
- **Phenology, weeks**: the whole year fits the card at every width. On a phone the year and its dates stand above their weeks, touching picks the nearest week heard. Two arrows in the detail go to the week heard before or after.
- **Compare, Groups, Quality, Models, Weather, months by hour of a species**: fitted to the width of a phone, where they had to be pushed sideways.
- **To check, sheet**: the species stand on two rows, and « +N » shows the others.
- **Tabs**: a line of 1 px too many brought a bar on seven pages. What still slides under the finger on a phone shows no bar.
- `npm run smoke` now measures every page on a computer and on a phone, and names what sticks out.

## [1.129.1] — 2026-12-27

- **Phenology, Abundance**: in the dark themes the weeks with the most birds were the least visible; they are now the brightest. Nine other themes get the colours meant for them, never applied until now, corrected so that « never heard », few and many are told apart. The same for Royal Glasshouse, where « never heard » and few looked alike.
- **Titles of Colonial, Jungle and Lab** in the type of the theme on every page, and no longer on some cards only. Text and figures do not change.

## [1.129.0] — 2026-12-27

### Changed

- **The theme « Botanical Garden » becomes « Royal Glasshouse »**, after the Royal Greenhouses of Laeken: painted iron for the header and the navigation, opal panes on old ivory, a few threads of champagne and brass, titles in a serif of the end of the 19th century. The vault, the dome, the fans and the fern are drawn for it. Whoever had chosen the theme keeps it. Where its shapes and colours come from is told in `docs/THEMES.md`.
- **Choosing a theme opens a window**: a picture of each theme in its real colours, a line about it, the light ones and the dark ones apart. The page changes at once behind the window, and one button brings back the theme you had.

### Fixed

- The charts take the colours of the new theme as soon as it is chosen; the axes and the legends of every theme did not follow before the page was opened again.
- Colours written in the pages (series of the charts, models, rare species, alerts of the bell) can now be given by a theme (`--viz-0` to `--viz-9`). The other themes keep exactly the ones they had.

## [1.128.3] — 2026-12-27

- **Species page**: the three charts side by side end at the same height. The rule that removes the space under cards in a row knew rows of two, not of three.
- The names of the weather conditions hold on one line.

## [1.128.2] — 2026-12-27

- **Monitoring names the birds in the language of the site**: the last detection, the detections of the night and the comparison of two periods showed the names as written by the engine, in the language of the detections whatever the one chosen. The same for the list of species of the region, in Settings, Detection.
- **Backup**: the text under the spectrogram pictures said that the Purge page still shows them. No page does.
- `scripts/screenshots.mjs` reads the list of authors without checking first that it exists (CodeQL alert 159), and keeps an author's name written on two lines.

## [1.128.1] — 2026-12-26

**The documents, rewritten and with new pictures**

- **README**, in English, French, German and Dutch: what the station does today, page by page, with 36 new pictures taken in English and the eight main ones in each language. Hardware, installation, opening to the outside, privacy and licences are told more plainly. The four versions now say the same thing; the French, German and Dutch ones still described functions removed long ago.
- **Prometheus address corrected**: figures are at `/birds/api/metrics`. The documents gave `/birds/metrics`, which answers with the home page.
- **ARCHITECTURE.md** checked against the code and shortened: every page, route and library is in it. CONTRIBUTING, themes, engine, quality figures and the GitHub forms corrected.
- **Pictures without anything private**: `npm run screenshots` replaces the name of the station, its position, addresses and accounts, refuses a picture in which one is left, and writes nothing on the station. Photos of birds with all rights reserved give way to free ones, and every author is named in `screenshots/CREDITS.md`. Taking pictures by itself after each commit is gone.
- A real position used as an example in a document, a comment and tests is replaced.
- A test keeps the documents true: links, pictures, pages, routes, number of themes, same sections in the four languages, no real place or address.

## [1.128.0] — 2026-12-26

### Changed — the three models told apart on every page

- BirdNET V2.4, BirdNET V3 and Perch are named and counted apart everywhere: Today, Detections, Recordings, To check, Species, Compare, Groups, Quality, Models, Purge and the live processing. « BirdNET » becomes « BirdNET V2.4 » only on a station that also has V3.
- Statistics, Phenology, Biodiversity, Seasons and Groups treat a new model as a change: the day it came is written, each set of models has its own colour and its own kind of line, and two periods recorded with other models are not compared.
- A song heard by two different models counts as confirmed by both, whichever they are, and still counts once.
- Models: the comparison, the days and the mutual checks are those of the two models at work, since they work together. Quality measures and draws clips only for the models the station uses now.
- The box around the call, the detailed view and the sheet ask V3 for its own songs, over its own 3 seconds.

### Fixed

- A station with one model could never finish its random draw: it waited for clips of the model it does not have.
- Quality no longer reports as silent a model that was replaced.

## [1.127.0] — 2026-12-26

### Added — BirdNET V3, a third model to choose from

- BirdNET+ V3.0 (November 2026) can be used alone, with Perch or with BirdNET V2.4. The other choices stay, and no station changes model by itself. With two models the first checks the second: V3 checks Perch, V2.4 checks V3.
- It is installed on request from Settings → Detection (99 MB), once its terms are accepted: Apache 2.0 and the acceptable use policy of BirdNET. Every file is checked against its SHA-256 before it takes its place.
- One name per bird. V3 follows a newer list of species (the Eurasian Wren is *Nannus troglodytes*, the Western Jackdaw *Coloeus monedula*): 271 names are brought back to the one the station already stores, so that no history is cut in two (`config/birdnet-v3-names.json`).
- V3 comes with its own calendar of species by region (BirdNET Geomodel V4.1), its own confidence and its own echo level. Only birds are kept: the model also knows insects, dogs and engines.
- « On trial »: V3 can listen to every recording after the models in service, without adding anything to the detections. The Models page then shows, over exactly these recordings, what both heard, what only V3 heard and what it would have missed, with the sounds and two buttons to say right or wrong. It waits for the station: a recording it has no time for is left aside and not counted.

### Changed

- Settings → Detection: BirdNET is now called V2.4 where the two versions could be confused, and each detection profile has values for the three choices with V3.

## [1.126.0] — 2026-12-25

### Added — Migrations

- A page that says which birds pass around the station now, which ones come soon and which ones are here for the season, with the year of each species against the weeks the station heard it. It works anywhere in the world.
- The calendar is made once a year by the station itself, from ten years of public reports within 100 km (GBIF, which holds those of eBird and Observation.org; a wider circle where few people watch birds) and from the geographic model of BirdNET. GBIF receives the position of the station rounded to about 10 km, nothing else.
- Early, mid or late in a month, and for a passage how much its middle moved from year to year. Never a date to the day.
- When a passage or an arrival begins, a sign in the header and a line on the home page say so, for species the station has heard before. Both go away once seen, and can be switched off on the page.
- For the common crane in western Europe, the days of the week ahead when the wind helps. The only species where ten years of reports showed that the wind counts; it does not change the period.
- The first sure hearing of the season: earlier, as usual or later, next to the year before.

### Changed

- To check, « Out of season »: the rule follows the calendar of the region, for every species that migrates there, instead of twelve species and months written by hand for western Europe. As long as there is no calendar, nothing changes.

## [1.125.0] — 2026-12-25

### Added — the sheet, to check a species at a glance

- To check has a third view. The species that wait are listed with their number; the songs of one are shown side by side, twenty-four at a time, on the same scale of time, frequency and colour, so that the one that does not belong stands out. When a species is done the next one opens.
- Three framings: the whole clip, a fixed length around the call with its box drawn, or only what the boxes hold.
- Settings kept for each species on the device: band, length, contrast, background, columns, listening volume and high-pass filter. The large view opens with them.
- One song is open beside the sheet (under its row on a phone), with the sound a key away: arrows to go from one to the other, space to listen, C, D and R to judge, X to mark, U to undo.
- Judge together: mark the ones that do not belong, answer them, then answer the others. Nothing is ticked beforehand, a lot never holds more than what is on the screen, and a song whose picture could not be drawn is left aside.
- « Every song never judged »: the same sheet for any species, flagged or not.
- At night (1 to 5 o'clock, an hour at most, lowest priority), the model says where the call is in the clips that wait to be checked: the box is then right about nine times out of ten instead of six. Not on a station too slow for it, and never while another task runs.

### Fixed

- To check: undoing a rejection took it out of the count of « Manage in Purge » only while its row was still on the page.

## [1.124.0] — 2026-12-24

### Changed — the Today page

- The day hour by hour, at the top: the songs of each hour, the night shaded, and in grey the average of the thirty days before. A click on an hour keeps its birds and its songs only. The bars of the home page lead there (`today.html?h=8`).
- The birds are cards with the whole photo, the number of songs, the hours of the bird and a button to listen at once. New, back and rare birds come first; the other orders are kept. The five tiles are now buttons above the cards.
- « 2 songs to check that day », with a button that opens the first one; the band then counts down to the last.
- The day in one sentence, like the home page, for any day: more or fewer birds than usual (`GET /api/today/usual`, read apart so that the page does not wait for it).
- The player is the same. On a phone it opens under the row of the bird that was touched.

### Fixed

- A test wrote its file under a name that could be guessed (CodeQL 154).

## [1.123.0] — 2026-12-24

### Changed — checking songs, one after the other

- An answer brings the next question by itself: on Today, To check, the home page and Live, the next song opens (and plays, if the last one was listened to); in the lists of the other pages the next one comes into view. « Undo » stays ten seconds, with the number left for the day.
- One count everywhere. The menu, the bell, To check and Today count the same thing: songs, as heard, at the display threshold or above. BirdNET and Perch hearing the same bird make one question instead of two, and the answer goes to both. The songs under the threshold are one tick away on To check.
- No more question about a bird at an unusual hour when both detectors name it with at least 70 %. One detector alone is still asked about, however sure it is.
- « Stop asking at night » (or by day), for one species, on To check; undone at the top of the same page. Its detections are still counted.
- The number on the bell is what waits to be checked, and stays until it is done. News and alerts light a dot, which goes out once the bell is opened.
- The site opens on the home page, which leads to the whole day with a button. Stations whose Caddyfile names today.html are migrated (`024-caddy-home-first`).
- Compare: the pairs heard together here and the species alike by ear are two lists with a search. The first now gives every pair above chance that makes at least 2 % of the rarer species; the second goes from nine written pairs to about fifty, each one described as close by ear by a guide or a published recording (`public/js/bird-lookalikes.js`).

### Fixed

- After an answer given anywhere but on To check, the menu kept the old number until the page was reloaded.
- `POST /api/query` refuses whatever SQLite says is not a read. The database could not be changed, but the temporary list of rejected detections could.

## [1.122.0] — 2026-12-24

### Changed — the shared look, last group: windows and wall screens

- The large view of a spectrogram, the setup wizard, the power window, the windows of the header (update, release notes, bug report, administrator right), the page to sign in and the two wall screens take the shared buttons, choices, fields, messages, titles and sizes. What a setting does and what is sent to the station do not change.
- Large view: listening comes first under the picture, then the zoom, then the filters; a choice left out says so in the language of the site instead of « Off ».
- Wall screens: the mosaic grows with the screen like the list, says the weather in the same words, and its day of dots keeps its proportions on a wide screen. On a phone it scrolls.
- The Escape key closes the windows of the header, steps back in the power window, and asks before leaving the wizard. Never during an update, a restart or a check.

### Fixed

- Mosaic: every tile was « new » for thirty seconds when the page opened; after midnight the last detection of the evening showed a bare time, and « last hour » fell to zero until one o'clock.
- List: on a phone, the species that were not shown left a long empty space under the others.
- Wizard: what has been done is said with the names of the steps, no longer with internal names.

## [1.121.0] — 2026-12-24

### Changed — the shared look, sixth group: Settings

- The ten tabs of Settings take the shared buttons, choices, fields, messages, titles and sizes. The page starts with its title, and the tabs show the same underlined names as elsewhere. Nothing changes in what a setting does or in how it is saved.
- Every field has a visible outline and the height of a button; a choice written out in full is a card, marked while chosen.
- On a phone the chosen tab is always in sight: with ten of them, the last seven opened a page that did not say where you were.

### Fixed

- External display: the choice of what is shown and the list of what the installation changes were squeezed into narrow columns.
- The window of an « i » closes with the Escape key, like the others.

## [1.120.0] — 2026-12-24

### Changed — the shared look, fifth group of pages

- Purge, Live processing, Live spectrogram, Monitoring and Live log take the shared buttons, choices, fields, messages, titles and sizes. Each page starts with its title.
- Live log: one chip per kind of line, with how many came since the page is open, in place of four figures and seven filters. The colour of a kind is in its dot, so that the lines can be read in the light themes.
- Live spectrogram: gain, filters and window are choices of the same size as elsewhere, large enough for a finger.
- Monitoring: tabs with their name on a phone too, and a chosen service opens a window with the shared buttons.

### Fixed

- Monitoring, comparison of two periods: the titles « Species gained » and « Species lost » showed their internal name (since 1.102.0).
- Live spectrogram: hours, frequencies and messages lay on black in the colour of the theme, unreadable in the light ones. On a phone the settings are folded, and the picture has its place back.

## [1.119.0] — 2026-12-24

### Changed — the shared look, fourth group of pages

- Compare two species, Group analysis, Quality, Models and To review take the shared buttons, choices, fields, messages, titles and sizes. Each page starts with its title.
- To review: the three answers are the same button, their colour is in the sign; a second press on a rule removes it.
- Models: the three figures filter the list below, and a second press shows every species again.
- Group analysis: the card of a group carries the arrow of what leads elsewhere.

### Fixed

- The server stopped, and came back 5 seconds later, when the last window on Live processing was closed at the very moment the health of the analysis was being read (since 1.111.0). Recording and analysis were not concerned.

### Security

- The language of a species text is taken from the four of the site, never from the address of the request (CodeQL #150).

## [1.118.0] — 2026-12-24

### Changed — the shared look, third group of pages

- Statistics, Biodiversity, Seasons, Phenology and Weather take the shared buttons, choices, fields, messages, titles and sizes. The links between sister pages (Statistics, Biodiversity, Seasons…) are tabs.
- What leads to a species is a real link, reached with the keyboard, in the rankings of Statistics and the lists of Weather.
- Weather: the colours of the temperature table leave its figures readable in every theme; the conditions to search for are chips.

### Fixed — species page

- In German and Dutch the summary was in French when the page had been read in English before. In Dutch the raven showed a list of homonyms.
- The weight mixed that of the adult with the weight at birth (a magpie of « 9.9–221 g »): one species in three with a weight. An egg weighed apart is left out too, and a range across the kilogram has one unit (« 0.69–1.6 kg », it read « 689–1.6 kg »).
- A site that never answered (Wikipedia, Wikidata, iNaturalist) kept the species without its fresh text until the next restart: given up after 10 seconds. Without the text in the language asked for, or when Wikidata refuses for a while (too many requests), it is asked again after an hour, not a week.
- Phenology: the bars of the hours of a week hung from the top; the weekly band takes the whole width when the species has no arrival nor departure date.

## [1.117.0] — 2026-12-24

### Changed — the shared look, second group of pages

- Rarities, Recordings, Species, Calendar and Timeline take the shared buttons, fields, tags, titles and sizes. Each starts with its title, then its figures, its filters and its content.
- Species: the scientific name stands with the title; order and family lead to the detections of that group and look like it, while size, wingspan, weight and conservation status only inform. The conservation status, white on nothing until now, has its colour back.
- Calendar: the month comes before its figures; the arrows are those of Today. The birds of the day are real links, reached with the keyboard.
- Timeline: the kinds of moments are chips with their count; the reading over a bird is translucent like the others and can be read in light themes.
- The list of species to filter by has real checkboxes.

### Security

- The request log removes line breaks in the form CodeQL recognises; the look tests no longer use expressions it finds costly.

## [1.116.0] — 2026-12-24

### Added — one look for the whole site

- A shared set of buttons, fields, choices, titles, tags and messages (« Charte », end of `bird-styles.css`), first applied to Home, Today, Detections, Favourites and Life list. The other pages follow.
- Cards tell what they do without a click: nothing on a card that informs, an arrow on one that leads elsewhere, a funnel on one that filters. The filter stays marked while it is on, and a second press undoes it. Favourites can be filtered that way.
- Every theme keeps its colours, and gains a readable version of each for texts and a visible outline for fields: 15 themes out of 20 had texts too pale to read. `scripts/theme-inks.js` works them out, a test keeps them right.
- Detections, Favourites and Life list start with their title.

### Added — translucent hints

- Whatever opens under the pointer, on the charts and everywhere else, now has the look of the theme and lets the page show through, with what is behind blurred. Settings, Station: from 0 to 80 %, 50 % at first, for each browser. The boxes drawn by the browser itself are gone. The same hints appear with the keyboard; Escape closes them.

### Fixed

- On a tablet the header pushed every page wider than the screen.
- Lists and dates of three light themes were drawn in dark colours.
- Several names of colours used by the pages were never defined.
- A chart gives its reading wherever the pointer is; on some, one had to aim at a point.
- On a phone, the pages of Detections and the search of Weather went wider than the screen in German.

## [1.115.0] — 2026-12-24

### Changed — home page, rebuilt

- One sentence for the day, compared with the same hour of the usual days, with the weather, the sun and the moon beside it.
- Headline: the news that matters most, with a large photo, its sound and spectrogram, to confirm or reject on the spot, then on to the next one.
- « Just now »: the latest bird and the four before it, updated by itself.
- « What's new this week »: first times, returns after 14 recorded days or more, rare or out of season species, records. Each can be listened to and confirmed.
- « Sound of the day »: one of the clearest recordings, measured above its own noise, with a different species each day. It used to be the highest confidence, always one of the same few species.
- The day hour by hour, the birds of the day in photos, and the regulars still awaited with the time they usually start.
- The bell shows the same news.

### Fixed — home page

- Every morning announced fewer birds: the day under way was compared with whole days.
- « Weather of the day » was that of the day before.
- The main news was computed but never shown.
- « 98 days in a row » counted the days since the station came back, and « seasonal peak » compared eight days with one calendar week.

### Changed — server

- New `GET /api/home` and `GET /api/home/news`. `GET /api/whats-new` and its worker, ten heavy queries every five minutes, are gone.
- What a request asks for is cleaned before it is written to the journal.

## [1.114.0] — 2026-12-24

### Added — tasks in progress

- A small animated icon in the header of every page while the station is busy with a long task: backup, update, trash, restoring, permanent deletion, deleting old sounds or pictures, downloading photos or models, database check, external display installation, recomputing daily totals. Nothing shows the rest of the time.
- The ring fills up with the progress. Passing over it, touching it or reaching it with the keyboard shows the task, its step, how much is done and for how long; it turns without a level when the progress is not known. Each line leads to the page of the task.
- When a task ends, a message says whether it succeeded, on whatever page one is, with a link. Work the station does by itself (photos, totals) ends without a message.
- New `GET /api/tasks`, asked every 2 seconds during a task, every 20 seconds otherwise, never from a hidden tab.

## [1.113.0] — 2026-12-24

### Fixed — where the call is

- The dashed box on the spectrograms was placed on the loudest moment of the clip, wind and traffic most of the time, even in the seconds the model had not analysed. It is now computed from what stands out from the usual noise, in the band of the species, with the real times and frequencies of the call. No box when nothing stands out.
- When a clip stays open in the detailed view, the model itself is asked where it heard the species, and the box moves there. It takes a few seconds, once per clip, only on stations that are fast enough.
- « Model window » was wrong for a detection at the start or the end of a recording.
- « Unstable when recentred » rested on the same wrong place, and Perch judged the detections of BirdNET. The check now uses the model that made the detection and compares it with itself. The former verdicts are no longer shown; the other reasons to review are unchanged.

### Fixed — other stations

- The tables behind the box and the recentring check existed only where they had been made by hand. Every station gets them at its next start.
- A database taken over from BirdNET-Pi without a `Model` column is completed: several pages failed, and the engine could not write its detections.

### Changed — stations with one model

- Texts, legends and filters that compare BirdNET and Perch no longer show on a station that has only one of them (Statistics, Quality, Purge, Phenology, Compare, Recordings, Models, Biodiversity, Analyses). New `GET /api/detectors`.

### Fixed — wall screens

- Live board: the buttons of the detailed view were plain grey ones, without showing what is on.
- Live board and mosaic reload within a minute of an update, but never while a clip is open.

### Removed

- `engine/bbox.py` and `scripts/refinement/`: the engine no longer computes a box for each detection.

## [1.112.0] — 2026-12-23

### Changed — spectrograms

- One colour scale for every spectrogram drawn from a clip: decibels above the usual background noise of the clip. Each clip used to be stretched between its own faintest and loudest points, so the same colour meant another level in the next one, and the background came out orange. A faint call now looks faint.
- The large view shows that scale, beside the picture or under it on a phone, and the time, frequency and level of the point under the mouse. It is not a real sound level: the microphone is not calibrated.
- A filtered or cleaned sound is shown against the noise of the original: what was removed is really darker.

### Changed — storage

- The engine no longer saves a spectrogram picture next to each sound. No page showed them any more, and they took several times the room of the sounds. New setting `SPECTRO_IMAGES` (off) in Settings > Services to keep making them.
- Settings > Services can delete the existing pictures, on request only. A picture whose sound is gone is kept, sounds are never touched, and it can be stopped and resumed. New `POST /api/storage/images` and `/api/storage/images/stop`.

### Security

- The journal line of the Purge page no longer holds any text from the request.

## [1.111.0] — 2026-12-23

### Fixed — live processing

- « Health: OK » was shown with the engine stopped: the delay was the age of the latest recording that waits, not of the oldest. The alerts of the bell rested on the same figure and could not come either. They now say when the analysis or the recording has stopped.
- « Consensus » and « Divergence » compared the last species of each model, most of the time from two different recordings.
- Species of the exclusion list were shown as heard.
- The steps lit up at the wrong moment, « Storage » included when nothing had been found; the analysis went on moving 30 s after its end.
- A microphone that does not answer looked like silence.
- A live stream could be compressed on the way and held back, now and then: no event stream is compressed any more (live processing, level, journal, purge).
- Every analysis without a bird started all the requests of the page again.

### Changed — live processing

- Each recording is followed from the microphone to the result, with its real durations. The last hour is there when the page opens.
- What was kept or set aside, and why, in plain words, for every species of every recording; filters.
- Latest bird: listen, see, confirm, reject and undo in place.
- The work of the day: recordings with and without a bird, reasons, pace of the analysis.
- Animations and progress bars redone: a bar is a duration that really runs, a dot is a recording that goes to the next step. The level of the sound slides smoothly. They stop when the tab is hidden, and for those who ask for less motion. One style of progress bar, used by the Purge page too.
- The « i » bubbles stay inside the screen near its right edge, on every page.
- The three dots shown while a photo loads went on moving, unseen, behind every photo of every page. They stop once it is there.
- One reading of the journal and of the microphone, whatever the number of open pages.
- New `GET /api/live/engine` and `GET /api/live/last`; `state` in `GET /api/analysis-status`, where `backlog` no longer counts the recording being written.

## [1.110.0] — 2026-12-23

### Fixed — purge

- Moving detections to the trash blocked the whole site: about a second for each day concerned. The totals are now recomputed in the background, and the page says so.
- The confirmed detections could go with the others without a word, and so could those drawn at random, on which the reliability shown on the Quality page rests. Both are protected; they can still be taken, on request.
- A rejected detection put back from the trash counted again on every page.
- A detection without a sound could not be trashed. A detection that could not be moved was not reported.
- The row named by its number only could have been replaced by another one meanwhile: the server now checks that it is the one shown.
- Several thousand empty folders stayed in the trash.
- Each line loaded a picture of up to 1.5 MB. The small spectrogram is now drawn from the sound, only when the line is on screen.

### Changed — purge

- Quick choices with their numbers: rejected by ear, under the threshold, without sound. The review page leads straight to the rejected ones.
- Act on every result of a filter, after a summary (species, days, size, protected ones), with progress and a stop; then undo in one click.
- Species found by any part of the name, in the language of the page; detector and confidence in %; what the listen said is shown on each line.
- The trash is sorted by batch: listen, put back or delete for good a line, a batch or everything, with the date each one leaves by itself. The word to type is in the language of the page.
- Usable on a phone.

### Removed

- `DELETE /api/detections` and `DELETE /api/detections/species`, which deleted sounds without going through the trash; no page used them any more.
- `POST /api/purge/trash` takes `items` or `filter` in place of `rowids`.

## [1.109.0] — 2026-12-23

### Fixed — today

- On a phone, touching a species seemed to do nothing: the player opened under the whole list. It now opens right under the bird.
- « To review » asked for three detections all under 75 % on a page that starts at 70 %: almost always 0, while the review page had some. Both now use the same rules.
- « Solid signal » rested on an average confidence that mixes two scales: birds never confirmed and rejected many times were called solid. The page says what the listens say instead: confirmed, never confirmed, never listened to.
- A song heard by BirdNET and by Perch was counted twice.
- A page left open past midnight went on showing the day before as today. A day without recording looked like a day without birds; 30 February and days to come were accepted.
- Scientific names were larger than the names of the birds; the « rare » badge was a plain green dot; the search only read the names stored by the station; texts of the player were in French in every language; Space started the sound even with a button selected.

### Changed — today

- Confirm, reject and undo in place, with the reason when a detection is flagged. Keyboard: C and R, besides Space and the arrows.
- Each song or call with the detector or detectors that heard it; the player opens on the best one, not on the latest.
- Species back after 30 recorded days join the new ones. Filter of the species never confirmed.
- Previous and next day always at hand, choice of a date; the address keeps the day, the filter and the species.
- The player stays in view while the list scrolls; listening settings folded away.
- New `GET /api/today` and `GET /api/today/moments`; the page no longer sends SQL.

## [1.108.0] — 2026-12-23

### Changed — titles

- Titles were small grey capitals (10 to 12 px), smaller than the text they announce, with a style of its own on each page. One scale now serves every page: part of a page, card, part of a card, small tile. They are larger, in the colour of the text, without capitals.
- Parts of a card (« All year », « Part of the year ») are set apart by a coloured bar, a line and space above; in Analyses they also say how many species follow.
- Labels, legends, table heads and hints are 12 px at least, in a readable grey instead of the faint one.
- A test refuses small grey titles from now on.

## [1.107.0] — 2026-12-23

### Fixed — seasons

- The winter under way could not be reached, one winter in the list was skipped, and 29 February was forgotten.
- « Arrivals » were the first detection of the calendar year (96 of them in one winter, residents included); « departures » were species simply not heard yet in a season that had just begun.
- Totals were compared across different detectors and unfinished seasons (+1,644,300 % for one species).
- Chart axes were unreadable on dark backgrounds; the browser tab said « Bird Flow ».

### Fixed — arrival dates

- An older engine could keep the same weekly list of possible species for months: migrants already singing were dropped, and all « arrived » the day the list was renewed. Where these days are known they can be written in `engine_settings` (`Kind` = `list`, see `docs/QUALITY_METRICS.md`): the arrivals just after and the departures just before are then shown as « at the latest » and « at the earliest » in Seasons and Phenology, and no longer count in the usual dates, here, in Analyses and in Compare.

### Changed — seasons

- Opens on the season under way, named by its years (Winter 2026–2027); previous, next and a list of all seasons; the address can be shared. Older addresses still work.
- One sentence first: species, species per recorded day, days recorded, next to the same dates a year earlier, or the reason why they cannot be compared.
- Arrivals and departures from settled presence, winter visitors included, each on a line with the other years; earlier or later than usual only with two sure years.
- Species expected: usual arrival near or past, not settled yet.
- The same season year by year, in species per recorded day; seasons that do not compare are hatched and say why.
- Species of the season as a share of the recorded days; first times with a clip to listen to, confirm, reject or undo in place; richest days leading to the day.
- `GET /api/seasons/report?s=winter-2026`, one answer for the whole page.

## [1.106.0] — 2026-12-23

### Fixed — biodiversity

- « All » drew its curve from January 1900: over a century of zeros, the data in the last pixels.
- The species × month table and the families ignored the period without saying so; the table compared months with 65 and 124 recorded days and one species' June washed out every other colour.
- Three totals of species on one page (indicator, donut, table); a species written two ways was counted twice.
- Shannon, Simpson and evenness were computed on numbers of detections, which follow the detectors: they announced a diversity divided by three in a month when more species were heard each day.

### Changed — biodiversity

- Everything is counted in hours and days a species is heard. One figure instead of four indices: the number of species heard equally often that gives the same diversity. The indices are in the methodology.
- Classes of species: regular, frequent, occasional, one or two days, with their names. Twelve months by default; periods 30 d, 90 d, 12 months, all.
- Month by month, diversity or species per day, with the detectors and outages behind; a BirdNET-only line to compare years, dashed where the shared pause silenced it.
- Calendar of every species: share of the recorded days, a scale per line, sorted by frequency, best month or name; readable on phones.
- How sure the list is: confirmed, never confirmed despite listens, never listened to, with clips to judge in place.
- From one month to the next: species gained and lost, not told when the detectors differ.
- Orders, families and species in one tree, orders with common names in the four languages. More families named in French, German and Dutch, on every page.
- New `GET /api/biodiversity`; the page no longer sends SQL. ECharts (1 MB), used by this page alone, is gone.

## [1.105.0] — 2026-12-23

### Fixed — engine

- Perch could never report the species it names differently from BirdNET: the geographic filter only knows the BirdNET name, so the Jackdaw (Coloeus monedula for Perch, Corvus monedula for BirdNET) was always dropped, as were the Goshawk, the Cattle Egret and the Little Ringed Plover. Perch now uses the BirdNET name of the same bird. **Counts of these species before and after are not comparable.**

### Fixed — models

- The end date was ignored: any past range gave the figures up to today.
- Colours and order changed with the period (BirdNET green at 30 days, blue at 90).
- « All » compared BirdNET with a one-week trial of Perch, not with the Perch in service.
- Confidence bars were always empty; the common list stopped at 30 species without saying so; names were cut to two letters on phones.
- The tab also computed twelve months of statistics nobody saw.

### Changed — models

- A page of its own, `models.html` (`stats.html?tab=models` leads there).
- The two models are compared only over days counted alike: until 19 December 2026 the pause was shared, so the first one to hear a species silenced the other for five minutes, and a species list kept some birds from Perch. The engine now dates its settings (new table `engine_settings`) and the comparison starts at the last change that favours one of them.
- Species by species, the days each model heard it, both or one alone, instead of a ratio of rows. Species of one model alone say if they were heard only once, heard lower by the other, or never confirmed by ear, with a clip to listen to, confirm or reject in place.
- Each one checks the other: the engine also counts, for each BirdNET detection, whether Perch heard the species at the same moment (`quality_agreement`, columns `bn_heard`, `bn_faint`, `bn_alone`). No decision depends on it.
- Each detector's threshold, analysis time, share right by ear and start of service. Average confidences are gone: the two do not score on the same scale.
- Day by day with fixed colours, all Perch variants together, outages empty, changes of model or setting marked and named.
- `GET /api/models/compare` replaces `GET /api/model-comparison`.

## [1.104.0] — 2026-12-23

### Fixed — quality

- The daily chart was never drawn: it was built before its canvas existed.
- « Low agreement between models, 5 % » compared stored rows, although each detector stays silent five minutes per species on its own side: a missing row was read as a disagreement. The engine's own log said 53 % of the Perch passages submitted to BirdNET were confirmed.
- Listens done more than 90 days ago were invisible (« 0 reviewed » with 2 100 checks in the database, 445 of them on random detections).
- A counter that started a few days earlier was shown as if it covered 90 days; « probable seasonal rise » and « compatible with the throttle » had no basis; 8 days were divided by 7.

### Changed — quality

- Reliability first: how many of the detections shown are right, from detections drawn at random and listened to, by detector and confidence, with 95 % intervals, the number of listens and their date. Each slice weighs what the station keeps today.
- What a threshold changes: at 50 to 90 %, the share right and the good detections lost.
- Random draw of 64 detections, some in every confidence slice of both detectors and the rest where the station keeps most, never one already listened to; the confidence and the detector are hidden while listening.
- Species to review: the ones listens speak against, and the ones never listened to, with their best clip to listen to, confirm or reject in place.
- Agreement counted by the engine on every Perch passage, per species, including above the threshold where Perch is kept alone. New table `quality_agreement`; the decisions of the engine are unchanged.
- From the recording to the detection kept: each counter with the day it starts and its present pace.
- Days or weeks with what was kept, the share of the time analysed, outages and detector changes; periods 30 d, 90 d, 12 months, all. Plain words in the four languages.
- `GET /api/quality` answers in a new shape; `GET /api/quality/random-sample?balanced=1`.

## [1.103.0] — 2026-12-23

### Fixed — phones

- The filters of Analyses and Biodiversity could not be opened under 860 px since 1.91.0: the rule written for Detections, which has a button for them, hid them on every page with the same layout.

### Fixed — analyses

- Curves over more than 90 days skipped the months without detection, so everything slid to the left (a July 2025 peak drawn in March 2024).
- The hourly chart of a group carried the name of its first species; the day × hour map was empty for a past period of more than 120 days; « Resolution » changed no chart; choosing an order or a family did nothing visible; texts said « 01/01/1900 » and « 9 %% ».
- Legends were black on dark, a single species had no photo, « select all » drew 161 curves with 328 requests, the CSV stopped at 10 000 rows without saying so.

### Changed — analyses

- The page is about groups of species: guilds, families, orders, your favourites or your own choice. It opens on one card per group: species heard, days heard out of the days recorded, the change on the same days a year before, species confirmed by hand, presence in a typical year.
- Who is there, and when: one line per species over the weeks of the year (typical or a given year), all-year species first, seasonal ones by arrival.
- Hours as a grid, one line per species, with the real sunrise and sunset of the days recorded; it replaces the polar chart and the curves.
- From year to year on the same dates, with the days recorded and the detectors; no comparison is drawn between different detectors.
- To check: species never confirmed by hand, with their surest detection to listen to, confirm or reject in place; after a rejection the next one takes its place.
- Guilds revised, also on Detections: water birds split in three (ducks, geese and grebes; herons, rails and kingfisher; waders and gulls), sparrows, accentors and starlings on their own, Long-tailed Tit with the tits. Written once, in `public/js/bird-guilds.js`, for the pages and the server.
- The address keeps the group and the period; the page of a species opens its guild; complete CSV export.
- `GET /api/groups`, `GET /api/groups/detail`, `GET /api/groups/clip`; `POST /api/export/detections` also takes scientific names (`sci`).

## [1.102.0] — 2026-12-23

### Fixed — compare

- The verdict said « strong seasonal separation » for 93 % of all pairs, Blackbird and Magpie included, sometimes with « peaks 0 weeks apart »; « possible confusion » fell on unrelated species and on none of the pairs the page proposed.
- Axes and legends of the charts were black on dark; confidence mixed BirdNET and Perch, on an axis from 10 % although nothing is stored under 50 %; weeks added raw detections over the years (Perch) and read an outage as an absence.
- The page opened empty; the species search missed names typed without accents and had no keyboard; choosing the same species twice gave a verdict; « Season » covered three weeks in December; photos were cropped.
- Weather: « 1 h of rain expected » in the singular (French).

### Changed — compare

- The verdict rests on a direct measure: detections of the rarer species with the other within 5 seconds, against the same detections looked up at the same time 1, 2 and 3 days before and after. Four answers: far more than by chance, not clearly more, almost never, too little data. It never says a confusion is proven: birds that live together give the same figure.
- Moments to listen to: both detections side by side, with the spectrogram player, and to confirm or reject in place.
- Checks done by hand on each species' card, with a warning when none was ever confirmed.
- The station's own pairs, computed over the whole history once a day (months read one by one, other requests in between); the page opens on the first.
- Weeks as two bands a year (days heard out of days recorded), hours as a share of the days the species is heard, confidence per detector, periods 30 d, 90 d, 12 months, all.
- `GET /api/compare`, `GET /api/compare/pairs`.

## [1.101.0] — 2026-12-22

### Fixed — weather

- « Expected activity x % » for tomorrow came from a formula without basis (correlation × temperature gap × 5): gone.
- The 30-day correlation was shown from |r| ≥ 0.2 (significant only from 0.36 with 30 days) and its « best conditions » were the mean of the busiest days.
- « Cold tolerance », « heavy rain », « strong wind » ranked raw detections: always the commonest species. « Storm singers » stayed empty (no storm hour in three years).
- Species × temperature showed the last 30 days with fixed −15…35 °C columns (6 of 10 empty): the climate of the month, not a preference.
- Today's « 4 °C » was the mean of the forecast minimum and maximum, and the rain included the hours still to come.
- Labels: « < 0°C » for ≤ 0 °C, metric units even in imperial, French words in the search in every language; no feedback when copying the link.

### Changed — weather

- Effect of the weather on the station: each hour of frost, heat, rain (≥ 1 mm/h), strong wind (≥ 30 km/h), fog or storm against the other hours of the same month at the same time of day (Bird: rain −37 %, wind −44 %, frost as usual), with the note that rain and wind cover the songs.
- Species heard more or less than usual in each condition (hours heard against hours expected, at least 10 expected).
- Species × temperature over the whole history at the same season, only temperatures met for at least 50 hours, blue less and orange more than usual, the station on the first row.
- Today: temperature now with minimum and maximum, rain so far and to come, wind now and maximum. Tomorrow: rain hours and strong wind hours with their measured effect.
- Search over the whole history by default, with the hours matched and, per species, the ratio to the usual; temperatures and winds in the reader's units; « link copied ».
- `GET /api/weather/effects`, `GET /api/weather/search`; the weather service also gives today and tomorrow hour by hour.

## [1.100.0] — 2026-12-22

### Fixed — phenology

- Weeks before the station was installed and during an outage showed as absences; a species was called « migrant » on an outage (Tawny Owl, 8 weeks).
- A single detection made a whole week « present » (Blackcap: 11 weeks with one day heard, coloured like full weeks); the first detection, often a mistake, stood for the arrival.
- Weeks moved by up to 6 days from one year to the next (SQLite `%W`, a partial week 0); months, tooltips and colours were French or fixed; cells were 3 px wide on phones.
- The species is followed by scientific name.

### Changed — phenology

- Weekly ribbon on calendar weeks (week 1 = 1–7 January): each week shows the days heard out of the days recorded, weeks not recorded are hatched, a blue line marks Perch, the current week is outlined; a typical year on top; arrivals (▼) and departures (▲) of each season on a settled presence (2 days two weeks running), dates beside each year, uncertain ones marked; seasons over the new year for winter visitors.
- Abundance per day recorded on the species' own scale; time of day by dominant period (night, dawn, day, dusk) instead of an average hour.
- Cards: presence (all year, part of the year with the usual gap, occasional), arrival and departure by season and typical, peak in dates, time of day, first and last detection; the week zoom compares with the same week a year before and opens the recordings.
- Phones: the ribbon scrolls with the years kept on the left; photo on its blurred copy.
- `GET /api/phenology`.

## [1.99.1] — 2026-12-22

### Fixed — statistics

- The warning on species rising and falling gave a date (« from 17/09/2028 ») without saying why, and as if the detectors would not change again: it now names the detector changes inside the two periods compared, and promises no date.

### Added — statistics

- Species rising and falling can also compare the last 3 months with the same dates a year earlier, only when the station used the same detectors in both; otherwise the page says which detectors each period had.

## [1.99.0] — 2026-12-22

### Fixed — statistics

- « Days recorded » was the span between the first and last day (1 192 instead of 1 147 over the whole history, 365 instead of 320 over a year, « 1 days » for one day): it is now the days the station recorded.
- The confidence histogram and the highest confidence ignored the period; the daily records waited on three queries one after the other.
- Species counted by scientific name (two spellings of one name made two species), with the newest common name.
- On phones the filters were hidden: they now sit at the top of the page.
- 8 queries through the page (3.6 to 3.9 s over a year or the whole history) replaced by one call, `GET /api/trends`, computed once on the days before today.

### Changed — trends

- The activity chart shows when the detectors changed (BirdNET alone, BirdNET + Perch) and when the station did not record, and can show detections per day recorded and species per day instead of raw totals; a note says when the period mixes setups or holds an outage.
- Year by year: one curve per year, week by week (species per day or detections per day recorded), dashed where Perch was running, empty for weeks hardly recorded.
- Species rising and falling: share of the days recorded on which each species was heard, last 12 months against the 12 before, with its monthly curve over 3 years; when the two years were not recorded with the same detectors, the page says so and when the comparison will rest on one setup.
- Species per month against the range and average of the other complete years, and year lists (species added up since 1 January) with the species new for the station.
- New KPIs: species new for the station, species per day, detections per day recorded; the period opens on the last 12 months; new species of the period listed.
- The confidence histogram moved to the Models tab, per model and as a share of each model's detections.
- Icons instead of emoji.

## [1.98.0] — 2026-12-22

### Fixed — favourites

- The time of the last detection was the latest hour of any day (Robin « 23:59 » for 17:19): the weather chip showed the weather of the wrong hour, at times one still to come. It is now the detection itself.
- The last date counted detections under the threshold while the total did not (5 favourites of 10 on the test station, Bullfinch « yesterday » for five days ago): groups and « seen N days ago » were wrong.
- Figures at the station's threshold instead of a fixed 70 %, linked by scientific name; a favourite saved without it is found through its common name.

### Changed — favourites

- Cards in the spirit of the recordings: large photo (whole, on its blurred copy) with its credit, state (« Today · 45 », « 5 days ago »), season by month, last detection with its time, weather, listening and the spectrogram view, first detection.
- A favourite can be added from the page, among the species heard; removing one leaves 8 seconds to undo (it is still removed when the page is left).
- The page says whether the « favourite heard for the first time today » alert is on, and leads to its setting.
- Figures: today's detections of the favourites instead of « last activity »; search without accents; icons; the resync of favourites kept by older versions signs its requests and speaks the reader's language.
- The season of a species (bars and words) is shared by the recordings and the favourites (`bird-season.js`).

## [1.97.3] — 2026-12-22

### Changed — photos

- A whole photo leaves bands at its sides or above it; they are filled with the same photo, blurred and dimmed, instead of a flat colour. On the recordings, the species page's photos, the Liveboard and the Mosaic (pages redone so far). The same file is reused: nothing more is downloaded.

### Fixed — recordings

- The spectrograms, players and dates of a row of cards no longer move down when a season text runs on two lines: they sit at the foot of the card.

## [1.97.2] — 2026-12-22

### Fixed — recordings

- The large photos of 1.97.1 filled their frame and cut the head of birds photographed upright (Black and Green Woodpeckers). They are shown whole again, as every large photo of the site since 1.61.0, with bands at the sides of a tall photo.

## [1.97.1] — 2026-12-22

### Changed — recordings

- Large photos again, with the photographer's credit, the « confirmed » and « both models » badges laid on them.
- When the species is heard: a bar per month (every year together) with its season told in words (« Mostly from April to September », « All year round ») and the hour it is heard most, from the monthly and hourly totals (0.2 s for every species).
- A small spectrogram of the recording, drawn from the sound for the cards on screen, one at a time; a click opens the full view. BirdNET-Pi's own pictures weigh about 870 KB each, about 10 MB for a page of cards.

## [1.97.0] — 2026-12-22

### Changed — recordings

- The best recording of each species is chosen: confirmed by hand first, then heard by both models at the same moment (within 3 s, both above the threshold), then the highest confidence, then the most recent. The confidence alone hardly told them apart: Perch gives 95 % or more to two detections out of three, 69 species had several recordings within 0.2 point of their best, and only 6 of the 161 chosen were heard by both models. Badges « confirmed » and « both models » say why.
- One view instead of two tabs that showed the same recordings (« Audio library » was one recording per species, « 71 recordings » for 71 species); a link leads to the species' 5 best on its page, every detection stays on the Detections page.
- One row per scientific name: the Golden Oriole, stored under two spellings, counted twice.
- The card's own spectrogram, cleaning, filters and file information (about 300 lines) are gone: the button opens the site's shared spectrogram view, which has all of them and more. Quick listening stays in the card.
- On phones the filters fold behind one button (the first card started 854 px down) and the cards are compact.
- Icons instead of emoji, dates and percentages in the reader's format, « Minimum confidence » instead of « Average confidence », period and sort kept in the address, tab title with the station's name.

## [1.96.0] — 2026-12-22

### Fixed — rarities

- With a period, common species turned « rare »: the threshold counted the detections of the period, not the station's history. Over 7 days, 24 of 34 « rare » species had more than 200 detections in total (a Dunnock heard twice that week, 18 362 in all), and « seen once » or « first seen » badges were wrong. Rarity is now always measured over the whole history; the period only picks the rare species heard then, with their count in the period beside the total.
- The figures count the table's own rows: « first seen this year » said 33 and opened a table of 24.
- The default threshold is the station setting (`rarityThreshold`), no longer written into the page.

### Changed — rarities

- Each rare species shows whether a detection of it was confirmed by hand, or is « to check »; any of them can be checked in place (listen, confirm, reject, undo), with the panel of the life list, now shared by both pages.
- Species reported on eBird within 25 km over the last 30 days are marked: their presence is plausible (`GET /api/ebird-regional`). A short text says how this page's rule differs from « rare today » on the home page.
- On phones the filters fold behind one button, names in the latest detections are no longer cut to one letter, and the table becomes a list.
- Icons instead of emoji, percentages and numbers in the reader's format, confidence colour by level, sort, filters kept in the address, tab title with the station's name; « = 1 » no longer says « never seen ».

## [1.95.0] — 2026-12-22

### Fixed — lifetime figures after a rejection

- A species whose only detection was rejected (or deleted) stayed in the life list, the calendar and the rarities for good: the daily refresh only recomputed the species still present that day. It now also recomputes the species the day held before, and drops the ones with no detection left. At start, species left over by earlier rejections are dropped too.
- One validation sent alone (`POST /api/validations`) now refreshes the day's totals as a bulk one does.

### Changed — life list

- Each species shows whether a detection of it was confirmed by hand; species with 3 detections or fewer and none confirmed are marked « to check » (28 of 160 on the test station). Not necessarily wrong: a rare or passing species may be heard only once. Their detections open under the row, to listen to and to confirm or reject one by one, with undo.
- Filters: all, new this year, seen in the last 30 days, confirmed, to check; the figures at the top filter the list too. Filter, sort and search are kept in the address.
- New: the number of species over time, all of them and without the ones to check; the first date of a species plays its first recording.
- Search without accents (« mesange » found nothing); on phones the first detection shows under the name (it was hidden); icon instead of emoji, clearer sort labels, tab title with the station's name, « seen in the last 30 days » on the local date; the CSV carries the status.

## [1.94.0] — 2026-12-22

### Changed — species page

- One confidence threshold, the station's display threshold, for every figure and chart. The totals, first and last detection and the monthly charts counted every detection while the hourly chart, the last 30 days and the weather profile counted from the threshold (House Sparrow: 71 648, 62 721, 62 357). The detections left below the threshold are named under the figures, and the confidence chart shows them in grey.
- A species with no detection at the threshold is left out of the list; reached by its address, its page says so instead of showing empty charts.
- New: the five best recordings to listen to; the latest detections with weather, spectrogram and coloured model tags.
- Month × hour activity as a grid (the bubble chart had hours labelled « -0.5h, 0.5h… »); monthly presence for every year, with a note when Perch started analysing (detections rose sharply from then on).
- Length, wingspan and weight, named, with their Wikidata unit: a House Sparrow showed a 239 cm wingspan (239 mm).
- On phones, the name and the figures come first and the photo is smaller (it overflowed by 290 px).
- The species list follows the reader's language and its order; previous and next species are steps in the browser history; « Back » returns to the page the reader came from.
- Icons instead of emoji (links, favourite, share, video), texts of 12 px or more, numbers in the reader's format (« 88,6 % »), tab title with the station's name.
- The delete code no button opened (about 300 lines) is gone; detections are deleted from the Purge page.

### Fixed — weather chips

- Weather chips stayed empty on the first display when the rows were drawn before the weather of their dates had arrived (review page since 1.93.0, species page, and at times favourites, rarities and recordings). A chip now fills in by itself when its weather arrives.

### Changed — species information

- A copy older than 7 days is served at once and refreshed behind it (iNaturalist, Wikipedia and Wikidata take 3 to 5 s); the cache is also written a few seconds after each change, not only every 5 minutes.

## [1.93.0] — 2026-12-22

### Changed — review page

- Rewritten. Two views: a list (pages of 50, filters by rule, status and species, sort by date or lowest confidence) and groups, one card per species and rule (e.g. "Magpie · day bird at night · 86") with three examples to listen to and an action on the whole group.
- Actions on many detections show what will change before doing it (no more browser `confirm()`), and every validation can be undone for 10 seconds. The "Reject by rule" buttons are gone: rules are filters now.
- Keyboard: ↑ ↓ (or J K) to move, Space to listen, C / D / R to confirm, mark doubtful or reject (the next detection is picked at once, the choices are saved one after the other), X to select, U to undo.
- Selection by confidence and "Select all N" cover every page of the current filters.
- Period, species, rule, view, status, sort and page are kept in the address.
- The two models reporting the same second give one card (they share one validation), with both model tags.
- Rule names translated (English, French, German, Dutch) with an explanation on hover; short coloured model names; confidence as « 52,8 % »; texts 12 to 15 px; icons with labels instead of ✓ ? ✗ ▶; compact cards on phones.

### Changed — flagging rules

- "Night bird by day" and "day bird at night" follow the sun when the station has coordinates: a night bird is flagged from one hour after sunrise to one hour before sunset, a day bird from one hour after sunset to one hour before sunrise (`margin_minutes`). The fixed hours flagged owls heard at 17:00 in December and missed day birds between dusk and 23:00. `"mode": "hours"` in `config/detection_rules.json` keeps the fixed hours.

### Fixed — review page

- With a species filter, selecting by confidence and rejecting by rule acted on every species (228 selected for 6 shown).
- The selection bar said « {n} sélectionnées ».
- "All" took 7 s and showed 2 000 suspects out of 5 771 without saying so. The server now reads only the rows a rule can flag and pages the list; the true total is shown.
- Choosing dates in the custom period did nothing (wrong event name).
- Validation recomputed the daily totals before answering, about 0.6 s per day touched on a Pi 5, holding the whole server (up to 20 s for 31 days; days after the 31st were skipped). The totals of every day touched are now recomputed after the answer, one day at a time, while other requests are served.

### API

- `GET /api/flagged-detections`: `offset`, `species` (scientific or common name), `reason` (rule code), `status`, `maxConf`, `sort=conf`, `keys=1`; items carry `reason_codes` and `models`; the response adds `summary` (counts by rule, species and group, with each group's three newest detections) and `unreviewed`. The menu badge, the bell and the dashboard read `unreviewed` instead of downloading 2 000 rows.
- `POST /api/bulk-validate` accepts `status: "unreviewed"` (removes the validations: undo).

## [1.92.0] — 2026-12-22

### Fixed — clips

- Two detections of the same species in one recording, with the same rounded percent (the two models hearing the same song, or two song bouts), got the same clip name, and the second clip overwrote the first: the first row then played the other one's sound. On one station this touched about 45 000 rows, mostly in May and June 2026, and still 0 to 3 a day. The engine now gives a taken name a « _2 », « _3 »… suffix before writing the row; other names do not change. Model agreement on the Quality page reads the suffixed names. Older rows are left as they are: the overwritten sound cannot be recovered.
- Deleting a detection (`DELETE /api/detections`) erased its clip even when another detection still played it; trashing one (Purge page) moved the clip away from the other. The clip now stays while a detection uses it (the trash keeps its own copy).
- `DELETE /api/detections` removed every row of that second, the other model's included. With `model` in the body only that row goes (without it, as before).

## [1.91.0] — 2026-12-22

### Fixed — detections

- « New species » found nothing (0 instead of 837 over a year): the list of new species is kept by scientific name and was compared with common names.
- « Unique » mode read only the last 5 000 detections (on « All » it stopped on 7 December without saying so), showed everything on one page (6.4 s, 77 000 elements) and mixed the first detection's time with the best one's clip. Groups are now made by the server over the whole period (`POST /api/detections/groups`), one page at a time; each shows its time range and size, and its time, confidence, clip and model come from the same detection.
- Perch lost its colour after 1.87.0 renamed it « Perch v2 ».
- The species picker and its tags are in the reader's language, like the rows.
- Filters, period, sort and page are kept in the address: reload and shared links show the same list.
- Exports follow every filter: the CSV holds all filtered detections (it stopped at 10 000), with model and audio file (`POST /api/export/detections`); the eBird file follows species, taxonomy, favourites and new-species filters (`POST /api/export/ebird`) and reports species as present (« X ») instead of the number of detections, which is not a number of birds (also in the older `GET` export).
- Downloaded clips keep accents in their name; « Reset » also clears favourites and new species.
- Emoji replaced by icons (they showed as empty squares).

### Changed — detections

- Larger type (filters 12 px instead of 9.75 to 10.5 px, table 13 to 14 px); a heading per day instead of the date on every row; sort by newest, oldest or highest confidence.
- Phones: the filters fold behind a « Filters » button that counts the active ones; each detection is a card (photo, name, time, confidence, play, download) with no sideways scrolling.

### Fixed — tests

- `tests/timeline-route.test.js` failed on GitHub's CI, which runs in UTC (sun times are computed in the server's time zone); it now pins the station's time zone.

## [1.90.0] — 2026-12-22

### Fixed — timeline

- « Listen » opened the species' best detection of all time (a Common Raven of 21 December opened a May recording); it now opens the moment's own recording in the shared listening window.
- Time and recording now come from the same detection. The server took the time from one row (`MIN(Time)`) and the file from another: 8 of 13 moments did not match on 22 December. First kinds (nocturnal, first diurnal, first of the year, dawn chorus) use the first detection, the others the best one.
- Rarity follows the home page rule (eBird rare and heard on fewer than 10 days of the past year), through a shared `server/lib/local-rarity.js`: the timeline called 8 common residents « rare » on 21 December.
- One moment per species, carrying all its tags (a species could appear three times); no more server clusters, whose markers were shifted 5 minutes per rank and had no recording.
- The dawn chorus has its own tag instead of « first diurnal »; « activity spike » and « dawn chorus » have filters; the legend shows all ten types with the same colour and icon as the frise, the filters and the list.
- Sunrise and sunset are translated (the server wrote them in French); emoji replaced by icons (they showed as empty squares), the moon drawn from its phase.
- Counters: « 13 moments · 534 detections » instead of « 16 detections » next to « 13 of 534 detections »; the slider is « Number of moments », without the fixed threshold that looked adjustable.
- A page left open on today moves to the new day after midnight; Escape closes the moment window.

### Changed — timeline

- Markers are stacked in lanes so photos never cover each other (the vertical position no longer encodes confidence, now shown in each label).
- Hour labels never touch: every hour on a wide screen, every 3 hours on a phone, every 15 minutes when zoomed; 00:00 and 24:00 stay inside the frise; the sun stands on the horizon with its label above.
- Phones: pinch to zoom, swipe to pan or change day, a sky as sharp as the screen.
- Larger type in the frise, legend, filters and list (about 12 to 14 px instead of 9 to 11 px); no empty band above the sky.
- `/api/timeline` refuses a malformed date (400). The unused `public/js/bird-timeline.js` is removed.

## [1.89.1] — 2026-12-22

### Changed — calendar

- The ‹ and › arrows are joined to the month title as one centred block, larger and easier to see; Today stays on the right (an icon on phones).
- The month title keeps one width, that of the longest month name in the chosen language: the arrows no longer move when the month changes.
- Remarkable days stand out: a red frame and tint for a rare or very rare species, amber for a new species, and their ◆ or ★ icon pulses gently (still when the system asks for reduced motion). Returns after absence keep their plain badge: they happen on about a third of days.
- The month picker marks months that hold such days with a small red or amber dot (`/api/calendar/months` now returns `rare_days` and `new_days`).

## [1.89.0] — 2026-12-22

### Changed — calendar

- Richer day cells: weather of the day (icon, min and max temperature), the three most seen species as thumbnails, species and detection counts in larger type, and a background tint by activity instead of a 4-pixel bar. On phones: day, weather icon, species count, tint and one coloured dot for a remarkable day.
- Larger type throughout (legend, weekdays and badges about 13 px instead of 9 to 10.5 px; day number 20 px).
- Badges readable on dark themes: their text colour follows the theme instead of fixed dark reds and blues.
- Navigation: the month title opens a month and year picker (each month tinted by its activity, months without data greyed out), a Today button, ← → keys, swipe on phones; the arrows stop at the station's first month.
- The address keeps the month and the selected day (`?month=` / `?date=`): reload, the back button and shared links reopen them.
- Month figures in one compact band; on wide screens the day panel sits beside the grid and shows the day's weather and first detection time.

### Fixed

- `calendar.html?date=…` (used by the header search) was ignored: the page always opened the current month.

### Added — server

- `GET /api/calendar/months` (activity per month, for the picker) and `GET /api/calendar/weather` (one weather summary per day); `/api/calendar/month` now also returns the top three species of each day.

## [1.88.1] — 2026-12-22

### Changed — live spectrogram

- Window of 1, 2 or 5 minutes, remembered; 2 minutes by default. A detection is known 15 to 55 s after the call, so with 1 minute its label stayed on screen about 20 s: on a morning with 40 detections an hour, a label was visible 22 % of the time; 57 % with 2 minutes, 88 % with 5.
- Smooth scrolling: the picture is kept as a ring of 1-pixel columns and drawn shifted by the fraction of a pixel elapsed, instead of jumping one pixel every two or three frames and rewriting the whole picture (about 5 MB) at each step. Labels and the time axis now move at every frame, with the picture.

## [1.88.0] — 2026-12-22

### Fixed — live spectrogram

- Microphone mode showed 0 to 24 kHz under a scale reading 0 to 12 kHz: a call at 4 kHz sat at the "2k" mark, and "Max freq." did nothing. Both modes now draw the same way, on a scale computed from the real sample rate and the chosen top frequency.
- The time axis read "−60 s" while the screen held about 22 s (microphone) or 11 s (replay), twice less on a 120 Hz screen, and its clock froze at start. The picture now scrolls with the clock: always the last 60 s, graduated in real times that move. A hidden tab leaves a dark gap instead of squeezing time.
- Microphone mode looked for detections of the last 30 s only, while a detection reaches the database 14 to 55 s after the call (median 36 s): more than half never showed, and the others were placed at "now", far from their sound. Each detection is now placed at its own time, looked up over 2 minutes, at the display threshold.
- Replay mode: the clip being played had no label, and labels did not move with the picture. They now do.
- Space always started the replay and, in microphone mode, left the stream open (the microphone kept being read until the page closed). Space and Stop now start or stop the chosen mode and close the stream.

### Changed

- Filters change the picture in both modes; gain and volume change loudness only. Same filter steps as every other player.
- Cleaning and speed only in replay mode, where they apply.
- Replay asks only for new detections instead of the whole day every 5 s.
- Icons instead of emoji (shown as empty boxes on some systems), translated messages.
- Touching a detection in the list on the right opens the detailed view, to listen.
- The link preview of 18 pages no longer names a place: every installation announced the author's station location.

## [1.87.0] — 2026-12-22

### Fixed — wall screen (Live board, and the Mosaic where it shares the code)

- After midnight the Live board kept showing the day before: the date was read once, when the page opened. The counts now follow the day, "last hour" spans midnight, and the page reloads itself when the day changes.
- The weather was a month old: the page read the first day of the cached month (21 November) instead of today. It now shows this hour's reading (temperature, sky, wind) and today's minimum, maximum and rain. Mosaic too.
- The large "last detection" ignored the display threshold (a 64 % rook could fill the screen while the counts beside it left it out), and showed a time without a date. It now follows the threshold, says "Yesterday 23:14" or the date when it is not today, and "Just now" compares date and time. Mosaic too.
- Phone: the page was wider than the screen, the clock was cut and the photo had no height.

### Changed

- Type that grows with the screen: large on a television, normal on a laptop.
- As many species as the screen holds, then "+ N more species today"; column headings; the model by its readable name.
- Thumbnails for the list instead of full-size photos.
- Touching the last detection opens the detailed spectrogram view, to listen.
- The page reloads after an update of the station, so a screen left on gets the new version.
- Tab title in the four languages.

## [1.86.1] — 2026-12-21

### Changed

- Detailed spectrogram view: larger type for the buttons, labels, axes and information (the small buttons were 9.6 px).

### Fixed

- Three lint errors that failed the CI of 1.86.0 (no effect on the station).

## [1.86.0] — 2026-12-21

### Added — a detailed spectrogram view on every page

The view that opens from any spectrogram (Today, Detections, Species, Best recordings, Overview, Rarities, Review…) now has everything needed to check a call:

- **Axes**: time in seconds and frequency in kHz, graduated, following the zoom.
- **Zoom**: mouse wheel, pinch on a phone or tablet, buttons, "to loop" to frame the selected passage; Alt + wheel zooms the frequencies; double click or 0 shows the whole clip again. During playback the view follows the playhead.
- **Slow playback** ×½ and ×¼, tape-style: an octave lower at ×½, two at ×¼, so fast trills and high notes become audible.
- **Loop by dragging** with a mouse, a finger or a pen (it was mouse only); a tap moves the playhead.
- **The picture follows the filters**: high-pass and low-pass change what is shown as well as what is heard.
- **Fade background**: a display option that removes from each frequency its usual level in the clip, so a hum or a band of distant traffic fades and short calls stand out. The sound is not changed.
- **Model window**: the 1.5 s margins of each clip, which the model did not listen to, are greyed. When the energy box of the call falls in a margin, the information bar says "outside the analysed window".
- **Advanced cleaning** by the station (noisereduce, already installed for the engine), besides the quick cleaning done in the browser: the noise profile follows the clip over time. About 1.5 s on a Pi 5; one cleaning at a time and at low priority, so the detection keeps its pace; nothing is written to disk.
- **Download** of the original MP3, or a WAV of what is being heard (cleaning, filters and gain included).
- **Keyboard**: Space, ← →, + − 0, L for the loop, S for the speed, Esc.
- Opened from Today or Best recordings, the view starts with the filters and cleaning already chosen there.
- Full screen on a phone.

### Fixed

- Best recordings: the expand button of a species group opened an empty view.
- Every spectrogram: a white line along the bottom (the 0 Hz bin was drawn at full level).
- Opening a clip no longer keeps a date or a time from the previous one when the page gives none.

## [1.85.0] — 2026-12-21

### Fixed — Today page and its spectrogram

- The frequency scale and the "expected band" were laid over the spectrogram and the time axis below it, so 9, 6 and 3 kHz and the green band sat about 12 % too low. Both now cover the spectrogram only.
- The expand button sat on the time axis, over the "6 s" mark, and was hard to tap on a phone. It is now in the top-right corner of the spectrogram, larger on touch screens; the frequency scale moved to the left edge, and the "expected band" label to the bottom-left of the band, so nothing overlaps.
- On a phone the page was 11 px wider than the screen (the species list could not shrink below its content), so the browser zoomed it out slightly.
- The species list loads 160 px thumbnails instead of full-size photos: about 5 MB less to load on a busy day.
- Search fields show a drawn magnifier instead of a 🔍 emoji, which appeared as an empty box where no emoji font is installed (the station's own Chromium, an external screen). Also on Detections and in the species filter.

### Changed

- The spectrogram modal, the Today player and the Best recordings player use the same filter steps (gain +5 to +20 dB, high-pass 200 Hz to 2 kHz, low-pass 3 to 12 kHz). Best recordings had its own (+6 to +30 dB, 250 Hz to 1.5 kHz, 2 to 8 kHz).

## [1.84.0] — 2026-12-21

### Fixed — figures of the overview

- "Rare species today": a species the station has detected on 10 days or more of the past year is no longer rare, even when no eBird list nearby has it. In a rural area in winter, eBird lists are few, and common residents (chiffchaff, greenfinch, long-tailed tit…) were shown as rare, with a "notable day" banner. Also on the Today page.
- "Species richness" counts at the display threshold, like the species count next to it, against the average of the past 30 days that its label names. It counted every confidence against the same weekday of the 4 previous weeks: 44 species beside a header saying 37.
- "Latest detection" and "best of the day" follow the display threshold, like the rest of the page (a 58.9 % detection showed under "detections ≥ 70 %").

### Changed

- The shell asks the server once per answer for what several parts of a page need at load (settings, bell, review badge, what's new): 3 requests for the settings and 2 for others before, on every page.

## [1.83.0] — 2026-12-21

### Fixed — Weather page

- The weather cards and searches start from the weather hours and find their detections through the date-and-time index, instead of reading every detection. Measured on a station's data, same results: cold tolerance 7.1 s → 0.04 s, strong wind 2.2 s → 0.008 s, heavy rain 0.8 s → 0.003 s, thunder 0.7 s → 0.004 s, search on the whole history over 60 s → 1.3 s. One card could hold the whole dashboard for up to 67 s.
- "Search by conditions": without a period, the list covers the last 30 days like its header (the header counted 30 days, the list the whole history). The title says "last 30 days".
- The columns of that list are aligned (the scientific names moved when the counts lost a digit).
- Weather/activity correlation: icons instead of emoji for rain and wind (they showed as empty boxes without an emoji font).
- Chart legends: smaller dots, spaced from their text.

## [1.82.0] — 2026-12-21

### Added — the order of each species in "Species by month"

- Biodiversity, table "Species by month": an "Order" column. The species and order cells take the colour of the order in the "Orders" donut below, with a stripe of that colour on the left, so the table and the chart read together. The family shows on hover; a click on the order opens the detections of that order, like the donut's legend. Suggested by a station user.
- The donut, its legend and the table share one colour per order.

## [1.81.0] — 2026-12-21

### Security — findings of the CodeQL audit

- Choosing a species photo no longer makes the station fetch any address. Photos come from the photo sites only (iNaturalist, Wikimedia, Flickr, Unsplash), in HTTPS, redirects included. Before, any `amazonaws.com` address was accepted and redirects were followed anywhere, the local network included: the page read was kept and served as the photo.
- After signing in, the page only returns to an address of the station. A tab hidden in the link (`/<tab>/site`) used to send the browser to another site.
- Settings: names every object has (`toString`, `constructor`, `valueOf`) are no longer taken as settings and written to birdnet.conf.
- Temporary files (birdnet.conf, Caddyfile, notification photo, backup test) are made in a private directory of their own instead of a guessable name in /tmp.
- Values from a request (species, file names) stay on one line in the journal.
- The CI workflow's GitHub token can only read the code.

### Fixed

- `http://<station>/birds`, without the slash at the end, showed a broken page (no header, scripts looked for at the root of the site). Caddy now redirects it to `/birds/` (migration 023; new installs have it too).
- The model label of the header, clicked on the settings page, brings the model card into view and highlights it; before, nothing happened there. Its tooltip is translated.

## [1.80.3] — 2026-12-21

### Changed — GitHub only, no change on the stations

- CodeQL can be started by hand (Actions → CodeQL → Run workflow). It had not run since 30 November, neither on push nor on its Monday schedule.

## [1.80.2] — 2026-12-21

### Changed — GitHub only, no change on the stations

- The automatic checks use the current versions of their GitHub actions: CodeQL v4 (v3 is deprecated in December 2026), checkout v7 and setup-node v7.
- package-lock.json carries the version number again (it still said 1.78.0). GitHub's dependency inventory still listed the packages of May and raised 19 alerts already fixed in 1.78.0; this change makes it read the file again.

## [1.80.1] — 2026-12-21

### Fixed — the BirdWeather token left the station

- A BirdWeather token typed in Settings was sent in clear to every browser that opened the settings (and readable by anyone on the network when sign-in is off). It now comes back masked, like the eBird key; the public number still shows. Saving the page without touching the field keeps the token.
- The setup wizard keeps a stored token instead of writing the mask in its place.

## [1.80.0] — 2026-12-21

### Added — BirdWeather number next to the token

- When the BirdWeather field holds the station's token, a second field takes the public number of the station. The link to the station, the header button, the Supervision card and the statistics use that number again; with a token alone they were gone. A station whose field holds the number sees no change.
- The token is masked in the field, with a button to show it. It is a secret that uploads in the station's name.
- Help text in the four languages.

## [1.79.0] — 2026-12-21

### Changed — reporting a bug

- The station writes its own diagnostic, attached by default: version and commit, Pi, system, Node and Python with the engine's libraries, models and detection settings, the state of each service, the recordings waiting, disk, memory, temperature; the errors of the last 24 hours of each service, grouped with their count and first and last time; the lines around the latest error of each (a Python traceback included). Routine request lines are left out. Before: the last 5,000 characters of 50 lines per service, mostly dashboard requests and the end of the recording log.
- Secrets are masked before anything leaves, and again on what comes back to be sent: stored passwords, keys and tokens (birdnet.conf, notification addresses, engine and backup settings, the GitHub token), credentials in URLs, notification URLs, token-like query values, e-mail addresses, long random strings, the user name in /home/<user>; the coordinates are rounded to about 10 km. The report goes to a public repository.
- The window shows exactly what will be sent.
- A station without a GitHub token downloads the report as a text file to send to whoever looks after it (a copy stays in config/bug-reports/). It used to keep it in a file on the station, without the logs, and say "sent".
- The link to the issue is shown (the page read a field the server did not send). All texts in the four languages.

## [1.78.1] — 2026-12-21

### Fixed — a recording not analysed now and then

- "RuntimeError: There is at least 1 reference to internal data" in the engine's key events, and that recording not analysed (seen on a Pi 4). Two threads hand recordings to the engine: the folder watcher, as each one is finished, and the main loop, at start and every 5 minutes for the ones the watcher missed. Both ran the same TFLite interpreters, which do not take two runs at once. The engine now analyses one recording at a time; a second caller waits, and finds the file done if it brought the same one. A Pi 5 analyses fast enough for the two to meet rarely (never in 60 days on the station measured); a Pi 4 takes about three times longer.

## [1.78.0] — 2026-12-21

### Security — libraries

- `npm audit fix`, within the versions package.json already allows (no major change): 24 advisories on 8 packages, now none. In use on a station: ws and ip-address (only through MQTT, and for ip-address only behind a SOCKS proxy), semver (only while installing better-sqlite3). The rest, the critical cross-spawn advisory (Windows only) included, came with ESLint, used for development only (10.2.1 → 10.17.0).

## [1.77.1] — 2026-12-21

### Fixed — the species page froze the whole station

- `/api/weather/species-profile` (the weather panel of a species page) took 10 s for the Robin, 25 s for the Blackbird, 33 s for the House Sparrow, and every other request of every page waited meanwhile: the shared weather join starts from the weather hours and reads every detection of each hour. It now reads the species' detections through the Sci_Name index and looks each hour up by its key: 0.15 to 0.35 s, the same figures (measured on a copy of a 490 000-detection station). The Date column is declared DATE: compared as is with the TEXT dates of the weather table, SQLite could not use that table's key; it is now compared as text.
- A common name finds the species and counts all its detections, whatever their spelling.

## [1.77.0] — 2026-12-21

### Fixed — slow photos on the species page

- Thumbnails at their size: the species page showed nine 52-pixel thumbnails from full-size photos (up to 0.7 MB each, 2.3 MB for the Robin). `/api/photo` and `/api/photo-idx` accept `?w=160` or `?w=320`; the small copy is made once with ffmpeg, kept next to the original and remade when the original changes. Without ffmpeg, the original is served.
- Browsers keep photos: `Cache-Control: max-age=300, stale-while-revalidate=604800` instead of `no-cache`. A photo seen in the last 5 minutes is shown without asking the station; after that it is shown at once while the browser checks it in the background. Before, every visit waited for one round trip per photo, queued behind the page's other requests. The service worker meant to do this only runs over HTTPS or on localhost, never at the station's LAN address. Choosing a photo on the species page refreshes the browser's copies at once.
- One update check per page instead of two, answered from the last result (refreshed in the background once a minute old): each page waited up to 0.9 s for `git ls-remote` to GitHub, twice.

## [1.76.0] — 2026-12-21

### Changed — the Station menu

- Station: Supervision, Live log, Live processing, Settings, Purge, in that order. The live log is in the menu (it was reachable only from Supervision, and the menu then marked Supervision).
- The terminal is in Settings only; Supervision lists its own views and no longer links to the log, the terminal and the settings, and Settings no longer has a "Supervision" tab leading out of it.
- One name per page, the same in the menu, the browser tab and the page title, in the four languages (French: Supervision, Journal en direct, Traitement en direct, Réglages, Purge; the browser tab said "Système", "Tableau de bord", "Configuration", "Log live").
- Live log: filters and buttons with icons instead of emoji (shown as empty squares without an emoji font), "Recording" and "Cleanup" translated.

## [1.75.1] — 2026-12-21

### Fixed

- An occasional "API 502" error, gone on reload: Caddy keeps idle connections to the dashboard for 2 minutes and reuses them, Node closed them after 5 seconds; a request sent at that moment was lost ("connection reset by peer" in Caddy's log, 8 times in a week). Node now keeps idle connections 125 s, longer than Caddy.

## [1.75.0] — 2026-12-21

### Fixed — pages that read every detection

Measured on a copy of a 490 000-detection station, each with the same result before and after:

- The species list behind the search box, loaded on every page: 0.65 s → 1 ms, with a new index on (Com_Name, Sci_Name), built once at start (~3 s, ~20 MB) and followed by fresh statistics.
- The latest detections (home, overview): 1.0–1.6 s → 1–6 ms. The query now reads only the days that hold the groups asked for.
- New species since a date (Detections) and most detected species (Biodiversity): ~0.7 s → under 1 ms, from species_stats.
- Life list and Rarities at the usual 0.7 threshold, over the whole history: from species_stats, which now also keeps, per species, the first and last date, the number of days and the highest confidence at 0.7 (filled once at start, about a second; refreshed every 5 minutes like the rest). Any other threshold or date range still reads the detections.

### Changed

- Life list and Rarities count a species once, by its scientific name: a species stored under two spellings (Oriolus oriolus as "Loriot d'Europe" and "Loriot dEurope") showed twice.
- The Rarities "new this year" count is the species first detected this year at the chosen threshold: the fast path took the first detection at any confidence, and the slow path (other thresholds, date ranges) counted every species seen this year (151 instead of 33 on the station measured).
- Detections marks a species as new by its scientific name: under its newer spelling, the Golden Oriole showed as new this year although detected since 2024.

## [1.74.0] — 2026-12-21

### Changed — Supervision says whether the station is well

- A verdict at the top of Health: "Everything is working", or the list of what to look at, worst first. The thresholds are written in one place (`public/js/sup-checks.js`) and tested: a stopped service, analysis behind, no detection for 24 h (48 h: error; a winter night is about 16 h), disk 85 %/95 %, memory 90 %, temperature 70/80 °C, no Internet, the backup NAS not answering, a failed or overdue backup.
- Health in four groups: Station, Machine (six tiles instead of fifteen rows), Network and backup, Hardware. Hardware no longer lists the compressed memory (zram) as a disk, the HDMI outputs as microphones, nor the microphone three times; the card used for recording is marked.
- The dashboard's response time is its own: `/api/health?light=1` answers without counting every detection (which alone took up to a second). `/api/health` without it is unchanged.
- Bird statistics leave Supervision for the pages that already show them, with links: top species, 7-day trend, daily and hourly activity (Statistics), rare species (Rarities), BirdWeather's top species (BirdWeather). Kept because they exist nowhere else: the before/after comparison (now closed until opened, so its dozen queries run only on demand) and eBird's notable sightings (8 shown, the rest on request).
- "Model" becomes "Detection": the model at work, with the confidence chart and the detections between 22 h and 4 h, where false detections show first. The confidence chart was wrong: everything under 70 % sat in a "65-70 %" band, detections at 55 % included; it now has 5-point bands from the lowest confidence kept.
- Log, Terminal and Settings are shown apart from the tabs, marked as opening another page. On a phone the tabs keep a short label.
- Icons instead of emoji; the service window, its states and buttons in the four languages ("Stop", "Start", "active" were English); "stopping" showed a raw key.

## [1.73.0] — 2026-12-21

### Changed — Supervision

- Every opening of Supervision asked for the web terminal: the old terminal tab of this page was written in its HTML, which the browser loads before Vue removes it. Signed in, each visit opened a terminal session. The tab is gone; the menu already leads to Settings → Terminal.
- The audio card names the microphone ("RØDE AI-Micro"), with its channels and the recording format. It was always empty: the page read fields that the server does not send.
- One meaning for the number of detections: without the rejected ones, with the rejected ones counted beside them. Health showed one total and Data another.
- Plain words instead of SF_THRESH, Sensitivity, Confidence, Backlog; the *Stop* button is translated.

### Fixed — slow pages

- SQLite's statistics dated from a much smaller database: to count detections per species since a date, it read the whole table (about 0.7 s on 490 000 detections) instead of the few days asked (about 1 ms). They are now refreshed every night at 4 (ANALYZE, about 1.5 s), and a few minutes after start when older than a week. The rows are the same; only species with equal counts may come in another order.

## [1.72.0] — 2026-12-21

### Changed — Settings → External display

- Without a screen, the tab says which one is supported (the Adafruit PiTFT 3.5-inch resistive, on the Pi's pins), that none is installed, and what installing changes, before asking. *Configure automatically* used to be the only button shown, on any Pi, with no word on the screen it was for.
- The installation is followed to its end: done, failed with its log, or *Restart the Pi* with a button. The page used to say nothing once it had started.
- Once installed: a *Display* card (on or off, content, rotation, update rate, aligned fields) and a *Screen program* card (running since, buttons that show their errors, technical details folded).
- The state is read when the tab opens and during an installation, no longer every 5 seconds.

### Fixed

- *Show on the screen* switched off now gives a black screen. The screen used to go on drawing the station, only less often.
- The last detection shown on the screen is above the display threshold and not rejected, like on every other page. On a station where a quarter of the recent detections are under the threshold, it could show one hidden everywhere else.
- *Start* was offered with no screen installed, and its refusal was not shown.

## [1.71.1] — 2026-12-21

### Fixed — Settings → Terminal

- The terminal was taller than the screen: one had to scroll to reach its last line. It now ends at the bottom of the screen, and the explanations moved below it.
- *Enlarge* gives the terminal the whole window; *Shrink* brings the page back.
- The terminal's own scroll bar showed as a white column on systems that always draw scroll bars. tmux keeps the history: the wheel still scrolls it.
- The message after *Close the session* goes away after a few seconds.

## [1.71.0] — 2026-12-21

### Changed — Settings → Terminal

- The shell now runs in tmux: a command goes on when the tab is left or the page reloaded, and is found again on coming back. Leaving the tab used to remove the terminal from the page and stop whatever ran in it. *New session* becomes *Close the session…*, which asks first. Migration 022 installs tmux and changes the terminal service; without tmux, it leaves the terminal as it was.
- The tab says what is going on instead of an error in a frame: no password yet, not signed in, terminal stopped (with a *Start* button), not installed.
- A warning when the page is opened over plain http, where the password and what is typed can be read on the network, with a link to the same page over https.

### Security

- ttyd refuses a page of another site (`--check-origin`).
- New installations get ttyd 1.7.7, checked against its published checksum, instead of whatever "latest" was, unchecked.

### Fixed

- A menu opened above the terminal could end up behind it. The terminal sits in its own layer, is hidden while a menu is open, and a click in any frame now closes the menus.
- The terminal fits the screen on a phone, above the bottom bar.

## [1.70.0] — 2026-12-21

### Added — Settings → Database

- The state of the databases in plain words: detections, first and last, size of each file.
- *Check now* reads both databases for damage, without changing anything and without holding the station: it runs in its own process.
- Ready-made queries, a download of the result as CSV, and the validations and notes among the tables.

### Fixed

- A query without a limit loaded the whole table before refusing it: on a station with 490 000 detections, every page and notification waited about 11 seconds, with 450 MB more memory. Reading now stops at 10 000 rows.
- `/api/query` no longer accepts PRAGMA that change a setting (`busy_timeout = 0`, …) of the read connection shared by every page; only the ones that describe a table remain.
- An error in a query says what is wrong (`no such column: …`) instead of *Internal error*. The tables and columns can be read through the same route anyway, and no path is shown.
- The editor no longer shows a result kept from two minutes before. At most 500 rows are drawn; the CSV file holds them all.
- The texts of this tab are in the four languages, its button has a style again, and the tables are no longer counted each time Settings opens.

## [1.69.0] — 2026-12-20

### Added — Settings → Services

- The services are there at last, with their state, a restart button and their log. Alerts and messages were already sending people to this tab, which did not show any.
- The room taken on the disk by the sounds and by their pictures, and a note when the sounds are not part of the automatic backup.

### Changed — old recordings

- One choice instead of six settings: keep everything, delete only when the disk is almost full, or delete after some time. A station where the automatic purge was on keeps deleting after the same time; every other one keeps everything.
- When the disk is almost full, the oldest recordings go, just enough to come back under the limit. The time to keep used to be halved instead, whatever the room needed.
- The page says what the settings would delete before they are saved, and asks for a confirmation. *Delete now* asks too; it used to start at once.
- Never deleted: favourite species, as before, and now recordings confirmed, marked doubtful or with a note, and those of the last 7 days. Nothing is deleted when the settings, the validations or the recordings folder cannot be read.
- Compressed memory is one line, with a button only where it is useful.

### Removed

- *Disk full*, *Max files per species* and *Human voice filter* in this tab: nothing read them. The voice filter that works is in Detection.
- The old purge script, which recent installations still ran every night at 3.

### Fixed

- Memory state stayed empty when the page was opened on this tab, and *Configuration applied* was shown when nothing had been done.
- The purge log no longer gets six lines a night to say that the purge is off.

## [1.68.0] — 2026-12-20

### Changed — station problems

- One message when a problem appears, one reminder a day while it lasts, and one when it is solved. The same problem used to send a message every ten minutes.
- The main switch now pauses everything, including station problems and failed backups, and the page says so. Station problems used to be sent anyway. If notifications were off on your station and an address is set, they are switched on with the bird rules off, so that you keep receiving what you were receiving.
- The fullest disk counts, system or recordings. One switch for the temperature instead of two, and one for recording, analysis and waiting recordings.

### Changed — bird notifications

- *Rare species* also has to be hardly heard by your station: at most 10 detections in a year by default. With a short eBird list, it called common birds rare: replayed over 30 days on one station, 727 messages become 5.
- At most one message per species and per day.
- *First of season* is now *Back after an absence*: days when the station was off no longer count as an absence.
- Detections you rejected no longer prevent a species from being announced as new.

### Changed — Settings → Notifications

- Reworked in plain words. The latest messages replace the technical history, and home automation is folded at the bottom.
- The trial buttons use what is on screen, without saving it.

### Removed

- Message title, message text and minimum delay: nothing read them.
- The tag of the weekly summary, which could prevent it from being sent, and three bird alerts that no page showed.

### Fixed

- **"No detection for X hours" never worked**: its query failed every minute, without a word. The default goes from 4 to 12 hours, so that a quiet night does not trigger it.
- Switching notifications off and on again cleared the choices.
- Distorted sound is judged on the peaks of the recordings. The average level it used is almost impossible to reach.
- Sending the weekly summary by hand could cancel the next one. If the station is off on Monday at 8, the summary leaves later that day.
- With several addresses, editing them joined them into one.
- Running the setup wizard again replaced the notification addresses with their masked version.
- MQTT: after a change of settings, the station reconnected every two seconds without end. A new topic prefix applies at once. The test message really reaches the server; the page used to say so even when it was lost.

## [1.67.0] — 2026-12-20

### Removed — audio settings that did nothing, or did not help

- *Multi-channel strategy*, *inter-channel calibration* and *window overlap* are gone from **Settings → Audio**: the engine never read them. It averages the channels, and the real overlap is in **Settings → Detection**.
- *Adaptive normalisation* never received any sound while the station was recording, so its gain stayed at 0.
- The *recorded noise profile* is gone. Whatever sang during its five seconds was then treated as noise in every recording. Stations that used one now have noise reduction off.
- *Audio profiles* are gone too: without the settings above, they only changed two filters.
- The files of these features move to `config/local/before-019/`.

### Changed — Settings → Audio

- One page in plain words instead of five sub-tabs: microphone, sound received, sound cleaning, before and after.
- Everything goes through *Save* and *Cancel*, including the microphone and its volume. They used to apply at once, or not at all.
- The page says whether the sound received is good, too weak, distorted or missing.
- Before and after: the pictures come from the latest recording and the engine's own filters. They used to show a noise reduction other than the one in use.
- One switch for noise reduction, off by default. In tests with real recordings it made no clear difference on clear songs, and mostly lowered the scores of faint ones.

### Fixed

- The microphone in use was not shown as selected. Choosing it, or another one, removed the volume control.
- Changing the microphone now restarts the recorder, and the page says so if that fails. The setup wizard switches microphone the same way, instead of taking it away from live listening.
- The volume of the microphone could not be set below 0 dB: the command was refused.
- A value the engine cannot use, such as a filter at 48 kHz, is now refused instead of being saved.
- The sound level was missing when the page was opened directly, and the live level kept the microphone open after leaving the tab.
- `npm test` wrote into the settings and the databases of the station it ran on. It now runs on a throwaway copy.

## [1.66.0] — 2026-12-20

### Removed — the eBird filter for Perch

- This option let Perch report only the species seen on eBird within 25 km in the last 30 days. Where few people use eBird, that list misses common birds: on one station it held 33 species, and silenced Perch for 12 of the 30 species BirdNET was hearing reliably. The geographic filter of BirdNET already applies to Perch, contrary to what the page said.
- *Extraction length*, *audio format* and *microphone channels* are gone from **Settings → Detection**: the engine never read them. Clips are MP3, and the channels are set in **Settings → Audio**.

### Changed — Settings → Detection

- Choose who listens: *BirdNET + Perch*, *BirdNET only* or *Perch only*, instead of a primary and a secondary model to combine.
- What matters comes first: profile, confidence levels, voices and dogs, what pages show. The rest is folded under *Advanced settings*, in plain words.
- The page shows what the engine is really running, as reported by the engine, and when your settings are applied.
- A profile is one click away. The page recognises the profile your settings match, or says *Custom*.
- An estimate tells whether the station can keep up with the overlap and recording length you choose.

### Changed — detection engine

- Settings apply within seconds, without a restart. This includes the **voice and dog filters**, which only changed when the engine restarted, without the page saying so.
- A model that cannot be loaded no longer gets in the way: the current one carries on, and the page shows the error.

### Fixed

- The delay after a bark never had any effect. It now ignores the seconds that follow the bark, on the same microphone, and the rest of the recording is analysed.
- Turning the second model off while recordings were waiting for it could stop it for good, until the engine was restarted.
- The list of expected species kept showing the previous threshold after *Cancel* or after loading a profile.
- Loading a profile marked it as active even when the change was cancelled. A new profile no longer replaces another one of a similar name without asking.
- Choosing Perch first could select the old BirdNET V1 as second model.
- Changing the model always reported success: the page checked the dashboard, not the engine.
- On a phone, some sliders went off the screen. Nine icons were missing on several pages.
- Several help texts were wrong or out of date, in all four languages.

## [1.65.0] — 2026-12-20

### Removed — the BirdStation network

- The community network, its map and the anonymous usage statistics are gone, along with the code that sent them. Their server no longer exists, while the page still said *connected*. BirdStation now sends no statistics of any kind.
- **Settings → Station:** *Image source* and *RTSP stream* are gone too. Nothing read these two settings. If you had filled them in, they stay in `birdnet.conf`, where they still do nothing.

### Changed — Settings → Station

- The page is now in five parts: station, external services, display, security, maintenance.
- Only dragging the marker moves the station. A click on the map used to change the position.
- The map library is part of BirdStation instead of coming from another site, and the page says so when the map cannot load.
- Species languages are listed by name instead of by code.
- BirdWeather: the page says whether your detections are really being sent. The station number is enough for the link and the statistics, but sending them takes the station's token.
- eBird: notable sightings are those of the region where the station is, instead of Belgium for everyone. The link to eBird follows.

### Fixed

- **Security:** *Protected* and *Public read-only* could be chosen without a password. The station then stayed open to everyone and nothing said so. They now require sign-in details first, and a station already in that state shows a warning.
- **Security:** changing the password allowed unlimited guesses at the current one. It now has the same limit as the sign-in page. A wrong password shows an error instead of leaving the page.
- After saving the sign-in details, the page reported unsaved changes and refused the next save until it was reloaded.
- A value the station refuses, such as a latitude of 95, was dropped while the page said it was saved. The page now names it and keeps it as unsaved.
- The map went blank after each save, and *Cancel* did not move the marker back. Saving also no longer scrolls the page to the top.
- *My location* did nothing. Browsers only allow it on `https` pages: it is now shown only there, and says why when it fails.
- **System → External:** the BirdWeather block ignored the station number, and the eBird block the key, entered in the settings. Species already heard here were not recognised when the species language was not English.
- The line to add for restarting and shutting down the Pi is only shown when it is needed, with the right user name.

## [1.64.0] — 2026-12-20

### Changed — saving the settings

- The *Save* bar only shows when something has changed. It says in which tabs, and can undo the changes. It no longer takes room on tabs with nothing to save, such as the terminal. A dot marks the tabs with unsaved changes.
- On a phone, the bar was hidden behind the navigation at the bottom. It now sits above it.
- *Default* moved to the detection tab, the only one it applies to, as *Restore default values*.
- Saving only sends what changed: renaming the station no longer rewrites the audio, alert and species files.

### Changed — choosing species

- **Settings → Species** no longer opens a window. Type a name in your language and pick it from the suggestions, which cover every species and say how often each was heard here. A cross removes it.
- *Species to ignore* comes first. Limiting detection to a few species is now an explicit choice, with the number of species that would be silenced, and a confirmation when saving.
- A species added to one list leaves the other.

### Fixed

- When part of the settings could not be saved, the other changes were marked as saved although they were not. What fails now stays on screen, marked as unsaved.
- **External display:** what you were typing was put back every 5 seconds, a failed save said nothing, and the tab showed no information when opened directly.

## [1.63.0] — 2026-12-20

### Added — room needed by a backup

- **Settings → Backup** shows the real size of each choice: per copy for the detections and the settings, in total for the recordings and the spectrogram images, with the number of files and the growth over 30 days.
- Two figures follow what you tick: what the next backup takes, and the most it can ever take once all the copies you keep are there. Once the destination has been tested, they are compared with the space left there.
- Recordings are counted in the background, at most once a day, when the page is opened.

### Changed — how many copies are kept

- The page explains what several copies are for, and says in a sentence how far back you can go.
- The monthly copies are now optional. New stations keep the last 7 copies, plus one per month for a year; a number you saved in 1.62.0 is kept.

## [1.62.0] — 2026-12-20

### Changed — backup rebuilt

- **The backup page is simpler**: where, what, when, and the result of the last backup at the top. A single button at the top saves your changes, then starts a backup. The *Save* bar of the settings ignored this page and stayed grey.
- **Test the connection** writes a small file at the destination, reads it back and deletes it, with the same tools as the backup. Each failure is explained: wrong password, unknown share, no right to write, server asleep, no disk plugged in.
- **Passwords and secret keys are encrypted** on the station (AES-256-GCM) and never sent back to the browser. Those already saved are encrypted at the first start. The key is not part of the backups.
- **Dated copies.** Each backup keeps its own archive of the detections and of the settings: the most recent ones (30 by default), plus one per month for a year. There used to be a single copy, replaced every night, and the *retention* setting did nothing.
- SMB, SFTP, WebDAV and S3 now go through `rclone`, installed by the update. Other S3 services than Amazon can be used.
- Backups are started by the server. The crontab entries of the previous version are removed.
- An alert is sent when a backup fails.

### Fixed

- **A failed backup could be shown as successful**: full destination, database not copied, recordings not sent. Every part is now checked, and a failure never replaces an earlier copy.
- **The engine's settings were never saved** (`config.toml`, species lists): they were looked for in a folder that does not exist.
- **Empty folders belonging to others were deleted** at the destination.
- Without its USB disk, the backup silently filled the station's own card. It now refuses to start.
- An NFS backup could write to another server mounted at the same place.
- Passwords were visible in the list of running programs, and copied in clear into the backup.
- **Settings:** when saving failed, the *Save* button stayed disabled until the page was reloaded. The *Save* and *Default* bar no longer shows on the backup tab: *Default* resets the detection settings.

## [1.61.0] — 2026-12-19

### Changed — one confidence threshold, set once

- **Settings → Detection → Detection display** sets the confidence threshold for the whole station: every page shows and counts only detections above it. It is separate from the model thresholds, which decide what is recorded.
- The confidence sliders are gone from Today, Statistics, Biodiversity, Rarities, Recordings and Group analysis: they show the station threshold, with a link to change it. **Detections**, **Review** and **Purge** keep a filter, as finding weaker detections is part of their job. The Day log slider now only sets how many moments are shown.
- With a threshold other than 70 %, pages that used pre-computed totals read the detections directly: correct, slightly slower.
- If you had changed the threshold in `birdash-local.js`, that value is used until you set one in the settings.

### Fixed — bird photos no longer cut

- Recordings cards, the wall screen (list and mosaic), Live processing and Phenology show the whole bird instead of cropping its head or tail. Small round thumbnails still fill their circle.
- Recordings cards use the larger photo size.

### Fixed — labels

- **Menu labels after an update.** The browser kept the translation files for up to an hour, while the updated pages already used new labels: the menu could show a raw key such as "nav_trends" instead of "Tendances". Translations are now checked for changes on every page load.
- An automatic test checks that every label of the interface exists in French, English, German and Dutch.

## [1.60.0] — 2026-12-19

### Changed — a clearer menu

- **Live:** Live Board and Bird Pulse become one **Wall screen**, with a *List / Mosaic* switch on the screen. Bird Flow is renamed **Live processing** and moves to the Station menu.
- **Indicators** go from 8 entries to 6: **Trends** (Statistics, Biodiversity and Seasons as tabs), Phenology, Weather, **Compare two species**, **Group analysis**, and **Quality & models** (Quality and Models as tabs).
- **Log live** moves out of the menu into a Supervision tab.
- Old addresses keep working, including screens already set up in kiosk mode.

### Added

- **Life list** (Species menu): every species the station has ever detected, with first and last detection, totals, search, sorting and CSV export.
- **Built-in help:** a small "i" next to technical terms (dual AI, consensus, model agreement, pre-analysis filters, acoustic quality, confidence threshold) explains them in a sentence.

### Fixed

- **Day counts agree across pages.** Weather counted every detection whatever its confidence, and the Day log's default setting was 48 % instead of the documented 70 %. Detection counts now show the threshold they use ("≥ 70 %"); Supervision's count, which deliberately includes everything, says so.
- **Quality:** BirdNET/Perch agreement is now measured per recording. The former 5-second slots missed about half of the real matches (median 2 % → 4 % on the reference station). The low rate itself is real: on that station BirdNET detects far fewer songs than Perch.
- **Live processing:** database queries no longer appear among the key events.
- **Settings:** the save bar was transparent and appeared to overlap the form.
- **Statistics:** no more empty "average confidence" card when two models run; the confidence ranking says it needs 10 detections per species.
- **Phenology** opens on the most detected species instead of an empty page; **Purge** lists detections only once you choose a filter.
- Test and demo pages are no longer published.

## [1.59.0] — 2026-12-19

### Fixed — sharp bird photos everywhere

- **The station almost never used iNaturalist photos.** Its iNaturalist search was malformed, so nearly every species ended up with a small 330-pixel Wikipedia thumbnail (169 of 173 species on the reference station). The search is fixed, and each species now has two sizes: about 500 pixels for lists and cards, about 1,000 pixels for the large photos of the kiosk and liveboard screens.
- **Existing photos are replaced automatically** after the update, in the background, a few species every five minutes. A photo you chose yourself is never replaced.
- **Species page:** the carousel uses 1,000-pixel images, shows the whole bird instead of cropping it, and each photo now matches its credit line (the first one could show a different picture).
- **Small photo boxes** (Overview and others): a wide photo no longer leaves an empty band under it.
- A missing photo now looks the same on every page.

### Changed — one place to manage photos

- On a species page, under the carousel: **Use everywhere** makes the photo shown the species' photo on every page; **Hide** removes it for good, and if it was the species' photo another one is picked. Both need you to be signed in when sign-in is enabled.
- The refresh button that appeared on photos is gone: it downloaded the same image again.
- A photo you change now reaches every page on the next load, instead of staying in the browser's cache for up to 30 days.
- **Credits:** the large photos (kiosk, liveboard, species carousel) show the photographer's credit, small and translucent in the bottom-right corner. Wikipedia photos are credited "Wikipedia / Wikimedia Commons", as the author is not available from Wikipedia's summary.

## [1.58.0] — 2026-12-19

### Changed — summary cards that do what they show

- **Today:** every card above the species list is now a filter. Click *Rare* to see only rare species, *To review*, *Strong signal* or *New species* likewise; the whole card takes its colour while active. Click it again, or *Species*, to see the full list. A card at 0 is greyed out.
- *To review* now counts each species once, and the number always matches the filtered list.
- Links can open Today already filtered, for example `today.html?filter=rare`. On Overview, the *Rare species today* card now leads there instead of opening a small pop-up.
- Cards that lead to another page show a small arrow (Overview, Dashboard, Liveboard, and the first and last detection dates on a species page). Cards that only show a number no longer lift when the mouse passes over them.
- *Rarities*: the cards filter the rare-species table the same way.
- Calendar and season comparison use the same cards as the rest of the station.
- Dashboard: the review card says *all dates*, to tell it apart from today's *To review*.

### Changed — bird photos show instantly

- The station downloads a species' photo in the background right after its first detection, so no page waits for iNaturalist or Wikipedia.
- Photos already on the station appear at once, without the loading dots and fade-in.
- After the update, the station deletes once the unused photo files left by an April 2026 version (names of a single word, such as `Cuculus.jpg`). Some were very large; on the reference station this freed 137 MB.

## [1.57.0] — 2026-12-19

### Added — release notes one click away

- Click the version number in the header to see every version and what changed in it. On a phone, it is in the menu, next to the station name.
- The notes ship with the code, so they also open without Internet access.

### Fixed

- The automatic checks on GitHub run again. Four old lint errors stopped them before the tests, on every push since June at least.

## [1.56.0] — 2026-12-19

This release follows a full audit of the station. It fixes inflated detection counts, closes several security holes, and repairs settings that had no effect. **We recommend updating every station.**

### Before you update

- **Your counts will change.** One song now counts once. Expect a large drop if you did not use the per-species limit. Stations running BirdNET and Perch with the limit on may see a small rise. Past detections are not rewritten, so don't compare figures across the update.
- **The web terminal now requires signing in.** Set a username and password in Settings → Station first.
- **The voice filter now covers the whole recording.** If you use it, more recordings will be discarded. They are deleted for good unless you turn that option off.
- **If you saved your own audio or detection profiles**, the update may be refused. Don't force it, as that erases them. Run this on the Pi, then update again:

  ```bash
  cd ~/birdash && mkdir -p config/local
  cp config/audio_profiles.json config/detection-profiles.json config/local/
  git checkout -- config/audio_profiles.json config/detection-profiles.json
  ```

### Security

Earlier versions gave anyone on the local network access to the web terminal, and returned saved passwords and keys through the settings API. Both are fixed. **If other people use your network, renew your eBird key, MQTT password and notification tokens after updating.**

Requests sent by other websites are now refused, and `public-read` mode works again.

### Detection — one song, one detection

- Successive windows of the same species are merged into one detection, keeping the best score. Adjust this in Settings → Detection.
- The per-species limit is kept separately for each model, and no longer hides valid Perch detections.
- The dog filter also covers the whole recording, instead of the first 3 seconds.
- The geographic filter uses BirdNET's own calendar. It could be several weeks off in autumn.
- Wrens, jackdaws and other species that eBird names differently are no longer filtered out or reported as rare.

### Also fixed

- Notifications no longer go silent after midnight, and favourite-species alerts work.
- Daily totals include the last minutes of the day.
- Detections you rejected are left out of statistics on every page.
- New installs use the station's real position, and the setup wizard's voice and dog filters take effect.
- Pages fit on a phone screen.

### Details

- The cooldown follows the time of the recording, and only starts once a detection is written.
- Merging uses a 15 s gap; −1 in `DETECTION_MERGE_GAP_SECONDS` restores one row per window.
- Line breaks in settings and recursive SQL are refused.
- The analysis waits for a position instead of using 0°/0°.
- The backlog alert watches the right folder, empty recordings are set aside, and the stability worker stops when its model is missing.
- User profiles live in `config/local/`, so they no longer block updates.
- New installs: merging and the cooldown are on (300 s, bypass 0.995), thresholds match the "Balancé" profile, SD cards keep 30 days of clips, and the web terminal is not started.

## [1.55.43] — 2026-05-17

### Added — counters and localized name preview on the Species page

Companion UI ship to 1.55.42 (which made the engine actually honor the
lists). The list editor was scientific-names-only — useful for power
users pasting from BirdNET-Pi configs, but opaque to anyone who didn't
already know that `Cygnus olor` was a mute swan or that
`Phylloscopus collybita` was a common chiffchaff.

* Inclusion / exclusion labels gain a live counter: "Include list (N)"
  / "Exclude list (M)". Updates as the user types in the textarea or
  pulls species in via the picker.
* Below each textarea, a read-only preview lists every parsed
  scientific name with its localized common name resolved from the
  station's own detection history (via the existing
  `/api/species-detected-summary` endpoint, loaded once per session
  via the new `loadSpeciesSummary` helper):

  ```
  Cygne tuberculé          Cygnus olor
  Pie bavarde              Pica pica
  (jamais détectée ici)    Foobaria notarealus
  ```

  Lines that don't resolve (e.g. a species the station has never
  recorded, or a typo) get an italic "(never detected here)" / "(jamais
  détectée ici)" placeholder so the user spots the issue.

* The textarea stays the source of truth — one `sci_name` per line —
  so the existing paste-from-spreadsheet workflow keeps working. The
  preview is purely informational.

i18n: 1 new key × 4 languages (`species_unknown_name`).

## [1.55.42] — 2026-05-17

### Fixed — engine now honors the Species inclusion / exclusion lists

The Settings → Species page has been writing
`include_species_list.txt` / `exclude_species_list.txt` next to the
engine config for a long time, but `engine.py` never read them. Same
dead-feature pattern as the dual-confirm settings before 1.55.37: the
UI promised filtering, the engine ignored it, every species detected
landed in the DB and got a clip extracted regardless of the user's
explicit "don't detect" / "only detect these" preferences.

Implemented:

* `_get_user_species_lists()` reads both files from `self.base_dir`
  (the directory holding `config.toml`), with mtime-based hot-reload —
  saving the lists in the dashboard takes effect on the next WAV
  without needing to restart the engine.
* `_analyze_with_model` calls it once per WAV (cached) and applies the
  filter on every prediction, right after the MData geographic filter
  and before the Perch eBird filter / det-dict build:
  - in `exclude` → drop, log `DROPPED by exclude list`, bump
    `species_excluded` quality counter
  - `include` non-empty AND not in it → drop, log
    `DROPPED — not in include list`, bump `species_not_in_include`
* Empty `include` = no whitelist (default "detect everything except
  exclude"). Both empty = no-op.

Verified live on bird: boot log shows `[species-lists] loaded:
include=0, exclude=1` after the test exclude of `Cygnus olor`.

7 unit tests in `engine/test_species_lists.py` cover empty state,
whitespace + dedup parsing, mtime hot-reload (picks up new file, picks
up edits, cache-hit when unchanged).

Quality dashboard gains two new counters.

### Hot-reload contract

User saves the list in Settings → Species → file mtime changes →
within one WAV cycle (15-45 s typically), the engine's cached sets
refresh. No engine restart needed.

## [1.55.41] — 2026-05-17

### Fixed — Save button stayed grey after editing Apprise URLs or alert thresholds

Follow-up audit to 1.55.40 covering every Settings tab. Same class of
bug surfaced on the Notifications tab:

* `appriseUrls` — the text input for Apprise notification URLs. Save
  button ignored any edit until the user touched another conf-tracked
  field elsewhere.
* `alertThresholds` — system-alert thresholds (CPU temp / disk / RAM /
  backlog / no-detection / sound) and the bird notification toggles
  (favorites, new-species, each-detection, daily digest). Same story:
  Save grey, no indicator.

Track both in `_snapshotSavedState` / `isDirty` and refresh their
snapshots inside `saveApprise` / `saveAlertThresholds` on success so
toggle-driven inline saves (e.g. `toggleAllApprise` → `saveApprise`,
`saveNotifSettings` → `saveAlertThresholds`) don't leave `isDirty`
stuck `true` after a clean persist.

### Audit summary

Verified the Save bar covers what it claims for every tab:

| Tab | State | saveAll | isDirty | Status |
|--|--|--|--|--|
| detection | `conf.*` + profiles | ✓ + dedicated | ✓ + n/a | OK |
| audio | `audioConf`, `agConf`, boost | ✓ / per-click | ✓ / n/a | OK |
| notif | `conf.NOTIFY_*`, MQTT, BW | ✓ | ✓ | OK |
| notif | `appriseUrls`, `alertThresholds` | ✓ | ✓ this ship | OK |
| station | `conf.*` + auth creds | ✓ + dedicated | ✓ + n/a | OK |
| species | include/exclude lists | ✓ | ✓ 1.55.40 | OK |
| backup | `bkp` config | dedicated Save | n/a *by design* | OK |
| external-display | TFT | dedicated Save | n/a *by design* | OK |
| services / database / terminal | n/a | — | — | OK |

Backup and TFT keep tab-local Save buttons because they have their own
multi-step ergonomics (destinations, schedules, install flow) that
don't compose well with the global form. Boost is per-click. Auth
creds and detection profile save-as are explicit actions. Everything
else now goes through one button that tells the truth about pending
changes.

## [1.55.40] — 2026-05-17

### Fixed — Save button stayed grey after editing species lists

`isDirty` only tracked `conf`, `audioConf`, and `agConf`. The include /
exclude species textareas (and now the picker, which writes into them)
were ignored entirely — so the user could rewrite the whole exclusion
list, the global Save button kept the disabled grey state, hiding the
unsaved change. The species lists still made it to disk on the next
unrelated edit (because `saveAll` always re-POSTs them) but the UX was
backwards.

Track `includeList` and `excludeList` snapshots in `_snapshotSavedState`,
compare them in the `isDirty` computed. The Save button now lights up
the moment any textarea or picker action touches a species list.

### Removed — dead `saveSpeciesLists` helper

A standalone `saveSpeciesLists` function was defined and exported but
never bound to any UI element — the save bar uses `saveAll` which
already handles species lists in its parallel POST batch. Dropped the
helper and its `savingLists` ref to keep the setup state honest.

## [1.55.39] — 2026-05-17

### Added — multi-select species picker for inclusion / exclusion lists

The inclusion / exclusion species lists were two textareas requiring the
user to type or paste scientific names. Adding nuisance species (Homo
sapiens, dog, traffic-classified-as-bird) meant looking up
`Sci_Name` by hand or copy-pasting from detection logs.

New "Add detected species…" button at the top of Settings → Species
opens a modal that lists every species ever detected on the station,
sorted by total detection count descending — so the loudest false
positives float to the top:

* Sortable list of `{sci_name, com_name, total_count}` from
  `species_stats`, with a small `incl. / excl.` chip on rows already in
  one of the lists.
* Live search filters both common and scientific names.
* Filter dropdown: All / Not yet listed / Already included / Already excluded.
* Multi-select with checkboxes; "Select visible" / "Clear" helpers.
* Two CTAs — `→ Include` and `→ Exclude` — that append the selection
  to the matching textarea (deduplicated, preserving original order).
* Modal stays open after each batch with a toast confirming the count
  added, so the user can do several include/exclude lots without
  re-opening.
* The textareas remain the source of truth and remain editable; the
  picker only writes to them. User still clicks the global Save button
  to persist into the BirdNET-Pi list files.

Server: new `GET /api/species-detected-summary` endpoint reading
`species_stats` directly (no taxonomy join) — fast enough that the
picker opens in tens of milliseconds even with 500+ species. Cached
60 s.

i18n: 19 new keys × 4 languages for the modal copy and toasts.

## [1.55.38] — 2026-05-17

### Changed — detection profiles are now model-context aware

The pre-1.55.38 profile shape was a flat 9-key blob applied identically
regardless of model topology. So loading "Balancé" on a Pi 3 running
BirdNET-only still wrote `PERCH_CONFIDENCE=0.25` and
`DUAL_CONFIRM_ENABLED=1` to `birdnet.conf` — settings that did nothing
on that host but polluted future runs if Perch was ever turned on.

The new shape lives in four sections:

* `shared` — `SENSITIVITY`, `SF_THRESH` (always applied).
* `birdnet` — `BIRDNET_CONFIDENCE`, `OVERLAP` (applied only in BirdNET-only).
* `perch` — `PERCH_CONFIDENCE`, `PERCH_MIN_MARGIN` (applied only in Perch-only).
* `dual` — the same per-model confidences AND the three dual-confirm
  keys; applied only when both models are loaded with dual enabled.

Keys can legitimately appear in two sections — `BIRDNET_CONFIDENCE` in
`birdnet` (single-model) and `dual` (cross-confirmed) can have different
values because the user typically wants a stricter threshold when Perch
isn't there to catch what BirdNET misses.

#### Apply rule

`applyDetectionProfile(id)` reads the current `MODEL` / `SECONDARY_MODEL`
/ `DUAL_MODEL_ENABLED` from the form, decides BirdNET-only / Perch-only
/ dual, then fills `shared` + the matching section. Keys defined for
other sections are silently skipped — the UI surfaces a status line like
"Profile loaded — 5 applied (dual mode) — 4 skipped (other modes) —
click Save to persist".

#### New built-in defaults

| | Permissif | Balancé | Rigoureux |
|--|--|--|--|
| `shared.SENSITIVITY` | 1.4 | 1.25 | 1.0 |
| `shared.SF_THRESH` | 0.01 | 0.03 | 0.05 |
| `birdnet.BIRDNET_CONFIDENCE` | 0.45 | 0.65 | 0.80 |
| `birdnet.OVERLAP` | 0.5 | 0.5 | 0.25 |
| `perch.PERCH_CONFIDENCE` | 0.35 | 0.55 | 0.75 |
| `perch.PERCH_MIN_MARGIN` | 0.05 | 0.10 | 0.15 |
| `dual.BIRDNET_CONFIDENCE` | 0.50 | 0.65 | 0.80 |
| `dual.PERCH_CONFIDENCE` | 0.15 | 0.25 | 0.40 |
| `dual.PERCH_MIN_MARGIN` | 0.05 | 0.10 | 0.15 |
| `dual.PERCH_STANDALONE_CONFIDENCE` | 0.75 | 0.85 | 0.95 |
| `dual.BIRDNET_ECHO_CONFIDENCE` | 0.10 | 0.15 | 0.25 |

Perch-only thresholds are intentionally higher than their `dual`
counterparts (e.g. 0.55 vs 0.25 in Balancé) because Perch on its own
lacks the BirdNET safety net.

#### Backward compatibility

The server accepts both shapes on POST: flat-shape clients during the
rolling upgrade auto-migrate (SENSITIVITY/SF_THRESH → `shared`, OVERLAP
→ `birdnet`, everything else → `dual`). Existing flat-stored profiles
on disk migrate in memory on every read so the client always sees the
sectioned shape. The first explicit save rewrites the file in the new
shape.

#### Help tooltips

Every detection-tuning slider's help modal now opens with a small
"Applies to" chip naming which model the parameter affects — e.g.
"BirdNET only — Perch uses fixed 5 s chunks" for `OVERLAP`,
"BirdNET (sigmoid) + Perch (softmax temperature)" for `SENSITIVITY`,
"Dual mode only (BirdNET + Perch)" for the three cross-confirm keys.
The chip lives in a new `HELP_SCOPE` table (one row per language)
rather than as a field on every HELP entry, so it doesn't bloat the
4 × 30-key body texts.

i18n: 6 new keys × 4 languages for the apply message + scope label.

E2E test coverage extended: list shape, sectioned save+apply+delete,
flat back-compat migration, wrong-section rejection.

## [1.55.37] — 2026-05-17

### Added — dual-model cross-confirmation actually applied by the engine

`DUAL_CONFIRM_ENABLED`, `PERCH_STANDALONE_CONFIDENCE`, and
`BIRDNET_ECHO_CONFIDENCE` have been in the UI and `birdnet.conf` validator
for a long time, but the engine never read them. The three sliders did
nothing. Settings → Detection promised a feature that wasn't implemented.

This ships the engine logic that matches what the README and the
settings UI describe:

* `_overlay_birdnet_conf` now maps the three keys onto the runtime
  `[detection]` dict.
* `_dual_confirm_active()` gates the whole feature on the supported
  topology — DUAL_CONFIRM_ENABLED=1 AND BirdNET primary AND Perch
  secondary. Other topologies (Perch primary, no secondary, BirdNET
  secondary…) silently disable dual-confirm and log a single warning at
  boot so the user knows their slider has no effect on this host.
* When active, BirdNET inference runs with an effective threshold of
  `min(BIRDNET_CONFIDENCE, BIRDNET_ECHO_CONFIDENCE)`. Detections above
  `BIRDNET_CONFIDENCE` go to the DB as before; the sub-confidence ones
  are flagged `_echo_only=True` and travel with the WAV through the
  secondary queue as echo candidates only — never written, never reach
  post-processing.
* The secondary queue item gains a 7th element `primary_dets` carrying
  the full BirdNET list (DB + echo pool) for that exact WAV. The
  list is per-file: never stored on `self`, no cross-WAV leakage.
* In `_analyze_with_model` for the Perch secondary run, each candidate
  with `confidence < PERCH_STANDALONE_CONFIDENCE` is checked against
  `primary_dets`: same `Sci_Name`, half-open temporal overlap, BirdNET
  conf ≥ `BIRDNET_ECHO_CONFIDENCE`. Candidates with a matching echo are
  accepted (`perch_confirmed_by_birdnet`); those without are dropped
  silently (`perch_rejected_no_echo`). Candidates at or above the
  standalone threshold pass straight through (`perch_standalone_accept`).
* Three new quality counters (`perch_standalone_accept`,
  `perch_confirmed_by_birdnet`, `perch_rejected_no_echo`) flow into
  the existing `quality_events` table so the feature is auditable.
* Per-decision INFO log: every Perch candidate now produces one line
  with the outcome and reason — `ACCEPTED standalone`, `CONFIRMED by
  BirdNET (echo 0.18, overlap 1.2s)`, `REJECTED no_echo (BirdNET top
  0.12 < echo 0.15)`, etc.

11 unit tests covering: standalone acceptance, exact/partial overlap
confirmation, strongest echo wins, rejection on no candidate / below
echo / no overlap / touching intervals (half-open semantics), strict
sci-name matching (no com-name fallbacks), low-echo independence from
BirdNET confidence.

### Operational note

Hosts with `DUAL_CONFIRM_ENABLED=1` and the supported topology will see
Perch detection counts drop after this update — that's the feature
working. Low-confidence Perch detections that previously went straight
to the DB now need a BirdNET echo to be accepted. Tune
`PERCH_STANDALONE_CONFIDENCE` and `BIRDNET_ECHO_CONFIDENCE` in
Settings → Detection if the resulting recall is too tight; the per-
decision logs make tuning auditable.

### Deferred to a follow-up ship

* Profile schema refactor to `{shared, birdnet, perch, dual}` sections
  so a profile only applies model-relevant keys, with a "X applied /
  Y skipped (mode-irrelevant)" UI message at load time.
* Per-(profile, model-mode) default values for the three builtins.
* Tooltip enrichment naming which model each parameter affects.

These are next-ship items because the priority was making the existing
promise true before reshaping how profiles deliver it.

## [1.55.36] — 2026-05-17

### Fixed — purge remaining `/home/bjorn/...` vestiges across the codebase

Companion sweep after the bbox/stability DB-path fix in 1.55.35. Same
class of bug (hardcoded paths that happened to match the author's dev
machine layout), found and fixed wherever they leaked into runtime
code:

* `engine/bbox.py` — `TAXONOMY_CSV` derived from `__file__` (was
  `/home/bjorn/birdash/config/ebird-taxonomy.csv`).
* `engine/stability.py` — `CLIPS_ROOT` uses `Path.home()`, the two
  `cfg_path` literals and the `models_dir` fallback now derive from
  `__file__` (sibling to the module).
* `scripts/backup-window-start.sh` & `backup-window-stop.sh` — use
  `${BIRDASH_DIR:-$HOME/birdash}`. These run from cron at fixed times,
  so the leak silently broke nightly backup pause/resume on any
  non-`bjorn` host.
* `scripts/cleanup_throttle.py` — default paths derived from
  `Path.home()`; legacy `BirdNET-Pi/scripts/birds.db` is preferred when
  it exists.
* `scripts/refinement/{migrate_phase1a,migrate_phase2,phase0_eval,backfill_bbox}.py`
  — same legacy-first probe; usage docstrings reference `~/birdash/engine/venv`
  instead of `/home/bjorn/birdengine/venv`.
* `scripts/tft-install.sh` — final fallback uses `$(whoami)` instead of
  literal `bjorn`.
* `server/routes/sound-level.js`, `server/routes/backup.js`,
  `server/lib/metrics.js` — `os.homedir()` instead of
  `process.env.HOME || '/home/bjorn'`.
* `tft-display/birdash-tft.service` — placeholder `BIRDASH_HOME` instead
  of `/home/bjorn` (the line gets rewritten by `tft-install.sh` anyway,
  but the source no longer misleads readers).

## [1.55.35] — 2026-05-17

### Fixed — bbox & stability sub-modules ignored the configured DB path

`engine/bbox.py` and `engine/stability.py` both hardcoded
`/home/bjorn/BirdNET-Pi/scripts/birds.db` at module load. On legacy
installs upgraded from BirdNET-Pi this happened to be the active DB,
so the bug was invisible. On fresh installs (where the canonical DB
sits at `~/birdash/data/birds.db` per `engine/config.toml.example`),
every bbox write logged `[bbox] unexpected error for ...mp3: unable to
open database file` and every stability worker poll missed its target.
On mickey it spammed once per detection (~one log line every 7s).

Add `db.resolve_db_path()` that reads `[output] local_db` from
`engine/config.toml` (the same source `engine.py` boots from) and falls
back to `$BIRDASH_DB` env / `~/BirdNET-Pi/scripts/birds.db` legacy /
`~/birdash/data/birds.db` fresh-install in that order. bbox.py and
stability.py now resolve through this helper at import time.

## [1.55.34] — 2026-05-17

### Fixed — sudo-check polled once per session instead of once per page load

`fetchSudoStatus()` ran on every Vue mount, which means every page
navigation triggered another `GET /api/system/sudo-check`. On a healthy
install that's just wasted round-trips; during a bootstrap window
(new client JS served by Caddy but the Node process still on old code
that doesn't have the route), every page navigation logged a 404 in
the browser console.

Cache the healthy outcome in `sessionStorage` — once we know sudo is
OK (or the endpoint is unavailable), we skip the fetch for the rest of
the session. Broken installs keep polling so the banner reflects
reality if the user fixes things in another tab.

## [1.55.33] — 2026-05-17

### Added — in-app passwordless-sudo bootstrap (self-heal for fresh installs)

1.55.32 made `install.sh` configure passwordless sudo so future installs
don't hit the broken-update problem. But anyone whose install is already
in the bad state (NOPASSWD missing, in-app updates broken) couldn't
recover without SSHing in and typing a one-liner — which is exactly the
kind of friction that makes users give up.

This release adds a self-heal path that lives entirely in the UI:

- New endpoint `GET /api/system/sudo-check` returns `{ ok, user }` —
  the UI polls it on load and shows an amber banner if `ok=false`.
- New endpoint `POST /api/system/configure-sudo` accepts `{ password }`,
  stages the sudoers content in a temp file with mode 0600, and runs
  `sudo -S install -m 0440 -o root -g root <tmp> /etc/sudoers.d/010_pi-nopasswd`.
  The password lives only on the spawned process's stdin — never on
  argv, never logged, never on disk. Uses `install(1)` (not `tee`) so
  if `sudo -S` decides not to consume the password (e.g. NOPASSWD is
  already in effect through some other path), the password can't leak
  into the destination file. The endpoint is idempotent: if sudo
  already works without password, it returns `{ ok: true, alreadyConfigured: true }`
  without touching anything.
- New banner + modal in the shell. Banner reuses the existing
  `.update-banner` skeleton in an amber-toned variant so it reads as
  "attention, not urgent" rather than competing with the red
  "new version" banner.

i18n: 10 new keys for the banner + modal copy in fr/en/de/nl.

UX path on a broken install now: open the dashboard → banner shows →
click "Configure" → type password once → modal closes → next in-app
update works end-to-end. No terminal, no scary commands.

## [1.55.32] — 2026-05-17

### Fixed — in-app updates silently fail when passwordless sudo is missing

If `bjorn ALL=(ALL) NOPASSWD: ALL` isn't in `/etc/sudoers.d/` (e.g.
the Raspberry Pi Imager "passwordless sudo" box wasn't ticked), the
in-app updater — which runs without a TTY — blocks on every `sudo`
call. The Caddy migrations (009/010/011) fail, the final
`systemctl restart birdash` fails, and the user keeps seeing the
"new version available" banner because the new code is pulled but
the service was never restarted to load it.

Two preventive fixes:

1. `install.sh` now runs a pre-flight check before step 1. If sudo
   requires a password, it offers (interactive) or auto-writes
   (non-interactive, e.g. bootstrap.sh) `/etc/sudoers.d/010_pi-nopasswd`
   with the same content the Pi Imager option would have set.
2. `scripts/update.sh` checks `sudo -n true` first and bails with a
   clear actionable error pointing at the one-liner fix, rather than
   letting individual migrations fail one by one.

README (en/fr/de/nl) gains a new "Prerequisite: passwordless sudo"
section under Installation explaining the requirement and providing
the manual one-liner for users who don't want the installer to do it.

Recovery on an already-broken install:

```bash
echo "$(whoami) ALL=(ALL) NOPASSWD: ALL" | sudo tee /etc/sudoers.d/010_pi-nopasswd
sudo chmod 0440 /etc/sudoers.d/010_pi-nopasswd
# then click "Force update" in the UI
```

## [1.55.31] — 2026-05-17

### Fixed — number glued to label in dawn-chorus card & today filter pills

Vue 3's default template compiler condenses leading/trailing whitespace
inside an element's content. Five spots wrapped the unit label in a
`<span>` and put the separator space *inside* that span — so it
silently disappeared at render. Rendered "16espèces détectées",
"Nouvelles3", etc.

Fix: move the space outside the wrapping `<span>` (between the
preceding mustache and the opening tag, which Vue does preserve).

Affected: `overview.html` (dawn chorus card), `today.html` (4 filter
pills: new / rare / review / strong).

## [1.55.30] — 2026-05-16

### Fixed — fresh installs missing `count_07` on `daily/monthly/species_stats`

`server/lib/aggregates.js:createTables` builds the four aggregate
tables on first server start. Migration `004` added a `count_07`
column to `daily_stats`, `monthly_stats`, `species_stats` (and
`hourly_stats`, which kept the column in `createTables` correctly).
The other three CREATE TABLE statements were never updated, so a
fresh install — which doesn't run migrations — got the OLD schema,
then immediately hit
`Aggregate refresh error: table daily_stats has no column named count_07`
on the first refresh cycle. Knock-on: `/api/whats-new` 500s on
`species_of_month`.

Fix: add `count_07 INTEGER DEFAULT 0` to the three CREATE TABLE
statements so fresh installs match the post-migration schema.
Existing installs are already covered by migration `004` running on
the next `update.sh` pass.

Recovery for any install that already hit this (mickey):

```bash
bash ~/birdash/scripts/migrations/004-daily-stats-filtered-count.sh
sudo systemctl restart birdash
```

That ALTERs the columns in and triggers an aggregates rebuild on the
next start (via the `.rebuild-aggregates` sentinel).

## [1.55.29] — 2026-05-16

### Fixed — header dropdowns (theme / lang / bell) clipped behind nav

Follow-up to 1.55.24. Lifting both `.app-header` and `.app-nav` to
`z-index: 20` fixed `.nav-dropdown`'s clipping by `.app-main`, but
left the header's own popovers (`.hdr-menu` theme picker, language
picker, `.bell-panel` notifications) clipped by `.app-nav` instead —
those panels open downward past the header bottom edge, and `.app-nav`
(same z-index, later in DOM) painted on top.

Header stacking context must sit above the nav's, so `.app-header`
goes to `z-index: 30` while `.app-nav` stays at 20.

## [1.55.28] — 2026-05-16

### Fixed — misleading install warnings

Two stale warnings in `install.sh` that contradicted the rest of the
script:

- Step 7 emitted "BirdNET V2.4 not installed yet" and "l18n labels
  not found" — pointing at `kahst/BirdNET-Analyzer` (old fork) — even
  though step 11 was about to install both. Removed; step 11 has its
  own (now-correct) messaging.
- Step 9 used `systemctl reload caddy` to pick up the new Caddyfile,
  which hits the known Caddy 2.6.2 PKI panic on every reload and
  prints "Caddy reload failed". Switched to `restart` (already the
  pattern used by the in-app HTTPS toggle for the same reason).

## [1.55.27] — 2026-05-16

### Fixed — BirdNET species-label translations: 0/40 downloaded (upstream path changed)

`download_birdnet.sh` fetches the translated species labels from
`birdnet-team/BirdNET-Analyzer`. The script targeted `main` —
`labels/V2.4/BirdNET_GLOBAL_6K_V2.4_Labels_{lang}.txt`. Upstream
removed that directory from `main` (post-v2.0 they delegate to a
separate `birdnet` PyPI package), so every fetch 404'd. Result:
species shown only by scientific name in any non-default UI language.

Fix: pin to tag `v1.5.1` (Dec 2024), the last release that still ships
`labels/V2.4/`. Labels themselves are V2.4-model-specific and don't
change between Analyzer releases, so the pin is content-stable.

Also corrected the language list to match what `v1.5.1` actually
contains (dropped `ca`, `en_us`, `et`, `gl`, `lv`, `pt`; added `in`,
`ml`, fixed `pt_br` → `pt_BR`, `pt` → `pt_PT`). The legacy ISO code
`in` is normalized to modern `id` on disk, and all output filenames
are lowercased so engine lookups don't break on case-sensitive paths.

## [1.55.26] — 2026-05-16

### Fixed — BirdNET download spuriously reported as failed on fresh install

`download_birdnet.sh` copies the bundled real-FP16 model from
`engine/models/` into the runtime models dir to give users selecting
"FP16" actual FP16 inference instead of an FP32 symlink. The script
assumed those were two separate directories — but in the standard
bootstrap layout (`MODELS_DIR=engine/models/`) they're the same path.
`cp` refused (`'... are the same file'`), `set -e` killed the rest of
the script, and the l18n labels never downloaded. install.sh logged
"BirdNET download failed" even though FP32 / MData / Labels.txt were
already in place.

Fix: `-ef` (same-inode) test before the copy. If source and dest are
the same file, log it and move on. Re-run safe.

To recover on mickey (after pulling this): rerun the BirdNET fetch
from the dashboard (Settings → Detection → Download BirdNET) or
`bash engine/download_birdnet.sh engine/models/` from the shell.

## [1.55.25] — 2026-05-16

### Fixed — birdengine crash-loop on fresh install (Perch label naming mismatch)

Mickey crash-looped 95 times in 20 minutes after a fresh bootstrap
install. `engine/models.py` opens
`{model_name}_Labels.txt` and `Perch_v2_bird_indices.json`, but the
HuggingFace Perch release ships `labels.txt` and `bird_indices.json`
(shared content across all Perch variants), and `install.sh` was
downloading them under the HF names without bridging. Result:
`FileNotFoundError` in `BirdEngine.__init__`, immediate exit,
`Restart=on-failure` re-attempts every 10 s indefinitely.

Three coordinated changes so this never bites again:

- **`install.sh` step 7** — after the Perch downloads, create symlinks
  for each variant: `{variant}_Labels.txt` → `labels.txt` and
  `Perch_v2_bird_indices.json` → `bird_indices.json`. Single physical
  file on disk, multiple names; survives re-downloads.
- **`engine/models.py`** — fallback path in `load_labels()` (try
  `labels.txt` if `{name}_Labels.txt` is absent) and a third fallback
  in the bird-indices block (`bird_indices.json`). Covers installs
  that predate the symlinking step and any non-bootstrap deployment.
- **Fail-fast on missing models** — `engine/engine.py main()` catches
  `FileNotFoundError` from `BirdEngine.__init__`, logs a clear
  one-liner pointing at the file path + remediation, and exits 78
  (EX_CONFIG). `engine/birdengine.service` adds
  `RestartPreventExitStatus=78` so systemd doesn't loop on a
  configuration problem a human has to fix.

## [1.55.24] — 2026-05-16

### Fixed — nav dropdown clipped behind the page content

Regression introduced by 1.55.22's View Transitions opt-in.
`view-transition-name` on `.app-header` and `.app-nav` creates a new
stacking context per the View Transitions spec, which trapped the
`z-index: 100` on `.nav-dropdown` and `.hdr-dropdown` inside their
parent. The `.app-main` sibling (no z-index, later in DOM order) then
painted on top, so opening a section dropdown showed page widgets
poking through.

Fix: keep the named transitions (still want the cross-fade) but lift
the header + nav stacking contexts above the main with
`position: relative; z-index: 20`. Now the dropdowns float over the
page as expected without losing the smooth transition.

## [1.55.23] — 2026-05-16

### Fixed — first-run wizard didn't auto-launch + offered no way to start the engine

Two gaps in the fresh-install path, surfaced after reflashing a Pi:

- **Auto-launch hook was overview-only.** `index.html` redirects to
  `today.html` on load, but the `BIRDASH.checkSetupStatus()` →
  `openSetupWizard()` call only existed inside `overview.html`'s
  `onMounted`. Result: fresh installs never saw the modal until the
  user manually navigated to overview or hit the Settings button. The
  hook is now wired inside `bird-setup-wizard.js` itself (every page
  loads the script, and the `<setup-wizard>` tag lives in the shared
  shell), so it fires from whichever page the user lands on. The
  existing `sessionStorage('birdash_wizard_dismissed')` guard prevents
  re-pops within a session.
- **No engine-start CTA on completion.** Once the wizard wrote
  `birdnet.conf` / `audio_config.json`, the recap screen just said
  "you can close this wizard" — but on a fresh install neither
  `birdengine` nor `birdengine-recording` was running, so the user
  ended up with a configured-but-idle station. The recap now shows a
  primary "Démarrer la détection" button (focused, with a "Plus tard"
  ghost button) that POSTs `/api/services/restart` for both units in
  sequence and reports `started` / `partial` / `failed` inline with a
  retry. The user keeps the choice — auto-start was rejected because
  the wizard sometimes runs before the USB mic is plugged in.

### Changed — service-worker precache picks up `bird-setup-wizard.js`

The wizard script was previously fetched lazy per-page. Pre-caching it
keeps the auto-launch decision instant on subsequent loads.

## [1.55.22] — 2026-05-16

### Changed — header feels persistent between page navigations

Two complementary tweaks so the header no longer reads as
"flashing/reloading" when the user navigates between pages, without
the cost of a full SPA refactor.

- **Cross-document View Transitions API**: opted in globally via
  `@view-transition { navigation: auto }` in `bird-styles.css`, with
  named transitions `birdash-header` and `birdash-nav` on `.app-header`
  / `.app-nav`. Chromium and Safari now cross-fade the header in place
  on navigation instead of doing a hard repaint. Firefox is a no-op
  (graceful degradation).
- **sessionStorage cache for shell-driving APIs**: new
  `_ssApply(url, applyFn, ttl)` helper does stale-while-revalidate
  against sessionStorage. Wrapped the 5 endpoints whose results
  paint the header: `/api/settings` (site name/brand/coords, 5 min
  TTL), `/api/update-status` (app version), `/api/bug-report/status`,
  `/api/birdweather/status`, and `/api/auth/status` (30 s TTL — short
  enough that a fresh login from another tab is visible quickly).
  Cached payloads apply synchronously; the network fetch still fires
  in background to refresh. Cache dies with the tab — no quota
  pressure, no eviction logic.

## [1.55.21] — 2026-05-16

### Fixed — phenology page slow on common species

All seven phenology queries filtered the year via
`strftime('%Y', Date) = ?`, which is non-sargable: SQLite can't use
`idx_date_com (Date, Com_Name)` when `Date` is wrapped in a function,
so every visit did a full scan of the species' history. On a common
species like Sylvia atricapilla (Fauvette à tête noire, ~10k rows on
the production Pi) this added ~700 ms before the first paint.

Rewrote the year filter as a half-open range
(`Date >= 'YYYY-01-01' AND Date < '(YYYY+1)-01-01'`) in all seven
queries. The week-zoom queries keep the `strftime('%W', …)` filter
on top, but the planner now reaches the week predicate against a
small index-bounded slice instead of the full per-species history.

## [1.55.20] — 2026-05-16

### Added — frequency ranges for the 4 European flycatchers

`SPECIES_FREQ_RANGES` had no Muscicapidae entries, so Muscicapa striata
(Gobemouche gris) showed no expected-band overlay on its spectrogram.
Added Muscicapa striata (4–9 kHz, narrowest of the family — high-pitched
"tsee") and the three Ficedula species (hypoleuca, albicollis, parva)
in a new "Flycatchers" section, between warblers and finches.

## [1.55.19] — 2026-05-16

### Added — expected frequency band overlay in spectrogram modal

The "bande attendue" green dashed band (driven by
`BIRDASH_UTILS.SPECIES_FREQ_RANGES[sci]`) was only rendered on the
inline spectrogram in `today.html`. Ported the exact same overlay
to the full-size modal so users get the species frequency context
when they expand a clip. Shares the `birdash_freq_overlay`
localStorage flag with today.html — toggling in either place sticks.
Eye-icon button top-right of the canvas, hidden when no range is
known for the species.

## [1.55.18] — 2026-05-15

### Added — dedicated spectrogram button on purge rows

Each row in `purge.html` already let you click the thumbnail to open
the shared spectrogram modal, but the affordance was unclear and the
"missing spectro" state had no way in. Added a `maximize-2` icon
button next to the trash/restore action — same pattern as `review.html`'s
per-row spectro button. Only renders when `r.File_Name` is set so we
don't surface a dead button on rows that have no audio file at all.

## [1.55.17] — 2026-05-15

### Fixed — update/rollback never leave the UI stuck on "Restarting"

On the canary (mickey, 1.55.14 → 1.55.16), the update applied cleanly
through pull + migrations + restart, but the final `git rev-parse
--short HEAD` + `git log -1 --format=%s` at the summary stage returned
"Needed a single revision" / HEAD reported as ambiguous. Under `set -e`,
the script aborted before writing the terminal `done` state, leaving
the UI polling "Restarting birdengine" until the 10-minute stale
timeout flipped it to `failed`. Root cause of the transient git
breakage is still unclear (nothing in birdash/birdengine startup
touches `.git`), but the fix is independent: we no longer need
post-restart git introspection.

- Capture `NEW_SHORT` / `NEW_SUBJECT` immediately after the pull,
  using `$NEW_HEAD` as the source of truth (it's what we just
  fast-forwarded to). No re-derivation from `HEAD` once we cross the
  service-restart boundary.
- Belt-and-braces EXIT trap in both `update.sh` and `rollback.sh`:
  if the script exits without having written a `done` or `failed`
  state (set -e abort, signal, unexpected sub-step failure), the trap
  writes a generic `failed` so the UI never gets stuck again.

## [1.55.16] — 2026-05-15

### Added — Playwright testids for nav, review actions, species cards

First pass of the test-selector audit (P0 partial): stable `data-testid`
hooks on the highest-impact interactive elements.

- **Header nav** — every desktop and drawer nav button gets
  `data-testid="nav-{id}"` (driven by `bird-config.js` keys, e.g.
  `nav-today`, `nav-review`, `nav-species`). Section toggles get
  `data-testid="nav-section-{slug}"` (`home`, `realtime`, `history`, …).
- **Review actions** — per-row verdict buttons get
  `data-testid="review-action-{confirm|doubtful|reject}"`, bulk variants
  get `data-testid="review-bulk-{confirm|doubtful|reject}"`. The
  select-all button and the per-row checkbox get
  `data-testid="review-select-all"` / `review-select-row`.
- **Species cards** — every card-style species link on `today`,
  `favorites`, and `dashboard` gets `data-testid="species-card"` plus
  `data-species="<sci_name>"` for targeted filtering.

Deferred: `settings.html` (10 lazy-loaded tab templates, ~138 fields)
and the `live` spectrogram + audio control inventory, both meaningful
chunks that warrant their own pass.

## [1.55.15] — 2026-05-15

### Added — in-app HTTPS toggle (Phase 1: backend)

New `/api/security/https` endpoint reads and writes the marker-delimited
`# BIRDASH-MANAGED:HTTPS-MODE` block in `/etc/caddy/Caddyfile`, so the
non-technical owner can enable or disable the HTTP→HTTPS redirect from
the future Settings → Sécurité page without touching a shell. The write
flow is `caddy validate` (on a temp file) → `sudo cp` → deferred
`sudo systemctl restart caddy` after the POST response has flushed.
Restart (not reload) sidesteps a Caddy 2.6.2 PKI context-cleanup panic
that fires when the `:80` block flips between `redir https://…` and
`import birdash_site`. Endpoint is added to `SENSITIVE_GET` so it stays
gated in `public-read` mode. UI (Phase 3) and root-CA download (Phase 2)
come next.

## [1.55.14] — 2026-05-14

### Changed — root + 404 fallback both land on today.html

`index.html` redirected to `overview.html`, and unknown paths under
`/birds/*` returned a bare Caddy 404. Updated `index.html` to point
at `today.html` so an explicit hit on `/birds/` lands on the daily
view instead of the slower overview. The companion change lives in
the Caddy config (out of repo): `redir / /birds/today.html permanent`
and `try_files {path} /today.html` inside `handle @birds`, so any
mistyped or removed page also falls back to today instead of 404-ing.

## [1.55.13] — 2026-05-13

### Changed — throttle bypass slider step 0.01 → 0.005

The noisy-species throttle bypass threshold (Settings → Détection)
already controlled which detections skip the cooldown. Audit showed
76% of Fauvette à tête noire detections crossed the previous 0.99
bypass, leaving the cooldown idle on the dominant species. Tightened
runtime value to 0.995 (cuts bypass on top species by ~52% measured
over 7 days) and widened the slider to step 0.005 so the new value
can be displayed and edited from the UI. The toFixed precision moved
from 2 to 3 decimals to match.

This is a config-level change — no engine restart needed.
`_should_throttle()` re-reads birdnet.conf on each call.

## [1.55.12] — 2026-05-13

### Changed — agreement bin width 3s → 5s (matches Perch chunk stride)

The model-agreement metric grouped detections into 3-second bins, but
the secondary engine's chunk stride is 4.5 s (`chunk_duration=5`,
`overlap=0.5`). A 3 s bin forced a near-perfect time alignment that the
engine literally cannot produce — depressing the agreement rate by
~50% relative on a structurally meaningless axis. Widened the bin to
5 s in `modelAgreement()` and the same-bin partner lookup of
`/api/quality/random-sample`.

Measured 7-day improvement at the bin level (% BirdNET-paired with
Perch): 1s=4.8% → 3s=10.5% → 5s=15.5% → 10s=19.9%. 5 s is the natural
break-point matching Perch's cadence; widening further mostly catches
unrelated calls in the same time window.

This does **not** raise the per-species agreement percentages by
much — those are bounded by the BirdNET/Perch volume ratio (currently
1:21), which is the next structural lever (`BIRDNET_CONFIDENCE=0.8`
keeps BirdNET 20× quieter than Perch). C1 fixes a stride/bin mismatch;
C2 (threshold tuning, deferred until calibration baseline data exists)
addresses the volume asymmetry that bounds the metric.

## [1.55.11] — 2026-05-13

### Added — calibration mode in review.html + baseline quality card

The cockpit's `% confirmed / rejected` reflects review choice, not
detection quality — users only open detections they suspect, so the
ratio is structurally biased toward rejection. Visit
`/review?mode=calibration` to review a uniform-random sample of 500
detections over the last 30 days instead of the suspicion queue.
Validations made in this mode are tagged `notes='calibration'`.

Quality.html now shows a "Baseline qualité" card that aggregates only
the calibration-tagged validations — an unbiased measurement of model
quality. Empty state links to `/review?mode=calibration` so the user
knows what to do next.

Backend changes:
- `/api/quality/random-sample?shape=review` returns the sample in
  the same shape as `/api/flagged-detections`, so review.html can
  consume it with a single fetch-URL swap.
- `/api/bulk-validate` accepts optional `notes` and UPSERTs (preserves
  any existing non-empty notes when the new payload omits notes).
- `/api/quality` adds a `baseline` block: `{reviewed, confirmed,
  doubtful, rejected, *_pct}` filtered on `notes='calibration'`.

## [1.55.10] — 2026-05-13

### Fixed — sensitivity split-brain between config.toml and birdnet.conf

The engine boots with `sensitivity` from `config.toml` (baked into the
TFLite model object), then each loop hot-reloads `birdnet.conf`
SENSITIVITY into the in-memory dict. When the two files disagree, the
running model uses the toml value but every detection's `Sens` DB
column gets stamped with the conf value. Net effect on a 7-day window:
85% of detections labelled Sens=1.0, 15% labelled Sens=1.3 — but
inference always ran at 1.3 (the toml boot value). Any analysis on the
Sens column was lying.

Fix:
- `_check_model_change` now rebuilds the model when `sensitivity` or
  `sf_thresh` changes (previously only when MODEL name changed).
- `birdnet.conf` overlay is applied at boot too, so the initial model
  creation uses the same values the hot-reload would have picked.
- Added `SF_THRESH` to the hot-reload set.
- Extracted `_overlay_birdnet_conf` helper (shared boot + loop path).
- Marked `config.toml [detection]` thresholds as boot-only fallback;
  `birdnet.conf` is now documented as the authoritative source.
- Aligned `birdnet.conf` SENSITIVITY=1.3, SF_THRESH=0.03 to match the
  values the running model has actually been using.

## [1.55.9] — 2026-05-13

### Added — `/api/quality/random-sample` for unbiased calibration audits

The cockpit's quality figures lean on the validations table, but humans
only ever review what they suspect — so the resulting "% rejected" is a
proxy for review choice, not detection quality. The new endpoint returns
N uniformly-random detections from the last `days` window, alongside the
same-3s-bin partner from the other engine (when present) and any
validation status. Use it to measure baseline quality independent of
review bias.

`GET /api/quality/random-sample?n=50&days=7&model=perch|birdnet`

n clamped to [1, 500], days to [1, 365]; garbage params fall back to
defaults rather than 500-ing. Sample of n=200 over 7 days takes ~250 ms
on Pi 4.

## [1.55.8] — 2026-05-13

### Fixed — `<strong>` tags showing as raw text on quality.html

The volume-change card on quality.html rendered its note via `{{ }}`,
which escapes HTML. The translation string contains `<strong>Proxy</strong>`
for emphasis, so users saw literal `<strong>` in the UI. Switched to
`v-html="safeHtml(...)"` to match the other note paragraphs on the
page. Safe because the value comes from the i18n files, never user
input.

## [1.55.7] — 2026-05-13

### Perf — weather analytics: 10-17 s → 0.04-0.4 s on Pi 4

Phase 3 of the weather.html cold-start audit. After Phase 1+2 fixed the
external API and added a 30-day date floor, the chart and heatmap were
still slow at first load. EXPLAIN QUERY PLAN revealed the planner was
picking the wrong join direction.

With `FROM active_detections d JOIN vdb.weather_hourly w ON ...`,
SQLite synthesised an `AUTOMATIC PARTIAL COVERING INDEX (hour=?)` on
the fly and scanned 23 k weather rows per detection — measured 17 s
for the heatmap on a 30-day window.

Flipping to `FROM vdb.weather_hourly w JOIN active_detections d ON ...`
makes the planner use the primary key `(date, hour)` on weather_hourly
and the composite expression index `idx_date_hour_conf` on detections.

Measured after the rewrite:
  heatmap cells (30 d):         349 ms  (was 17 s)
  match-summary (30 d):          42 ms  (was 32-67 s, but already
                                         fixed by Phase 1 date floor)
  leaderboard temp_max=0:        77 ms  (was 1.8 s cold)
  leaderboard wind_min=30:       17 ms  (was 0.3 s cold)

Side-effect: the Météo & Activité chart on weather.html no longer
appears to stall — its `birdQuery` for daily counts was blocked behind
the heatmap query in the same better-sqlite3 (synchronous) event loop.

## [1.55.6] — 2026-05-13

### Perf — `/api/weather` no longer hits Open-Meteo at request time

Phase 2 of the weather.html cold-start audit. After Phase 1 (1.55.5),
the only remaining 30-second wait was the Open-Meteo daily-aggregate
proxy at first load (cache miss after 6 h, or after a server restart).

New `server/lib/weather-prefetch.js` keeps the 30-day daily aggregate
warm on disk (`data/weather-cache.json`), refreshed every 30 min in the
background. The route reads the file synchronously (~2 ms) and never
awaits the external API at request time — except once, on cold boot,
before the first prefetch tick has run.

The on-disk copy survives server restarts, so a `systemctl restart
birdash` no longer makes the user wait 30+ s on the next weather.html
visit. The in-memory `_weatherCache` is still primed from the disk read
for the fastest possible repeated hits.

Cache-status header now distinguishes `HIT` (memory) /
`HIT-DISK` (fresh disk) / `STALE-DISK` (kicks a background refresh) /
`MISS` (cold boot).

## [1.55.5] — 2026-05-13

### Perf — weather.html cold start: ~150 s → <2 s

Audit on 2026-05-13 showed weather.html locking the server for over
two minutes at first load. Three culprits:

1. **`/api/weather` (Open-Meteo proxy) — 83 s TTFB**. The 1 h cache was
   correct but cold misses bypassed everything. Doubled the cache
   window to 6 h (historical days never change after the fact, the
   2-day forecast still refreshes 4× per day).
2. **`/api/weather/species-heatmap` and `/api/weather/match-summary` —
   60-73 s and 32-67 s respectively**. Both queries did a full JOIN
   over 350 k detections × 23 k weather_hourly rows because no date
   floor was set when the client didn't pass `date_from`. Added an
   implicit 30-day window (matches the chart above on the page).
   Heatmap accepts `?days=N` (or `?days=0` for all-time).
3. **`loadAnalytics()` + `runSearch()` racing with `loadAll()` on
   mount**. better-sqlite3 is synchronous, so "parallel" client calls
   serialise on the server. Deferred the two non-critical loaders
   behind `requestIdleCallback` so the main 30-day chart paints first.

Also bumped `WEATHER_ANALYTICS_TTL` from 5 to 15 min — leaderboards
and heatmap don't shift meaningfully on minute scales.

## [1.55.4] — 2026-05-12

### Fixed — trash/restore roundtrip preserves Audio_Purged_At

Caught in Tier 2 audit. Before this fix: if a detection was
auto-purged (`Audio_Purged_At` set), then trashed via review.html,
then restored, the marker silently disappeared on the way back —
the row claimed audio was on disk while Caddy would 404 because
the MP3 was gone. Once the Phase 2b placeholder ships, this would
have produced a broken player instead of the "deleted" message.

Fix: `Audio_Purged_At INTEGER` added to `detections_trashed` (idempotent
ALTER), trash INSERT carries the value through, restore INSERT copies
it back.

## [1.55.3] — 2026-05-12

### Fixed — 5 residual bugs caught in post-ship audit

1. **`auto-purge.js`** — when `fs.unlinkSync` failed with anything
   other than ENOENT (EACCES, EBUSY, EIO), the row was still marked
   `Audio_Purged_At`. The UI would have hidden the player for a file
   that's still on disk. Fix: track a per-row `mp3Ok` flag and skip
   the row update if the live MP3 unlink errored.
2. **`auto-purge.js`** — `dryRun` was blocked when the toggle was
   off. That defeated the point of the "Simuler" button: the user
   wants to preview blast radius BEFORE opting in. Fix: dryRun
   bypasses the enabled gate.
3. **`auto-purge.js`** — calling `run-now` (real run) while disabled
   returned `{triggered:true}` and wrote misleading `last_run_*`
   timestamps to the state file, even though the background task
   no-op'd a second later. Fix: refuse synchronously with
   `{skipped:true, reason:'disabled'}` before kicking the
   background.
4. **`server/server.js`** — comment claimed `_autoPurge.start`
   "honours FULL_DISK=purge for back-compat", which became false
   in 1.55.2. Fix: doc drift.
5. **`settings/services.html`** — toggle wrapped in `<label
   class="set-switch">`, a class that doesn't exist in the CSS.
   Other settings toggles use a bare checkbox. Fix: match the
   existing pattern.

## [1.55.2] — 2026-05-12

### Fixed — don't auto-enable on FULL_DISK=purge (close-call avoidance)

Previous releases interpreted `FULL_DISK=purge` in birdnet.conf as an
opt-in signal for the new auto-purge. That conflated two different
semantics: `FULL_DISK=purge` historically meant "panic mode when the
disk is saturated", not "apply rolling retention proactively". On a
mature install (916 GB NVMe, 199 GB of BirdSongs going back to
2023-09-18), tonight's 03:00 cron with retention=90 would have
silently deleted ~150 GB of historical recordings.

Auto-purge is now always opt-in: the only enable switch is the UI
toggle (POST /api/settings/auto-purge {enabled:true}). Existing
installs keep `enabled=false` until the user opts in explicitly.

## [1.55.1] — 2026-05-12

### Added — auto-purge UI in Settings → Services (Phase 2)

- New section under "Gestion du disque": toggle, last-run summary
  (timestamp + clip count, with a red "panic" badge when triggered by
  disk pressure), and two buttons — "Simuler" (dry-run preview without
  touching the DB) and "Purger maintenant" (fire-and-forget; status
  auto-refreshes after 3 s).
- i18n strings added to fr, en, nl, de.

Audio-purged player placeholder is deferred to a Phase 2b ship — no
test data yet, and the touch points across 12 templates aren't worth
shipping blind. Bird's 03:00 cron tonight will produce the first real
`Audio_Purged_At` rows; the placeholder ships once we can validate
against them.

## [1.55.0] — 2026-05-12

Birdash takes over the audio auto-purge policy end-to-end (was a legacy
BirdNET-Pi shell cron that didn't exist on birdash-only installs). The
mickey 2026-05-12 incident — 18 GB of clips filled a 29 GB SD card in
3 weeks, ENOSPC corrupted git mid-fetch — wouldn't have happened with
this feature active.

### Added — `server/lib/auto-purge.js`

- Daily check during the 03:00 local hour (debounced 20 h), opt-in.
- Reads `AUDIO_RETENTION_DAYS` and `PURGE_THRESHOLD` from birdnet.conf
  if present; honours `FULL_DISK=purge` as the legacy opt-in signal so
  bird's existing config keeps working unchanged.
- **Always-on retention** (the real fix vs the legacy cron, which only
  triggered when disk > 95 %): deletes MP3s where `Date < today − N`
  every run.
- **Panic mode** when disk ≥ `PURGE_THRESHOLD`: halves the effective
  retention to claw space back fast.
- **Protected**: detections whose `Com_Name` is in the `favorites` table
  are skipped — user explicitly chose to keep those clips.
- **Stats preserved**: only the MP3 is unlinked; the detection row
  stays. New `Audio_Purged_At` column (unix timestamp) marks the row so
  the UI can show a placeholder instead of a broken player (UI work
  ships in Phase 2).

### Added — `/api/settings/auto-purge`

- `GET` returns merged config (`retention`, `threshold`, `enabled`) and
  last-run status (`last_run_at`, `last_run_count`, `last_run_mode`,
  disk before/after).
- `POST { enabled: boolean }` toggles the local opt-in override.
- `POST /run-now` triggers a one-off purge synchronously (supports
  `?dryRun=1`).

### Added — schema migration

- `detections.Audio_Purged_At INTEGER` (NULL = audio still on disk).
  Idempotent migration in both `server/lib/db.js` and `engine/db.py`.

### Added — `scripts/migrations/012-deprecate-cron-purge.sh`

- Removes the legacy `purge_audio.sh` cron entry on machines that have
  it (bird). The shell script itself stays in the repo for manual use,
  but birdash is now the only scheduler.

## [1.54.3] — 2026-05-12

### Fixed — stability worker conn lifecycle (16 h of dropped detections)

- `engine/stability.py` `worker_loop` opened one SQLite connection at
  startup and reused it across the polling `time.sleep(30)`. In WAL
  mode that pins a read snapshot through the sleep, blocks checkpoints,
  and the WAL grows unbounded. After ~36 h on bird.local the engine's
  own INSERTs started failing with `database is locked`; 16 h of
  detections (2026-05-11 17:32 → 2026-05-12 07:20) were dropped before
  recovery (`systemctl stop birdengine-stability` + `restart birdengine`
  to clear the engine's contaminated read snapshots).
- Fix: per-iteration open/close in a new `_drain_one` helper. Mirrors
  the pattern `enqueue_for_check` already uses on the producer side
  (proven safe). Perch model stays loaded across iterations; only the
  SQLite conn lifecycle changes.

## [1.54.2] — 2026-05-11

Prevention layer for the mickey 404 incident (commit e443422 fixed
migration 011's hardcoded /home/bjorn/ at runtime; this release makes
the regression impossible to reintroduce).

### Fixed — migrations 009 and 010

- 009-caddy-i18n-cache.sh and 010-caddy-vendor-cache.sh had the same
  hardcoded `/home/bjorn/birdash/public` pattern that broke mickey via
  011 v1. They didn't surface as a separate incident because 011 v2
  rewrites the whole Caddyfile from scratch — but on a fresh Pi install
  where 009/010 run before 011, the broken paths would have hit. Both
  now use the `DETECTED_HOME` extraction pattern.

### Added — migration lint in CI

- `scripts/lint-migrations.mjs`: static check that flags any literal
  `/home/<name>/` path in `scripts/migrations/*.sh`. Allowlist:
  comments, `$HOME` / `$DETECTED_HOME` references, regex character
  classes (`[^/]+`). Wired into `npm run lint:migrations` and the CI
  workflow.

### Added — migration sandbox tests

- `tests/migrations.test.js` + `tests/migrations-sandbox.sh`: end-to-end
  test that runs each `caddy-*` migration against a fixture Caddyfile
  with `root * /home/fake_user/birdash/public` and asserts (a) the
  migration substitutes `fake_user` into new file_server blocks, and
  (b) no `/home/bjorn/` leaks into the output. Also verifies the
  idempotency check (`already applied` on second run). Stubs sudo /
  caddy / systemctl onto PATH so the test runs unprivileged in CI.

## [1.54.1] — 2026-05-11

### Added — purge progress overlay

- `/api/purge/trash`, `/api/purge/restore`, `/api/purge/empty-trash` now
  stream per-row progress as Server-Sent Events when the client sends
  `Accept: text/event-stream`. Each frame is `data: {progress, total}\n\n`;
  the final frame is `data: {done: true, ...result}\n\n`. Plain JSON
  responses remain available for clients that don't request the stream
  (back-compat for curl + tests).
- Purge page shows a modal overlay with a progress bar + N/total counter
  for bulk trash / restore / empty-trash. Single-row actions still use
  the plain POST (instant, no overlay).
- Caddy's existing `flush_interval -1` on `/birds/api/*` passes the
  stream through unbuffered — no reverse-proxy changes required.

### Added — review bulk overlay

- review.html shows an indeterminate overlay during bulk-validate /
  reject-by-rule when the request takes more than 200 ms. SSE would
  not help here (server runs one SQL tx, no per-row work), so the
  overlay is a delayed-show spinner with a "{N} detections" caption.

### Removed — dead delete-modal code in review.html

- Deletion was moved to the Purge page in an earlier release but the
  delete-confirm modal, `deleteSelected` / `openDeleteModal` /
  `executeDelete` functions, and 5 i18n keys (`review_purge_title`,
  `review_purge_warning`, `review_deleted_count`, `review_delete_failed`,
  `review_delete_selection`) remained as orphans wired to no UI. Removed.
  review.html: 461 → 388 lines.

## [1.54.0] — 2026-05-11

Performance & perceived-latency pass following the 1.53.0 site-wide
audit. Twenty-one commits, ~10 files touched, no new user-visible
features — focused entirely on cutting the time between "user clicks"
and "useful content visible". Distinct from 1.53.0 (race-condition
fixes) and from 1.52.0 (SQL planner hints + WAL fix): this release is
about request volume, payload size, pre-aggregate adoption, and
loading UX.

Highlights, measured on the production DB (436 k detections):

  - Overview today KPIs:      13 s cold → 2 ms     (~6500×)
  - Rarities all-time KPIs:   515 ms     → 3 ms      (~170×)
  - Biodiversity matrix:      449 ms     → 1 ms      (~449×)
  - Species picker dropdown:  573 ms     → 0.4 ms    (~1400×)
  - favorites/stats endpoint: 2.5 s      → 35 ms     (~70×)
  - Timeline past-date load:  16-28 s    → 31 ms     (~700×)
  - /api/calendar/month JSON: 11.6 KB    → 2 KB      (5.9× via gzip)

### Added — performance infrastructure

- **Web Vitals tracking** (`bird-shared.js`). PerformanceObserver-based
  capture of FCP / LCP / CLS / TBT for every page navigation. Stored on
  `window.BIRDASH_VITALS` for live devtools inspection; final values
  also `console.log`'d on `visibilitychange` so they land in
  `system.html`'s logs view. Zero deps, ~0.5 ms cost at navigation
  start. This is the measurement layer the perf audit was missing —
  from now on every release can be compared against the previous on
  real numbers, not static estimates.

- **`useDelayedLoading` composable** (`bird-vue-core.js`). Wraps any
  loading ref with two thresholds: 300 ms before the spinner becomes
  visible (kills flicker on cache hits — fast paths finish before
  the loader ever appears) and 3 s before flagging the load as
  "slow" so callers can escalate the UI. Adopted on stats,
  biodiversity and analyses.

- **`useAbortableLoader` composable** + AbortController support in
  `birdQuery`. Pair the existing `_loadEpoch` race guards with a real
  AbortController so cancelled requests are torn down at the network
  layer instead of just ignored on arrival. Infrastructure ready;
  adoption deferred until a page with rapid filter changes actually
  needs it.

- **Slow-query log** in `/api/query` route. One-line `console.warn`
  for any SQL execution exceeding 500 ms — captures the SQL (truncated
  to 200 chars), bound params, and wall time. Surfaces hotspots
  empirically even when the SQL is dynamically generated.

### Changed — SQL hotspots migrated to pre-aggregates

- **`overview.html` today KPIs.** Replaced `COUNT/AVG over
  active_detections WHERE Date=today` (13 s cold thanks to the
  NOT EXISTS anti-join) with a sum over `daily_stats` (2 ms). The
  /api/query result cache used to hide the cold cost but every
  mutation cleared it, so the next overview load ate the full scan.
  Model count + lastHour stay as small companion queries on raw
  detections (narrow windows, idx_date_conf, sub-100 ms).

- **`rarities.html` KPIs.** Four queries with the same `SELECT COUNT(*)
  FROM (SELECT Com_Name FROM detections … GROUP BY Com_Name HAVING
  COUNT(*)<=?)` shape collapsed into single-row index lookups against
  `species_stats.count_07`. ~170× faster on the default all-time
  period. Non-default confidences fall through to the legacy query.

- **`biodiversity.html` species×month matrix.** The
  `CAST(SUBSTR(Date,6,2) AS INTEGER)` pattern defeated `idx_date_*` and
  scanned the full table on every refresh. `monthly_stats` already
  aggregates per (year_month, sci_name) with `count_07` — same matrix
  drops from 449 ms to 1 ms.

- **Species picker queries** in `bird-queries.js`
  (`allSpeciesNames`, `allCommonNames`, `speciesWithCounts`). All three
  used to DISTINCT/GROUP BY over raw detections; switched to
  `species_stats` (~150 rows, indexed by PK). The
  `speciesWithCounts(0.7)` fast path reads `count_07` directly. Picker
  dropdown opens in 0.4 ms instead of 573 ms. species.html's inline
  copies of the same query were migrated too.

- **`/api/favorites/stats` endpoint.** Two GROUP BY queries against
  active_detections (the view's anti-join was ~2.3 s of the total
  2.5 s) replaced by reads from species_stats (lifetime per fav) +
  daily_stats (today per fav) + one small detections query for
  last_time (the only field neither aggregate stores). 2.5 s → 35 ms.

- **`/api/timeline`.** Two-stage migration:
  1. Replaced `FROM active_detections` with `FROM detections` in all
     19 sites. The 24 rejected detections that exist across history
     are a negligible cost for editorial event picking, but the view's
     anti-join over 436 k rows was the dominant cost — 71 s cold for
     today and 16-28 s for past dates.
  2. The four heaviest historical scans (rare 365 d, foy YTD, return
     90 d, spike 30 d) further migrated to `daily_stats`. count_07
     means historical comparisons now sit at ≥ 0.7 — actually a
     better noise-vs-signal trade-off for rarity detection.

  Net: past-date timeline navigation is now ~700× faster
  (16-28 s → 31 ms).

### Changed — network: payload and cache headers

- **Caddy compression on `/birds/api/*`.** The reverse-proxy handle
  had no `encode` directive, so JSON payloads went uncompressed.
  Added `zstd gzip`. Measured 11.6 KB → 2 KB (5.9×) on
  /api/calendar/month; benefits every JSON endpoint at once.

- **`/birds/i18n/*` cached 1 hour.** Locale JSON files used to issue
  a conditional GET (304) on every page load — four roundtrips per
  page per session. They change once a release, so
  `Cache-Control: public, max-age=3600` cuts the request count by
  ~99% during a session.

- **Vendor JS libs cached 7 days.** `vue.global.prod.min.js`,
  `chart.umd.min.js`, `echarts.min.js`, `lucide*`, `leaflet*`, etc.
  totalled ~1.3 MB shared the catch-all's `public, no-cache`
  directive. Now served with `max-age=604800`; the SW cache-name
  bump on each release already forces a fresh re-fetch when the
  libs actually change. App JS (bird-shared, bird-vue-core, page
  HTML, app CSS) keeps `no-cache`.

- **Photo endpoint negative cache.** `/api/photo` already cached
  successful resolutions for 7 days, but every miss (species without
  a photo on iNaturalist or Wikipedia) re-ran the 2–5 s external
  cascade. A sibling `<key>.notfound` marker with a 7-day TTL now
  short-circuits subsequent misses to an instant 404 (with
  `Cache-Control: max-age=86400` so browsers cache it too). The
  marker is cleared the moment a photo does become available.

- **Service Worker stale-while-revalidate.** For endpoints whose past
  values are effectively immutable — `/api/species-info`,
  `/api/timeline?date=PAST`, `/api/calendar/month?to=PAST` — the SW
  now serves the cached copy instantly and refreshes the cache in the
  background. Revisits feel local-disk fast; today's data keeps
  network-only. SW cache name bumped to v249.

### Changed — perceived performance / loading UX

- **`system.html` no longer blanks 16 cards on every refresh.** Every
  `loadXxx` function used to start with `xxx.value.loading = true`,
  flipping the template to its spinner branch and removing the data
  block. With 16 cards + a 30 s polling timer, the entire System page
  went blank-then-back every ~30 s. Removed the `loading = true`
  assignment from all 16 load functions: each ref still initialises
  with `loading: true` so the very first mount shows the spinner, but
  subsequent refreshes leave the data visible and replace the ref
  value atomically when the fetch returns.

- **`weather.html` 30-day chart no longer DOM-thrashes on filter
  change.** The `v-if / v-else-if / v-else` chain removed the canvas
  from the DOM during loading and error states, forcing Chart.js to
  destroy and rebuild on every filter flip (~150 ms of flicker each).
  Wrapped the three states in a single `.chart-wrap-tall` with
  `v-show` on the canvas + absolutely-positioned overlays for
  spinner/error.

- **Stats, biodiversity, analyses: 5 bouncing-balls spinners now use
  `useDelayedLoading`.** The 300 ms threshold means fast paths
  (~35-80 ms post-1.54 perf wins) finish before the spinner ever
  appears.

- **Favorites star toggle is now optimistic.** The star flips
  synchronously before the network round-trip instead of after; the
  ~50-200 ms wait the user used to perceive is gone. The underlying
  `toggleFavorite` already has its own localStorage fallback +
  desync banner, so reverting on error would contradict that.

### Migrations

- `008-caddy-api-compression.sh` — adds `encode zstd gzip` on the
  /birds/api/* handle.
- `009-caddy-i18n-cache.sh` — adds a dedicated /birds/i18n/* handle
  with `Cache-Control: public, max-age=3600`.
- `010-caddy-vendor-cache.sh` — adds an `@vendor` matcher with
  `Cache-Control: public, max-age=604800`.

All three are idempotent, validate the Caddyfile before reloading,
and roll back from a `.before-NNN` backup on validation failure.

## [1.53.0] — 2026-05-11

Site-wide stabilization pass over every page in `public/`. Eighteen
audit commits, 42 files touched, ~98 distinct fixes — no new
user-visible features. Continuation of the 1.52.0 senior-auditor
sweep, but this time on the frontend instead of the server/DB.

The dominant pattern was **race-condition protection**: nearly every
page had at least one loader that could be re-entered (filter changes,
keyboard shortcuts, polling intervals, language switches) without any
guard, so a slow response from the previous call could land after a
fresh one and paint stale data into the now-displayed layout. Twenty-
plus pages got an explicit `_loadEpoch` counter that is captured at
the top of the loader and rechecked after each `await` before any ref
is written.

### Fixed — race conditions (the big one)

- **`species.html`** — `loadDetail()` spawned **10+ parallel
  queries** (stats, info, videos, 5 charts, feed, note, weather) and
  could be re-entered by URL param + last-species fallback, the
  picker, prev/next buttons, ←/→ keyboard shortcuts, `watch(lang)`,
  and post-delete reloads. Now every sub-loader takes an epoch and
  bails before writing. The single most impactful race fix of the
  sweep, because the page is the most reachable and the most
  navigated via keyboard.

- **Pages where filter changes raced their own loaders.**
  `today.html`, `overview.html`, `recordings.html`, `detections.html`,
  `timeline.html`, `purge.html`, `system.html` (`loadServices` polling
  vs. manual reload), `settings.html` orchestrator (`loadServices`),
  `rarities.html`, `favorites.html`, `calendar.html` (fast-path +
  legacy fallback), `phenology.html` (`reloadData` and `selectWeek`),
  `stats.html` (`loadAll` 6× + `loadModels`), `biodiversity.html`
  (`loadAll` 3×), `quality.html` (`load()` + Chart.js
  destroy/create), `analyses.html` (`loadAnalysis` 5×),
  `comparison.html`, `compare.html` (4+4 queries + 3 chart renders),
  `review.html`.

- **`calendar.html` `loadDayDetails` object-spread race.** Two
  concurrent calls each snapshotted `dayTopSpecies.value` before the
  spread; whichever resolved last would drop the entry written by the
  other. Replaced with a direct property mutation — Vue 3 deep
  reactivity catches it.

### Fixed — bugs (user-visible)

- **`detections.html` favorites-with-species filter was silently
  ignored.** `buildWhere`'s `favOnly` branch only emitted the
  favorites IN-clause when no other species/taxonomy filter was
  active. So `fGuild=raptors + favOnly` returned every raptor — not
  only the raptors among favorites. Refactored to compute
  `effectiveSpecies` as a true intersection (manual selection ∩
  taxonomy ∩ favorites ∩ new-species) before emitting one
  Com_Name IN clause (or `1=0` when the intersection is empty).

- **`rarities.html` rarity-threshold change did nothing.** The
  "≤ N detections" `<select>` had no `@change` handler and `fMaxDet`
  wasn't in any watch — the UI label changed but data stayed loaded
  with the old threshold until the user clicked Refresh. Added
  `@change="load"`.

- **`recordings.html` "Best recordings" view lied about top-3.** The
  view template iterated `group.dets[*]` as if there were multiple
  recordings per species, but the SQL returned one row per species
  (`GROUP BY Com_Name HAVING MAX(Confidence)`). Realigned to
  `group.best` everywhere and dropped the imaginary array.

- **`overview.html` "last hour" returned 0 across midnight.** The
  query `WHERE Date = today AND Time >= 23:30` excluded the hour
  before midnight when run after 00:30. Split into a two-query branch
  when the one-hour window crosses midnight.

- **`overview.html` listener leak.** A document-level click handler
  added on mount to close the rare-species panel was never removed.
  Capture the function reference and remove it in `onUnmounted`.

- **`timeline.html` popup tag `<span>` was missing its closing `>`.**
  HTML parser swallowed the `{{t('tl_tag_'+tag)}}` interpolation as a
  pseudo-attribute, so the tags never rendered when an event popup
  opened. Fixed.

- **`timeline.html` unreachable cluster modal.** `clusterPopup` ref
  was never assigned a non-null value anywhere; clusters are expanded
  inline into individual markers in `buildMarkers`, so the modal was
  dead code (~20 lines of template plus the ref). Removed.

- **`purge.html` URL species filter wasn't pre-filled.** `species.html`
  links to `purge.html?species=Robin`, but purge ignored
  `location.search` on mount, so the link looked broken. Now reads
  `?species=` and `?date=` and pre-fills the filters.

- **`purge.html` destructive endpoints surfaced no errors.** trash /
  restore / empty-trash called `await fetch(...)` then
  `Promise.all([load(), loadStats()])` without checking
  `response.ok`. A backend rejection (401, 500, …) looked like
  success to the user — particularly bad for `emptyTrash`. Now
  routed through a `postDestructive` helper that surfaces the
  error and refuses to reload.

- **`settings.html` "Notifications" duplicate card.** The
  Services-tab card kept three fields (title template, body template,
  per-species cooldown) that never got moved to the dedicated
  Notifications tab; the migration comment said the move was done
  but it wasn't. Completed the migration: fields moved to
  `settings/notif.html`, duplicate card removed from
  `settings/services.html` (−54 lines net).

- **`favorites.html` extra `loadFavorites` round-trip on every star
  click.** `removeFav` called `toggleFavorite()` followed by an
  explicit `loadFavorites()`, but `toggleFavorite` mutates the shared
  favorites ref which already fires `watch(favorites) →
  loadFavorites()`. So every click hit `/favorites/stats` twice.
  Removed the redundant call.

### Fixed — i18n / a11y / security

- **Hardcoded `'fr-BE'` locale in `system.html` timestamps.** Two
  timestamp formatters (services refreshAt, eBird fetchedAt) used a
  fixed locale instead of the user's UI language. Same fix on
  `audio.html` (noise-profile-recorded date). Now follow `lang`.

- **`system.html` `openUrl` allowed reverse tabnabbing.**
  `window.open(url, '_blank')` without `rel=noopener` leaks
  `window.opener` to the destination. Added `noopener,noreferrer`.

- **`rarities.html` SQL date concatenation.** `buildDateWhere` was
  string-concatenating `fp.dateFrom`/`dateTo` directly into the SQL
  alongside `?` placeholders for other values. Risk was low in
  practice (the dates come from `<input type="date">`) but the mixed
  pattern is wrong for a query layer. Now appends `?` placeholders
  and pushes the values into the caller's params array.

- **`species.html` species link, multiple pages.** Picker-style links
  that did `@click="navigateTo(...)"` instead of using a real `href`
  meant middle-click and keyboard activation didn't work and screen
  readers couldn't see the link target. Real hrefs on
  `today.html`, `overview.html`, `detections.html`, and the
  `<a class="species-link">` in `detections.html`.

- **Native `confirm()` left silently on destructive ops.** `purge.html`
  destructive endpoints still use native dialogs, but now have proper
  ok/error feedback and don't act on failure.

### Fixed — pages with race-relevant Chart.js

Pages that call `chartInstance.destroy()` before mounting a new chart
had a destroy-the-fresh-chart bug: a stale response landing after a
fresh one would invoke `destroy()` on the chart the fresh load just
built, leaving an empty canvas. Affected (and guarded with epochs):
`stats.html` (`loadModels` + Chart.js draw), `quality.html`
(`renderTimeline`), `comparison.html` (`renderChart`), `compare.html`
(three chart renders), `analyses.html` (polar / series / circadian
echarts and Chart.js mix).

### Changed — orchestrator hygiene

- **`settings.html` orchestrator return statement** — the template at
  the top of the file references **14 refs**; the return statement
  previously re-exposed **62**. Every tab sub-component already gets
  its state via `inject('settingsCtx')` provided once in the
  orchestrator, so the return-statement duplicates were inherited
  from the era when the template was monolithic. Trimmed to just
  what the orchestrator template reads. Net: −33 lines and a single
  source of truth.

- **Inline-style → CSS class extraction.** The toggle-on-active card
  pattern was duplicated across `settings/notif.html`,
  `settings/detection.html`, `settings/station.html`, and
  `settings.html` MQTT discovery — 10 sites with the same
  `:style="{borderColor: cond ? var(--accent) : var(--border), …}"`
  block. Now one `.set-toggle-card` + `.is-active` class with a
  proper CSS transition. Similar extractions for `.notif-rule`
  (audio + notif), `.audio-strategy-option`, `.fav-remove-btn`,
  `.ph-suggestion-btn`, `.sp-back-link`, `.sp-personal-note`,
  `.tl-date-input`, `.cmp-date-input`.

- **Inline event handlers → CSS pseudo-classes.** `onmouseover` /
  `onmouseout` / `onfocus` / `onfocusout` on
  `species.html`, `phenology.html` replaced with `:hover` and
  `:focus`. Drops a hostile-content surface (inline JS) and lets
  the browser handle the transition.

- **Dead-destructure cleanup.** The boilerplate
  `const { lang, t, setLang, langs } = useI18n(); const { theme,
  themes, setTheme } = useTheme(); const { navItems, siteName } =
  useNav(…);` returned a lot of refs that no page actually read —
  the shell handles theme/nav via its own provide/inject. Trimmed
  to `const { lang, t } = useI18n(); useTheme(); useNav(…);` on:
  `today`, `overview`, `recordings`, `detections`, `timeline`,
  `system`, `rarities`, `favorites`, `species`, `stats`,
  `biodiversity`, `analyses`, `spectrogram`. The bare calls are kept
  for their shell-side effects.

### Changed — code mort dropped

- `recordings.html`: `onPhotoError` (40 lines, superseded by
  `/api/photo`), `downloadAudio` (never called), `_photoFailed` Set,
  dead `imgSrc: null` field.
- `detections.html`: `deleteDet` stub (no template binding),
  `useAudio` + `playingFile/toggleAudio` (composable destructured
  but never wired).
- `today.html`: dead `quickValidate` function and `viewingDate` ref.
- `timeline.html`: the entire dead `clusterPopup` modal.
- `species.html`: `wikiSummaryAlt` ref (declared "second language
  summary", assigned only `''`, never read), duplicate `shortModel`
  in the setup return, `favorites` ref orphan.
- `favorites.html`: `sortBy` ref + `sortOptions` computed (left over
  from a pre-bucket refactor, no template binding).
- `bird-shared.js`: dead `fmtDate`/`fmtTime` and 9 unused imports of
  `bird-queries.js` across pages.

### Added

- **`.set-toggle-card`, `.notif-rule` (renamed → `.set-toggle-card`),
  `.audio-strategy-option`, `.fav-remove-btn`, `.ph-suggestion-btn`,
  `.sp-back-link`, `.sp-personal-note`, `.tl-date-input`,
  `.cmp-date-input`** — new CSS classes consolidating recurring
  inline-style patterns under settings, favorites, phenology,
  species, timeline, system. All include a proper `:hover` /
  `.is-active` transition where the inline version had none.

- **i18n keys** `purge_err_trash`, `purge_err_restore`,
  `purge_err_empty` in EN / FR / NL / DE for the new error feedback
  on the purge page.

## [1.52.1] — 2026-05-10

Hotfix for a chronic UX bug surfaced today: the spectrogram modal opened
from `recordings.html` ("best recordings" view) showed an empty canvas
for the top species pick. Root cause was a structural drift between DB
and disk that nobody had noticed before.

### Fixed

- **Empty spectrogram modal in the "best recordings" view.** The modal
  did `fetch()` on the audio file, hit a 404, logged a warning to the
  console, and left the canvas blank — the user got no signal anything
  was wrong. BirdNET-Pi prunes audio clips for disk space, but the
  matching `detections` rows persist forever; measured ~30 % orphan
  rate on April-May 2026 data. The `recordings.html` "best" query
  (`GROUP BY Com_Name + MAX(Confidence)`) was statistically guaranteed
  to land on these orphans for low-count species.

  Two-prong fix:
  - **Frontend** (`bird-spectro-modal.js`) — detects the 404 and shows
    a clear "Audio file not found" overlay instead of an empty canvas.
    Reuses the existing `audio_not_found` i18n key (FR/EN/DE/NL).
  - **Lazy backend** (`POST /api/recordings/clear-orphan`) — when the
    modal hits 404, it pings this endpoint so the dangling `File_Name`
    is cleared. Server independently verifies the file is missing on
    disk before mutating (path-traversal-safe via the same regex as
    `purge.js`), so a malicious or buggy client cannot nullify rows
    whose audio still exists. Each user click amortises the cleanup;
    cleared rows drop out of `File_Name != ''` queries on next load.
  - **Eager backend** (`engine._clear_orphan_filenames`) — a daily
    sweep in the engine main loop builds the on-disk filename set per
    date and clears `File_Name` on DB rows whose file is missing,
    catching orphans nobody clicks on. Skips today's date to avoid
    racing with active extraction. Batches `UPDATE`s by 500 to bound
    write-lock hold time under dawn-chorus contention. First pass
    runs ~5 min after engine startup so the historical backlog is
    cleared without waiting a full day.

## [1.52.0] — 2026-05-10

Stability and correctness pass following the 2026-05-09 WAL incident.
Twenty files touched, all targeted at long-standing latent bugs surfaced
during a senior-auditor sweep — no new user-visible features.

### Fixed

- **`birds.db-wal` runaway: 8.6 GB blocked all writes (2026-05-09).**
  Long-lived readers (birdash, the stability worker) prevented WAL
  checkpoints from completing for hours; the journal grew unbounded
  until SQLite returned "database is locked". Three structural changes:
  - `journal_size_limit = 64 MB` on every writer connection (engine,
    birdash, stability worker). Caps the WAL after each checkpoint.
  - `_wal_checkpoint(TRUNCATE)` runs from the engine main loop every
    ~15 min so a stuck reader is observable (`busy=1` logged) instead
    of silently growing the WAL.
  - `busy_timeout=60000` and matching pragmas on the stability worker's
    enqueue connection (was 10 s, lost writes during dawn-chorus
    contention).

- **Date helpers leaked UTC across timezone-sensitive code paths.**
  `Date.toISOString().slice(0, 10)` returns the UTC day; the codebase
  stores Brussels-local dates in `detections.Date`, so 10 callers were
  silently wrong between local midnight and ~02:00 (two hours of "today"
  attributed to yesterday in CEST). New helpers in
  `server/lib/local-date.js` (`localDateStr`, `localDateOffset`,
  `localTimeStr`) centralise the conversion. Updated callers: `metrics`,
  `notification-watcher`, `alerts`, `weekly-digest`, `quality`,
  `audio/_helpers`, `mqtt-publisher`, `telemetry`, `whats-new-worker`.
  Time-of-day variant (`slice(11, 19)`) fixed the same way in the
  notification and MQTT polling cutoffs.

- **Latent shell-injection in trash-directory cleanup.** `purge.js`
  `execSync`-ed an interpolated trash root path. Replaced with
  `spawnSync('find', […])` — argv array, no shell.

### Changed

- **Query planner hints on three hot queries.** Default plans were
  full-scanning a leaf-only index instead of using the date-prefixed
  composite. Measured on a 345k-row prod DB:

  | Query | Before | After | Hint |
  |---|---|---|---|
  | species 30 d (`metrics.js`) | 661 ms | 22 ms (30×) | `INDEXED BY idx_date_sci` |
  | throttle 7 d (`quality.js`) | 871 ms | 6 ms (145×) | `INDEXED BY idx_date_com` |
  | rarity cache (`notification-watcher.js`) | 552 ms | 129 ms (4×) | `INDEXED BY idx_date_sci` |

  Both bootstraps (`engine/db.py`, `server/lib/db.js`) now create the
  required composites; the hints fail loudly on a missing index rather
  than silently regress to the bad plan.

- **Cleaner index set on `detections`.** Three strict-duplicate indexes
  carried over from older BirdNET-Pi schemas (`detections_Sci_Name`,
  `detections_Com_Name`, `idx_date_sciname`) get dropped on engine boot.
  Frees ~50 MB and removes three B-tree updates per insert during
  dawn-chorus.

- **`PRAGMA optimize` runs hourly from the engine.** Keeps planner stats
  fresh without an explicit `ANALYZE`. Pre-fix `sqlite_stat1` was 2× over
  reality (727k rows recorded, 345k actual after purges) — the planner
  was making decisions on stats from indexes that no longer existed.

### Added

- **Timezone regression guard** (`tests/timezone-guard.test.js`). Static
  lint walks `server/` and fails CI on any new
  `toISOString().slice(0,10)`, `toISOString().split('T')[0]`, or
  `toISOString().slice(11,19)` outside the explicit allowlist. Plus
  functional tests under `TZ=Europe/Brussels` verifying the helpers
  cross midnight and DST correctly.

- **ARCHITECTURE.md — "Why two count columns" section.** Documents the
  `count` (≥0.5 noise floor, denominator) vs `count_07` (≥0.7 system
  default, what every UI reads) contract on the four pre-aggregated
  tables, including the threshold-fast-path / slow-path rule for
  consumers and the migration constraint.

- **Canonical-index docblock in `engine/db.py`.** Lists the five engine
  indexes plus the two birdash-side ones with their use cases, so the
  next person doesn't reintroduce a duplicate "just in case".

### Security

- **`ip-address` XSS** (GHSA-v2v4-37r5-5v8g, transitive via
  mqtt → socks). Bumped to 10.2.0 via `npm audit fix`; no API change.

- **`updates.js` `_git()` shell-injection contract.** The helper uses
  `execSync` and was being called with a SHA hundreds of lines from its
  regex validator. Added a comment-contract on the helper so the
  validation requirement is visible at the call site (no behaviour
  change — the SHA is already validated by `/^[0-9a-f]{7,40}$/` at the
  request boundary).

## [1.50.4] — 2026-05-04

### Fixed

- **"Unexpected token '', "" is not valid JSON" in the update modal.**
  When `config/update-progress.json` ended up corrupt or partially written
  (race with `update.sh` shell writes, crash mid-write, etc.),
  `safeConfig.updateConfig()` would `JSON.parse()` the existing body
  before writing the new state, the parse would throw, and the route
  serialised the error message back to the client where it surfaced as
  the modal's failure detail. The mutator was returning a fresh object
  anyway — the parse step was load-bearing for nothing.
  - New `opts.tolerateParseError` option in `server/lib/safe-config.js`:
    when set, a corrupt existing file is treated as missing (mutator runs
    against `defaultValue`, file gets overwritten with a clean state, a
    warning is logged). Strict parsing remains the default for user-data
    files (birdnet.conf, profiles, etc.).
  - `/api/apply-update` and `/api/rollback-update` opt in. The update
    state file is transient — repairing it on the next write is the
    correct behaviour. The user no longer sees an obscure JSON error
    when they just want to install or roll back.

## [1.50.3] — 2026-05-04

### Fixed

- **Setup wizard popping intermittently on already-configured installs.**
  Three reinforcing changes:
  - Ship the `setup-completed.json` backfill that was sitting uncommitted
    on bird.local. Pis without the flag (mickey, biloute, anything set up
    before 1.43) now get auto-marked as completed on the first
    `/api/setup/status` call after pull.
  - Backfill triggers as soon as **location** is set (lat/lon ≠ 0,0). The
    old gate also required audio_config.json with a `device_id`, which
    legacy installs running off `birdnet.conf` REC_CARD don't have, so
    the backfill never fired and the wizard kept popping.
  - `detectGaps()` now treats a non-empty `REC_CARD` in birdnet.conf as a
    valid audio configuration. Modern installs (audio_config.json) and
    legacy installs (REC_CARD only) both register as "audio configured".
  - **Auto-pop rule tightened to `!flag && gaps.location`.** Mere flag
    absence is no longer enough — the install must also have lat/lon=0,0
    (the wizard's primary purpose). Anything else stays `needed: false`,
    so transient config-read hiccups during a service restart no longer
    surface the modal on a healthy install. Settings still surfaces gaps
    as warnings.

## [1.50.2] — 2026-05-04

### Added

- **Bbox technical info bar in the spectrogram modal.** Below the species
  meta row, a discrete chip strip now surfaces the data already stored in
  `detection_bbox_v1` + `detection_stability_v1`: duration of the energy
  window (ms), frequency band (kHz), peak time, estimated SNR, plus
  colored badges for `truncated` (orange — call extends past clip
  boundary), `stable` / `unstable` / `inconclusive` (Phase 2 verdict
  with recentered confidence and ratio). Tooltips on every chip explain
  the metric in plain language. Fully translated (fr/en/de/nl).
- **Truncated + stability badges on `review.html` cards.** Next to the
  existing reasons row, each card now shows an orange `truncated` chip
  when the bbox flag is set, and a green `stable` / grey `inconclusive`
  chip when Phase 2 has decided. The `unstable` badge is intentionally
  not duplicated here — it already appears as the `recentering_unstable`
  reason. Useful when a detection is flagged for one rule but Phase 2
  still confirms it (high signal that the bird is real).

### Changed

- `/api/detections/bbox` now LEFT JOINs `detection_stability_v1` so a
  single fetch from the modal serves both the visual overlay and the
  info bar (no extra round-trip).
- `/api/flagged-detections` rows include `truncated` (0/1) and
  `stability_status` (`stable` / `unstable` / `inconclusive` / `null`)
  so card-level badges can render without follow-up queries.

## [1.50.1] — 2026-05-04

### Fixed

- **`/api/flagged-detections` was silently dropping morning detections
  on busy days.** The endpoint applied `LIMIT ?` (capped at 2000) at SQL
  level *before* running the flagging rules, so on days with > 2000
  detections (most spring days easily clear 4000) any flagged hit from
  the early hours was invisible to `review.html`, `dashboard.html`, and
  the menu badge in `bird-vue-core.js`. Scan now covers the entire date
  range; the user-supplied `limit` applies after JS-side filtering, so
  callers still get ≤ limit results but those results are drawn from
  the full range. Response gains a `returned` field next to `total`
  so the UI can show "showing 500 of 1247 flagged" accurately. Surfaced
  while validating Phase 2 stability checks — two morning unstable
  flags from May 2 weren't appearing despite being in the database.

## [1.50.0] — 2026-05-04

### Added

- **Detection Refinement — Phase 2: stability check worker.** A new
  background service `birdengine-stability.service` that recenters a
  5 s window on the bbox peak from Phase 1 and re-runs Perch to test
  whether the model's confidence holds up. Detections that lose
  > 50 % confidence on recentering get tagged `unstable` — the original
  window probably caught the wrong signal, or the model was leaning on
  context outside the actual vocalization. Disabled by default; opt-in
  via `[stability_check] enabled = true` in `engine/config.toml`.
  Surfaces in the existing flagged-detection paths via a new
  `recentering_unstable` rule in `config/detection_rules.json` —
  zero new client UI. New tables `detection_stability_v1` (results)
  and `stability_queue` (pending work) live alongside `detection_bbox_v1`
  in `birds.db`. CLI mode `python stability.py --once <file>` for
  smoke-testing without DB writes. Inference time on Pi 5: 1.5–9 s
  per check (Perch warmup is the only ~10 s outlier).

## [1.49.1] — 2026-05-04

### Added

- **Detection Refinement — Phase 1.5: per-family bands + quality filters.**
  The bbox heuristic now applies a `FAMILY_BANDS` lookup *before* the
  ORDER fallback — corvids (Corvus, Pica, …) are Passeriformes by
  taxonomy but vocalize at 200–3000 Hz, well below the 1000–8000 Hz
  Passeriformes default, which produced misleading bboxes (Phase 0
  cases 0078, 0120). Two new post-bbox filters reject suspect outputs
  before write: `SNR < 2.0` (case 0045: peak-vs-mean barely above the
  noise floor, bbox is just bruit) and `truncated AND width < 0.3 s`
  (case 0120: clip-edge artifact). Algorithm version bumped to
  `heuristic_v1_1`; both `engine/bbox.py` (live) and the offline
  `scripts/refinement/backfill_bbox.py` switched to UPSERT
  (`ON CONFLICT(file_name) DO UPDATE`) so a re-run of the backfill
  upgrades existing rows in place — no separate migration needed.
  The backfill also now `DELETE`s pre-existing rows when the new
  algorithm rejects, so stale `heuristic_v1` bboxes don't survive
  silently when the new filter says no.

## [1.49.0] — 2026-05-04

### Added

- **Detection Refinement — Phase 1C: live bbox at detection time.**
  The post-process daemon thread now computes a heuristic bbox from
  each just-extracted MP3 and INSERTs into `detection_bbox_v1`, so new
  detections land with a bbox immediately instead of waiting on a
  periodic backfill. Mirrors `scripts/refinement/backfill_bbox.py`
  verbatim (same SciPy peak + half-energy widening, same ORDER → band
  lookup) under `algorithm_version='heuristic_v1'` so live and historical
  rows stay schema-compatible. Errors swallowed at warning level — a
  bbox failure must never poison the inference pipeline.

## [1.48.0] — 2026-05-03

### Added

- **Detection Refinement — Phase 1B: bbox overlay on spectrograms.**
  Every spectrogram in the dashboard (today.html cards, full-screen
  modal opened from any thumbnail, future review.html) now overlays
  an amber dashed rectangle on the area where the heuristic localized
  the detected vocalization. Fetched on demand from
  `/api/detections/bbox?file=<File_Name>`, painted directly on the
  canvas (Vue 3's vdom strips non-Vue siblings, so SVG overlays would
  vanish on every redraw — canvas paint is immune). Toggle button on
  the modal lets the user hide/show; preference persists in
  `localStorage` (`birdash:showBbox`). Service worker cache version
  bumped so clients pick up the new JS without a manual hard reload.
  4-locale i18n (`bbox_on`, `bbox_off`, `bbox_toggle_title` in fr/en/nl/de).

## [1.47.2] — 2026-05-03

### Added

- **BirdWeather upload threshold.** New `BIRDWEATHER_MIN_CONFIDENCE`
  setting (Settings → Station → BirdWeather, only visible once a
  Station ID is configured) — a confidence floor that applies
  *only* to the BirdWeather upload, not to the local database. A
  detection below the threshold is still stored, still notified,
  still shown in the dashboard, but is silently dropped from the
  upload payload (and the soundscape itself is skipped if no
  detection clears the bar). Lets you keep an aggressive Perch
  threshold locally without pushing low-confidence calls to your
  public BirdWeather feed. Default empty/0 = disabled, same
  behaviour as before. Engine reads `birdnet.conf` on every upload
  so the value is hot-reloadable without a restart.

## [1.47.1] — 2026-05-02

### Added

- **Audio cleaning in the spectrogram modal.** The full-screen
  spectrogram (opened from any thumbnail across the app) now exposes
  the same *Nettoyer le son* control that already lives on the inline
  player in `today.html`: highpass + spectral subtraction with a
  0.2→1.0 strength slider, a green "✨ CLEAN" badge on the canvas
  while active, and the cleaned signal feeds both the redrawn
  spectrogram and audio playback (the existing gain/HP/LP filter
  chain keeps applying on top). Reverting the toggle restores the
  untouched PCM without a re-fetch.

## [1.47.0] — 2026-04-29

### Added

- **Detection profiles.** Named bundles of the nine detection-tuning
  parameters — BirdNET / Perch confidence + margin, dual-confirm
  thresholds, sensitivity, overlap, sf_thresh — selectable from a
  dropdown at the top of Settings → Detection. Three built-ins ship
  out of the box (*Permissif*, *Balancé*, *Rigoureux*); save the
  current form as a custom profile via "Sauvegarder l'actuel sous…",
  delete custom profiles, builtins are protected. Loading a profile
  fills the form in memory, the user still clicks Save to persist
  into `birdnet.conf` (same staged-edit pattern as the existing
  Reset-defaults button — protects against accidental writes during
  exploratory tweaking). The "active profile" label tracks dirty
  state and shows "(modifié)" as soon as any of the nine fields
  drifts from the loaded values, so it's obvious when the saved
  profile no longer reflects what's in the form.

  - Storage: `config/detection-profiles.json`, atomic writes via
    `safe-config.writeRaw`. Server reuses `SETTINGS_VALIDATORS` so
    invalid values are rejected at the same boundary as direct
    settings POSTs.
  - Endpoints: `GET /api/detection-profiles`,
    `POST /api/detection-profiles` (create/overwrite custom),
    `POST /api/detection-profiles/apply` (mark active),
    `DELETE /api/detection-profiles/:id` (custom only — 409 on builtin).
  - i18n: 14 new `set_profile_*` keys symmetric across fr/en/nl/de.
  - Tests: `tests/e2e/detection-profiles.spec.js` covers list, save,
    apply, delete, builtin-protection, invalid-value rejection, and
    a UI flow loading the *Rigoureux* preset.

  Why: after extended manual calibration the sweet-spot settings
  were a single Reset-defaults click away from being lost, with no
  named alternative for A/B comparison. Profiles let the user keep
  their tuned config safe and switch presets to evaluate trade-offs
  without re-typing nine numbers.

## [1.46.4] — 2026-04-28

### Fixed

- **Backup DB step was silently no-oping for weeks.** `scripts/backup.sh`
  iterated over hardcoded paths under `$HOME/birdash/engine/scripts/`
  (`birds.db`, `detections.db`, `flickr.db`) — none of which exist
  on a current install. The for-loop's `[ -f "$db" ]` filter quietly
  produced an empty `DB_LIST`, the script logged "Databases OK" in
  one second, and no actual `.backup` ever ran. On the affected
  station the on-NFS `birds.db` was a month stale before the audit
  caught it. The DB step now targets the real paths
  (`$HOME/BirdNET-Pi/scripts/birds.db`, `$BIRDASH_DIR/birdash.db`,
  `$BIRDASH_DIR/config/taxonomy.db`), warns when any expected DB
  is missing, and aborts the step (not the run) if `DB_LIST` ends
  up empty — so the silent failure mode can never come back.

- **Backup projects step had no rsync excludes**, so it would
  faithfully sync `node_modules/`, `photo-cache/`, `data/cleanup-backup/`,
  `test-results/`, log files, and SQLite WAL/journal sidecars to
  the backup destination. On one station an old `data/cleanup-backup/`
  dump had grown to 243 GB and turned each "projects" step into a
  multi-day rsync — the daily cron then cascaded into flock-blocked
  runs. Added a curated exclude list so the projects step transfers
  only the source code and config that actually need backing up.

### Added

- **Optional nightly window mode** for slow uplinks. New
  `scripts/backup-window-start.sh` (SIGCONT a paused backup or
  launch a fresh one) and `scripts/backup-window-stop.sh` (SIGSTOP
  the running rsync, mark status as `paused`). Pair them in cron
  (e.g. `0 22` start / `0 5` stop) when the first full sync over
  a slow link would otherwise exceed 24 h and cascade into
  flock-blocked daily runs. `rsync --partial` (already in the
  script) plus SIGSTOP/SIGCONT preserve in-flight state so the
  same first sync can span multiple nights without re-scanning.
  Set `backup.json` `schedule` to `"manual"` so the UI cron
  manager doesn't compete with the window crons (the window
  crons use a distinct `# BIRDASH_BACKUP_WINDOW` tag).

## [1.46.3] — 2026-04-27

### Improved

- Service modal start/stop/restart now show visible feedback during
  the operation. While the action runs, the three buttons are
  disabled and a status banner with a mini spinner appears below
  ("Démarrage en cours…", "Redémarrage en cours…"). On success, the
  banner switches to a green "✓ Service redémarré" toast that
  fades after 3 seconds. Previously the buttons fired silently and
  there was no way to tell whether anything had happened.

  For birdash self-restart, the deferred response (1.46.2) now
  triggers a polling loop on `/services/birdash/status` that waits
  up to 30s for the service to come back active before declaring
  success. This means the UI accurately reflects when birdash has
  actually finished restarting, not just when systemctl was kicked
  off.

i18n FR/EN/DE/NL · SW v238 → v239

## [1.46.2] — 2026-04-27

### Fixed

- Birdash self-restart actually works now. 1.46.1 fixed the route
  regex but the deeper bug remained: `await execCmd('sudo
  systemctl restart birdash')` killed the running birdash process
  before the HTTP response could flush — the client saw a
  connection drop on every restart attempt, and stop+start was
  unreachable because nothing was alive to receive the start.
  When the target is birdash itself (restart or stop), respond
  200 immediately, then spawn `systemctl` detached after a 200ms
  delay so the child outlives the parent. Other services keep
  the synchronous behavior.

## [1.46.1] — 2026-04-27

### Fixed

- Service restart from system.html now works. The UI was sending
  `POST /api/services/{name}/restart` but the server route regex
  only matched `start|stop` — the request fell through to "Route
  inconnue". Added `restart` to the regex; systemctl already
  accepts the verb so no other change was needed. The legacy
  `POST /api/services/restart` endpoint stays in place because
  settings.html still uses it for config-change reloads.

## [1.46.0] — 2026-04-27

### Species videos — Wikimedia Commons integration

A new "Vidéos" mini-thumb appears alongside the photo thumbnails on
species.html when Wikimedia Commons has matching footage. Click opens
a modal with up to 4 videos in a 2×2 grid, click-to-play (poster
first, then native player), with attribution and license per clip.

POC measured 99% coverage on the top-100 detected species, with ~3.6
videos available per species on average — solid enough to ship.

**Server** — new `/api/species-videos?sci=X` endpoint proxying
Wikimedia Commons (search + imageinfo). Metadata-only disk cache
with 30-day TTL, mirroring the photos cache pattern. No video
blobs cached server-side; everything streams from Commons CDN at
playback time. Click-to-play means the page costs nothing in
bandwidth until a user actually opens the modal.

**UI** — bouton-miniature 56×56 integrated in `.sp-thumbs` row
(only renders when videos exist; row also renders for single-photo
species so the button has a home). Modal capped at 4 videos, no
"Voir plus" — bonus content, not primary content.

**i18n** — 3 new keys × 4 languages (FR/EN/DE/NL).

**Internal** — `public/video-poc.html` retained as a coverage-scan
tool: select an espèce to preview the modal in isolation, or run a
batch scan over the top-N species to measure Wikimedia coverage
after taxonomy changes.

## [1.45.0] — 2026-04-26

### UX refactor pass — phased multi-page orchestration

Eight pages went through the same workflow: diagnostic → A→D
cadrage → ship phase → "let it rest, observe usage" closure.
The discipline was to ship narrow, high-leverage gestures rather
than open broad refactors, and to recognize when a page no longer
needed work. Phases tagged "optional" stayed dormant when phase 1
already cleared the friction.

No data, query, or schema changes — pure HTML/CSS/JS reorganization
plus a few targeted i18n cleanups for orphan keys.

**today.html** — workspace breathing, lighter sidebar, compact left
list with index hierarchy by glance (count = scan signal). Filter
pills + per-row badges + density level 2. Final polish: row
micro-detail (tiered count, hover-only ★, quieter time), workspace
breathing + active-detection row distinct.

**dashboard.html** — Phase 1 live cœur (pipeline transit + IA states
+ mic respiration). Phase 2 événementialisation (last det + events +
KPI). Phase 3 strict reduced-motion accord. Pipeline pulse +
analyzing presence calmed to "presence, not spectacle".

**calendar.html** — Phase 1 hierarchy + clean borders + intensity
legend. Phase 2 mini-panneau jour sélectionné persistant. Phase 3
hover/transitions/navigation polish + reduced-motion. Anti-flicker
fix on day transitions.

**timeline.html** — Phase 1 density layer in main frise (vérité
visuelle). Phase 2 rename list to "Moments marquants" + counter X/Y.
Phase 3 toggle Moments marquants / Toutes détections. Phase 4
suppression of the redundant density bar above the frise (drag-to-zoom
already lives on `.tp-scroll`). Density floor calibration. Raw points
gated by zoom (24h view = synthesis, zoom = inspection).

**detections.html** — Phase 1 filter panel hierarchy (3 groups +
clean Apply/Reset). Phase 2 chips de filtres actifs au-dessus du
tableau. Phase 2.5 (pivot during review) auto-apply everywhere,
suppression of the Apply button + sync watcher pattern with
suppression flag. Phase 3 row signals (★ favoris, ✨ nouvelles,
pastille modèle).

**species.html** — Phase 1 hiérarchie visuelle des graphes. Activity
by hour promoted to full-width hero (`chart-wrap-hero` 360px) as
premier rôle. Heatmap day×hour reads as natural extension. Monthly
/ 30d / Confidence collapse into a `.grid-3` secondary row. Phases
2–3 dormant — Phase 1 cleared the friction.

**rarities.html** — Phase 1 supprimer le card "Vues une seule fois"
du haut (duplication fonctionnelle avec `tableFilter='once'`).
"Dernières détections rares" full-width premier rôle. KPI 'once'
rebrancher pour piloter la table. Bonus : harmonisation des handlers
KPI (corrige un bug latent où le KPI 'new' highlightait 'rare').

**comparison.html** — Phase 1 évolution inter-annuelle promue en
premier rôle (full-width 320px) — c'est elle qui répond à "comment
cette saison se situe sur la durée". Arrivées/Départs reste en
grid-2 (binôme YoY). Best days sorti du récit principal en bande
inline discrète (label uppercase + chips), forme-fonction enfin
alignées avec sa nature de raccourci de navigation.

### Cleanups

- `i18n` orphan keys removed (4 langs each):
  - `tl_density_label`, `tl_drag_hint` (timeline density bar suppr.)
  - `rarity_show_all` (rarities once-card suppr.)
- Service worker bumped 8× through the series (v208 → v216).
- New CSS utilities: `.grid-3`, `.chart-wrap-hero`.
- Dead code removed: `buildDensityBar` inline (timeline),
  `loadOnce` + `once` ref + `onceSection` (rarities). Note:
  `bird-timeline.js` still exports a `buildDensityBar` that is
  unused anywhere — left for a future cleanup pass, out of scope.

## [1.44.0] — 2026-04-23

### Feat: Quality page Phase B — engine instrumentation

Engine now persists 5 quality counters into a new `quality_events`
table (date+hour bucketed). The Quality page's pre-filter card flips
from "not instrumented" placeholder to real numbers, with the green
`measured` badge.

Counters wired in `engine/engine.py` (definitions in
`docs/QUALITY_METRICS.md`):

- `privacy_dropped` — files skipped because YAMNet voice ≥ threshold
- `dog_dropped` — files skipped because YAMNet bark ≥ threshold
- `dog_cooldown_skipped` — files skipped because we're inside a
  bark-cooldown window from a prior file
- `throttle_dropped` — detections suppressed by the noisy-species
  throttle (was already an in-memory `_throttle_dropped` counter,
  now persisted)
- `files_processed` — successful `process_file()` completions, used
  as the denominator for filter rates

Persistence pattern: in-memory `defaultdict(int)` accumulator with a
threading lock; flushed every 5 min from the existing periodic loop
in `run()` AND once more on shutdown. UPSERT with addition merges
flushes that land in the same hour bucket — survives restarts at
hour boundaries cleanly.

### ⚠ Known gap surfaced: cross-confirm rule documented but not implemented

While wiring Phase B, found that the cross-confirm rule advertised
in v1.38.0 (`DUAL_CONFIRM_ENABLED`, `PERCH_STANDALONE_CONFIDENCE`,
`BIRDNET_ECHO_CONFIDENCE`) has docs, settings UI, config validators,
i18n — but **the engine never reads those keys and never runs the
rule**. Commit e79e909 shipped the documentation/UI half without the
matching `engine.py` change.

Rather than fake a counter for a rule that doesn't run, the Quality
page's pre-filter card surfaces this honestly: `cross_confirm_rejected`
stays `null` and the row says "Known gap — cross-confirm logic
documented but never wired into the engine inference loop". Fixing
the rule itself is its own backlog item.

### Schema

- New `quality_events` table:
  ```sql
  CREATE TABLE quality_events (
    Date TEXT, Hour INTEGER,
    cross_confirm_rejected INTEGER DEFAULT 0,
    privacy_dropped INTEGER DEFAULT 0,
    dog_dropped INTEGER DEFAULT 0,
    dog_cooldown_skipped INTEGER DEFAULT 0,
    throttle_dropped INTEGER DEFAULT 0,
    files_processed INTEGER DEFAULT 0,
    PRIMARY KEY (Date, Hour)
  );
  ```
- Idempotent migration in both `engine/db.py` (engine boot) and
  `server/lib/db.js` (birdash boot, deferred-retry pattern). Either
  can create the table, the other no-ops.
- New `upsert_quality_events()` helper in `engine/db.py` that adds
  to existing counts on conflict.

### Frontend

- Pre-filter card now shows real numbers when `quality_events` has
  data, with per-counter rate as a percentage of total file decisions
  (processed + privacy + dog).
- Throttle card gets a `measured` badge with the engine's exact
  count when available, alongside the existing inferred 7d-vs-30d
  delta. Both surfaces cohabit so the user can compare.
- New `quality_source_measured` badge style (deeper green than
  `observed`) so the user reads "measured" as "ground truth" vs
  "computed-from-DB-rows".

i18n: 10 new keys × 4 langs.

## [1.43.0] — 2026-04-23

### Feat: Detection Quality page (Phase A)

New `Indicators → Quality` section that surfaces the reliability of
the inference chain. **Phase A**: read-only, computed from what's
already in the DB. **Phase B** (engine instrumentation, see
`docs/QUALITY_METRICS.md`) is gated on the spec staying authoritative.

The deliberate design call here is that there is **no single composite
"trust score"**. A 0-100 number gives the appearance of mastery
without informing decisions; 5 well-chosen cards each tell a
mechanism-specific story instead.

Page layout (top to bottom, ordered by actionability):

1. **Human review** (observed) — confirmed / doubtful / rejected /
   unreviewed split as a stacked bar, with a `→ Open Review page`
   link when the unreviewed count > 0. The page that turns the
   highest-leverage signal into an action.
2. **Cross-model agreement** (observed) — for each species, the
   share of Perch detections that also have a BirdNET detection of
   the same `Sci_Name` within ±3 s. Volume guard at 20 Perch hits
   minimum so low-sample species don't dominate. Mini-bar + sample
   size shown alongside every percentage.
3. **Pre-analysis filter impact** — placeholder card with a
   "not instrumented" badge. The structure is locked so Phase B
   drops in real numbers without changing the UI.
4. **Throttle effect** (inferred) — when `NOISY_THROTTLE_ENABLED=1`,
   shows the 5 noisiest species' last-7d rate vs prior-30d rate.
   Negative delta = damping ; positive = species genuinely more
   vocal.
5. **Daily volume by model** (observed) — stacked bar chart of
   detections per day, BirdNET vs Perch.

Honest labelling: every card carries a coloured `source` badge —
green/observed, amber/inferred, grey/not_instrumented (and Phase B
will add green/measured). The user always knows whether a number
reflects something the engine watched happen, or our reconstruction
after the fact.

`docs/QUALITY_METRICS.md` is the semantic spec for every counter
(when it increments, what it counts, what it doesn't, restart
behaviour). Phase B can't ship until any new counter has an entry
there.

i18n: 22 keys × 4 languages. Backend: new
`GET /api/quality?days=N&min_volume=N` route in `server/routes/quality.js`.

## [1.42.0] — 2026-04-23

### Feat: Purge page — single safe place to delete detections

`Réglages → Purge` (new entry under the System nav section) is now the
**only** UI for deleting detections + their MP3/spectrogram files. The
previous scattered delete buttons (per-row trash on `detections.html`,
bulk delete on `review.html`, delete-mode on `species.html`) have been
removed and replaced with `Manage in Purge →` shortcuts that pre-filter
the species.

Soft-delete with 90 d safety net:
- Trash action moves the row from `detections` to `detections_trashed`
  (same shape + `trashed_at` + `original_path`) AND mv's mp3/.png from
  `~/BirdSongs/Extracted/By_Date/<date>/<sp>/` to
  `~/BirdSongs/Trashed/By_Date/<date>/<sp>/` — same filesystem so it's
  an instant rename, no extra disk used during the move.
- Restore is the symmetric operation.
- A nightly cron hard-purges entries older than
  `BIRDASH_TRASH_RETENTION_DAYS` (default 90 d) + rm files. Idempotent.
- Each trash row shows a `⏰ Permanent removal in N d` countdown.

UI highlights (`public/purge.html`):
- Sticky filter bar: species autocomplete (matches active + trash
  combined), date range, confidence min/max, model substring,
  pagination size (10/50/100).
- Tabs: **Active** vs **Trash** with live counts in the badges.
- Each row: checkbox + 240×80 inline spectrogram PNG (Caddy-served for
  active rows, birdash-served for trash via `/api/purge/file`) + click
  → opens the existing `<spectro-modal>` with audio + filters/gain.
- Bulk actions: select-all-visible toggle, "Move to trash (N)" /
  "Restore (N)", "Empty trash" (requires typing `EMPTY` to confirm).
- Per-row trash/restore buttons for one-off cleanups.

Backend:
- `server/routes/purge.js` ships 6 endpoints: `GET /stats`, `GET /list`
  (filterable + paginated), `GET /species` (autocomplete), `GET /file`
  (serves trashed mp3/png — Caddy doesn't know about `Trashed/`),
  `POST /trash`, `POST /restore`, `POST /empty-trash`.
- New `detections_trashed` table created via deferred-retry on boot
  (CREATE TABLE wants an EXCLUSIVE lock — during dawn chorus the
  Python engine writes detections continuously and the 30 s
  busy_timeout was expiring before a free window opened, crashing
  birdash boot. The migration now retries every 30 s for up to
  30 min in the background after the server is listening).
- Daily retention cron wired into `server.js` startup with a 1 min
  initial delay.

Other pages:
- `detections.html`: per-row trash button removed; `deleteDet()`
  shortcut handler now redirects to `purge.html?species=<comName>`.
- `review.html`: kept the validation workflow (confirm / doubtful /
  reject + reject-by-rule), removed the bulk-delete + purge-rejected
  buttons. Replaced with a `Manage in Purge ({rejectedCount}) →`
  link that surfaces only when there's something to act on.
- `species.html`: removed the `Manage` modal trigger + delete-mode
  toggle. Kept the species notes + per-detection notes (those aren't
  destructive). Manage button now links to the species-filtered Purge
  page.

i18n: 27 new keys × 4 langs (fr/en/de/nl), all in parity.

## [1.41.0] — 2026-04-23

### Feat: multi-source audio P1 — Source column + recursive incoming watcher

Foundation for the upcoming multi-source feature (capture from multiple
mics in parallel, e.g. garden + feeder + nestbox). P1 ships the
infrastructure only — no UI yet, no supervisor — so existing single-mic
installs see zero behaviour change while the engine is ready to accept
per-source captures.

What changed:

- **Schema**: `detections.Source TEXT` column added. Idempotent
  migration runs in both `engine/db.py` (`init_db`) and
  `server/lib/db.js` (boot-time check via `PRAGMA table_info`). Existing
  rows stay `NULL`, treated as "legacy / single-source".
- **Engine**: `process_file()` now derives a source key from the
  recording's path relative to the incoming root —
  `incoming/foo.wav` → `None`, `incoming/garden/foo.wav` → `'garden'`.
  Source is passed through `_analyze_with_model` into each detection
  dict and lands in the new column.
- **Watcher** is now recursive (`recursive=True`). Per-source subdirs
  (`incoming/garden/`, `incoming/feeder/`) are picked up automatically
  the moment they exist. Files dropped directly in `incoming/` keep
  working unchanged.
- **Processed dir** mirrors the source: `processed/garden/foo.wav`
  instead of `processed/foo.wav` when source is set. Avoids basename
  collisions when two sources happen to rotate at the same second.
- **Startup file scan** + `_purge_processed` now use `os.walk` so
  per-source subdirs are handled identically to the legacy flat layout.
- **Secondary worker** queue items are 6-tuples now (added trailing
  source key). 5-tuple items from the rolling restart are still
  tolerated for one cycle.

Tests: 12/12 (added `test_source_persisted` + idempotent-migration test
that builds an old schema by hand and verifies init_db ALTERs it
without losing data).

To use multi-source manually right now: `mkdir incoming/garden`, point a
second `arecord` at it, restart the engine. P2 will ship a supervisor
that does this from a config file; P3-P4 will add the Settings UI and
filter widgets.

## [1.40.0] — 2026-04-22

### Refactor: engine.py split into focused modules

`engine/engine.py` had grown to **1631 lines** mixing audio I/O, model wrappers, SQLite, the watcher, BirdWeather upload, clip extraction, and the actual BirdEngine orchestrator. Hard to navigate, hard to review, hard to test in isolation.

Split into seven files (behaviour byte-identical, code moved not modified):

| File | Lines | Concern |
|---|---|---|
| `engine/engine.py` | 850 | `BirdEngine` class + `main()` + re-exports |
| `engine/audio.py` | 266 | `read_audio` · sound-level monitor · adaptive gain · audio_config + filter pipeline · `split_signal` |
| `engine/models.py` | 281 | TFLite wrappers (`MDataModel`, `BirdNETv1Model`, `BirdNETModel`, `PerchModel`) + `load_labels` / `load_language` / `get_model` factory |
| `engine/clips.py` | 137 | `_generate_clip_spectrogram` + `extract_clip` |
| `engine/birdweather.py` | 93 | `upload_to_birdweather` (FLAC + per-detection POST) |
| `engine/db.py` | 63 | `init_db` + `write_detection` |
| `engine/watcher.py` | 45 | `WavHandler` (rotates one-behind to avoid races) |

Backwards compat: `engine.py` re-imports each public symbol so `from engine import X` keeps working for `test_engine.py` and any external tooling.

### Feat: alert lifecycle log + UI history panel

Alerting was opaque before this — once an alert fired (or didn't), the only trace was a `console.log` line that journalctl rotated out within days. No way to answer "does this alert keep flapping?" or "which threshold needs tuning?".

- `recordAlertEvent(type, action, fields)` writes JSONL to `config/alerts.log` on every state transition. Actions captured: **sent**, **cooldown_blocked**, **streak_inc**, **streak_reset**, **send_failed**, **no_apprise_config**.
- Rotation: amortized trim every ~5 % of writes, keep last 1 000 lines.
- Writes serialized on a single promise chain so concurrent calls can't interleave.
- `GET /api/alerts/history?limit=N&type=X&action=Y` returns `{ events (newest first), total, types[], actions[] }`.
- New card in **Réglages → Notifications → Historique des alertes** with refresh + 2 filter dropdowns (auto-populated from the log) and a colour-coded sticky-header table — sent (red), streak_inc (amber), streak_reset (green), cooldown_blocked (grey), send_failed (dark red). Auto-loads when the user switches to the notif tab.
- 9 i18n keys × 4 languages.

### Fix: false "engine stopped" Apprise alerts on systemctl flakes

Three bugs in `server/lib/alerts.js` were producing spurious "service down" pages, the most recent at 06:01 during dawn-chorus inference burst when the engine was actually fine:

1. `execCmd` rejects on non-zero exit, but `systemctl is-active` exits 3 for inactive/failed/activating/deactivating/reloading and prints the actual state to stdout. The existing `if (state === 'failed' || ...)` branch was dead code — the promise rejected before reaching it.
2. The `catch` block treated every non-zero exit as "service down" and fired immediately, with no way to tell apart actually-down vs transient (`activating` during a normal restart) vs dbus/systemd glitches under load.
3. No debounce — a single bad read triggered the alert.

Fix:
- New `serviceState(svc)` helper uses `spawn` directly and **always resolves** with the state string (or `'error'` if systemctl can't be invoked at all), with a 5 s hard timeout.
- 2-strike debounce (`SVC_DOWN_REQUIRED_STREAK = 2`): only alert after two consecutive `inactive`/`failed` reads. Transient states reset the streak.
- Streak resets are logged (`[ALERT] svc streak reset`) so future false-positives can be diagnosed from the journal.

### Feat: ZRAM auto-tune for low-RAM Pis + UI panel

On Pi 3 (1 GB) and Pi 4 (2-4 GB), simultaneous BirdNET + Perch + Node + arecord + browser can OOM-kill the engine silently. Modern RPi OS does ship `systemd-zram-generator`, but defaults aren't tuned for our workload.

- New `scripts/configure_zram.sh` (idempotent): detects `/proc/device-tree/model` + `MemTotal`, picks **50 % of RAM on ≤2 GB**, **25 % on 3-4 GB**, **skip on ≥6 GB** (`--force` overrides). Auto-detects backend: `systemd-zram-generator` (preferred) writes `/etc/systemd/zram-generator.conf` with `compression-algorithm = zstd` + `swap-priority = 100`; `zram-tools` (legacy) writes `/etc/default/zramswap`. Reloads the right service. `--status` for inspection.
- Auto-called as a sub-step of `install.sh` step 6, non-fatal so it never blocks the install.
- New backend endpoints `GET /api/zram/status` + `POST /api/zram/configure`.
- New card in **Réglages → Services → ZRAM (swap compressé)**: host info, state badge, backend, device line (name · algo · disk size), live usage (data → compressed [ratio× ratio]), swap priority, host-specific recommendation, raw config in a `<details>` block, "Apply recommended config" button + "force" checkbox + result message, disable hint footer.
- 18 i18n keys × 4 languages.

### UI: dashboard right card +30 % visual comfort

The species photo + name on the live dashboard was the natural focal point but felt cramped at 170×170 next to the wider engine zone, and long species names ("Rougequeue à front blanc", "Mésange charbonnière", compound German/Dutch names) clipped at 1.3 rem.

- Card width 320 → 416 px (steals from `.bf-zone-engine` which is `flex:1`)
- Photo 170 → 220 px + radius 16 → 18
- Name font 1.3 → 1.7 rem with `overflow-wrap: break-word`
- Sci name 0.78 → 0.95, confidence circle 46 → 60 px, gap 1.1 → 1.4 rem
- Recent species strip now shows **7 thumbnails** (was 6) — fits cleanly in the new width

Mobile breakpoint untouched (collapses to a column with photo at 120 px regardless).

## [1.39.0] — 2026-04-22

### Feat: noisy-species throttle to stop dominant species flooding the DB

Common feeder species (Moineau domestique, Merle noir, Pouillot véloce on bird.local) were producing 10K+ detections/day each — burst-firing every few seconds, blowing past the 10K row limit on `/api/query`, filling 800 MB of birds.db, and burying interesting species in the leaderboards. Other implementations have a per-species cooldown for exactly this; we didn't.

Engine adds a non-invasive throttle in the inference loop (engine/engine.py):

- After a detection passes confidence + dual-confirm, check `_should_throttle(com_name, confidence)`:
  - **Bypass-confidence** (default **0.95**) — high-confidence calls always pass, never throttled
  - **Cooldown** (default **120 s**) — for sub-bypass calls, drop if the same species was kept less than `cooldown` seconds ago
- State lives in two in-memory dicts on the engine (`_throttle_last`, `_throttle_dropped`); no DB writes for dropped rows; bypass calls don't reset the cooldown
- Config hot-reloaded from `birdnet.conf` (~5 min cycle), no restart needed

Settings → Détection exposes a new card **Limite par espèce (throttle)** with enable checkbox + cooldown number input + bypass slider + (i) info button. Detailed help modal explains the mechanism, recommended values (60s/120s/300s for cooldown, 0.95/0.99/0.80 for bypass), and observability — full FR/EN/DE/NL i18n.

New keys in `/etc/birdnet/birdnet.conf`:

```ini
NOISY_THROTTLE_ENABLED=0          # off by default — opt-in
THROTTLE_COOLDOWN_SECONDS=120
THROTTLE_BYPASS_CONFIDENCE=0.95
```

### Tooling: retroactive cleanup script

`scripts/cleanup_throttle.py` applies the same rule to historical rows for users who already have a bloated DB. It walks detections chronologically, identifies what would have been throttled, and:

- Backs up `birds.db` via the SQLite online `.backup` API
- **Moves** (not deletes) matching mp3 + .mp3.png to a quarantine directory preserving the `By_Date/Species/` layout — same filesystem so it's an instant rename, no extra space needed during the operation
- Deletes the rows from `birds.db` in batches
- Prints exact restore commands

Flags: `--dry-run` (default), `--apply`, `--cooldown`, `--bypass`, `--from`, `--to`, `--species`, `--vacuum`. `--to` defaults to *yesterday* — never touches today's incoming detections.

Dry-run on bird.local (1.05M rows, all-time, defaults): would purge **689 799 rows** (~65 %) and quarantine **~256 GB** of audio. Per-species top: Pouillot véloce 115K, Mésange charbonnière 90K, Moineau domestique 78K, Merle noir 77K. Recommended workflow: `--from <30d ago> --apply` first, verify, then expand the window.

### Perf: weather page from timeout to instant

The `/birds/api/external/weather/*` endpoints were hitting the Caddy 30 s upstream timeout on bird.local — `weather-species-heatmap` alone took 43 s. EXPLAIN QUERY PLAN showed `idx_date_conf` covered (Date, Confidence) but the JOIN with `weather_hourly` required SCAN on 22K weather rows × SEARCH detections by date+confidence + per-row `CAST(SUBSTR(Time,1,2) AS INT)`.

Two-stage fix:

- **Expression index** `idx_date_hour_conf ON detections(Date, CAST(SUBSTR(Time,1,2) AS INT), Confidence)` — heatmap drops from 43 s → 12 s
- **5-min result cache** wrapping the 5 weather analytics endpoints (`condition-summary`, `species-by-condition`, `species-heatmap`, `match-summary`, `species-profile`) — warm requests now serve in <10 ms

Page audit also dropped the legacy "Top species by weather" card (redundant with the heatmap), reordered for clearer flow, and added a `corrHasSignal` guard that hides the correlation block when all three correlations are below the noise floor (|r|<0.2).

### Fix: spectrogram + dashboard-kiosk hitting query row limit

Both pages used `ORDER BY Time DESC` on a daily-detection query without a LIMIT. On a 11K-detection day this tripped the 10K cap on `/api/query`, producing HTTP 400. Capped to `LIMIT 5000` (more than enough for an interactive view) with `rows.reverse()` to keep chronological order.

## [1.38.0] — 2026-04-21

### Feat: dual-model cross-confirmation kills Perch false positives

Perch V2's softmax over 10,340 species produces characteristic false positives when the audio is dominated by low-frequency noise (wind, vehicle rumble, HVAC) — the model maps the energy to the "big bird" classes (Canada Goose, Grey Heron, Common Raven) at 0.5-0.85 confidence. A spot audit over ~500 nocturnal detections on bird.local showed these accounted for the bulk of overnight FPs on an otherwise quiet station.

Mitigation lands in the engine as a cross-confirmation rule:

- Perch detection with score **≥ `perch_standalone_confidence`** (default **0.85**) → accepted alone
- Perch detection with score in **[`perch_confidence`, 0.85)** → requires BirdNET to have scored the **same species** ≥ **`birdnet_echo_confidence`** (default **0.15**) on any 3 s chunk overlapping the Perch 5 s chunk by ≥ 1 s

The echo uses BirdNET's **raw per-chunk predictions** (top-20, pre-threshold) — so a weak 0.15 echo is enough to confirm a mid-range Perch hit. BirdNET itself is the reference model and is never filtered by this rule.

Engine implementation: `_analyze_with_model` now returns `(detections, raw_preds)` where `raw_preds` is `[(start_s, end_s, {sci: score, ...}), ...]`. Primary (BirdNET) `raw_preds` ride the secondary queue and feed the Perch call as `primary_raw_preds=`. The overlap match is computed on chunk timestamps (BirdNET chunks = 3 s, Perch = 5 s, boundaries don't align).

Settings → Detection exposes a new card **Confirmation bi-modèle** with a toggle + two sliders + three (i) tooltips explaining each rule (FR/EN/DE/NL). Defaults ship enabled.

Other hardening in the same push:
- **`PERCH_CONFIDENCE` default raised from 0.20 → 0.50** — the old value was pre-dual-confirm and let too much through even before the cross-check
- **Fixed a config file bug** — `/etc/birdnet/birdnet.conf` had `RANGE_FILTER_PERCH_EBIRD=0PRIVACY_FILTER_ENABLED=1` collapsed onto one line, silently breaking both parsers. Lines are now split; the eBird range filter also ships enabled by default since the infrastructure was already there
- **New cleanup script** (`scripts/cleanup_perch_fp.py`) for retroactively purging Perch false positives from `birds.db` + the associated MP3/PNG clips. Supports `--dry-run`, three rule flags (R1 threshold, R2 no-echo, R3 out-of-range eBird), and a `--skip-r2` conservative mode (recommended — retroactive R2 is stricter than the live rule because historical BirdNET rows only exist above its own 0.6 threshold)

On bird.local the conservative cleanup (`R1 + R3`) removed **9 770 rows** (~20% of Perch detections) and **19 452 MP3+PNG files** — all below the new 0.50 threshold or outside the local eBird species list. Live filtering confirmed active within 2 min of restart with 1-3 FPs rejected per 45 s cycle.

New keys in `/etc/birdnet/birdnet.conf` (all hot-reloaded by the engine within ~5 min, no restart needed):

```ini
DUAL_CONFIRM_ENABLED=1
PERCH_STANDALONE_CONFIDENCE=0.85
BIRDNET_ECHO_CONFIDENCE=0.15
```

## [1.37.0] — 2026-04-21

### Perf: centralized SQLite PRAGMA tuning adapted to host RAM

Audited the PRAGMAs birdash applies to its SQLite connections. The defaults from `better-sqlite3` already gave us `synchronous=NORMAL` and `cache_size=16 MB`, but `mmap_size` was disabled and `temp_store` spilled to disk — both leave performance on the table on Pi 4/5.

New `server/lib/db-pragmas.js` helper applies a consistent tuning to every connection (read, write, `birdash.db`, `taxonomy.db`, and the worker thread) and adapts to host RAM:

- **Pi 4/5 (≥3 GB)**: `cache_size = 64 MB`, `mmap_size = 256 MB`, `temp_store = MEMORY`, `busy_timeout = 30 s`
- **Pi 3 (<3 GB)**: `cache_size = 16 MB` (kept), `mmap_size = 0` (skipped — RAM too tight next to arecord), `temp_store = MEMORY`, `busy_timeout = 30 s`

Why these values:
- `synchronous = NORMAL` (no change, kept) — SQLite docs explicitly recommend it in WAL mode; 2-5× faster writes, only risk is losing the last ~1 s of transactions on power cut (acceptable — engine recreates within 45 s)
- `cache_size = 64 MB` — hot pages stay across queries; huge win on repeated aggregates over the same date window
- `mmap_size = 256 MB` — lets the OS page cache back the most-read portion of birds.db (currently ~750 MB on bird.local); sequential reads much faster
- `temp_store = MEMORY` — ORDER BY / GROUP BY / DISTINCT temp B-trees don't spill to disk
- `busy_timeout = 30 s` — aligned with Python engine (30 s) so Node reads tolerate long Python writes instead of raising "database is locked"

Bench (bird.local, Pi 5, birds.db ~750 MB, new `scripts/bench-sqlite.mjs`):

| Query | Baseline median | Tuned median | Δ |
|---|---|---|---|
| timeline-today | 59 ms | 58 ms | -3 % |
| top-species-30d | 1090 ms | **858 ms** | **-21 %** |
| species-detail-history | 324 ms | 308 ms | -5 % |
| hourly-activity-today | 55 ms | 54 ms | -2 % |
| distinct-species-30d | 1036 ms | 976 ms | -6 % |
| rare-species-1y | 2712 ms | **2317 ms** | **-15 %** |
| weather-cold-tolerance | 774 ms | 962 ms | +24 % * |
| weather-species-heatmap-top30 | 17323 ms | 20805 ms | +20 % * |
| first-last-by-species-1y | 2521 ms | 2395 ms | -5 % |

`* = noisy full-scan queries on the attached weather_hourly join. These analytics endpoints run once per user visit vs 25× in the bench; the variance is real (baseline max 20 s, tuned max 27 s — bird.local captures detections in parallel which contends for I/O).` The gain on the common read path (timeline, species detail, top species, rarities) is worth the occasional noisier analytics.

New `scripts/bench-sqlite.mjs` supports `--baseline` (conservative defaults, for before/after comparisons) and `--json` (for scripted diffs). Each query runs 25 times with 3 warmup runs discarded; reports min/median/p95/max.

## [1.36.0] — 2026-04-21

### Refactor: split server/routes/audio.js into 8 cohesive modules

`server/routes/audio.js` had grown to 1094 lines mixing 8 unrelated concerns (streaming, devices, profiles, calibration, monitoring, adaptive-gain, noise-profile, hardware boost). New contributors had to scroll through ~1000 lines to find where to add or fix anything audio-related.

Split into one thin dispatcher + 7 single-concern modules under `server/routes/audio/`:

| File | Lines | Responsibility |
|---|---|---|
| `audio.js` | 45 | Dispatcher — try each module in order, first match wins |
| `audio/_helpers.js` | 160 | Shared utilities (jsonConfigGet/Post, paths, whitelists, getRecentMp3s, readBoost) |
| `audio/streaming.js` | 193 | `/api/audio-info`, `/api/audio-stream`, `/api/live-stream`, `/api/live-pcm` |
| `audio/devices.js` | 218 | `/api/audio/devices`, `/api/audio/test`, `/api/audio/config` GET/POST, `/api/audio/boost` GET/POST |
| `audio/profiles.js` | 134 | `/api/audio/profiles` CRUD + activate |
| `audio/calibration.js` | 120 | `/api/audio/calibration/start` + apply |
| `audio/monitoring.js` | 147 | `/api/audio/monitor` SSE + `/api/audio/filter-preview` |
| `audio/adaptive_gain.js` | 142 | `/api/audio/adaptive-gain/state`, config GET/POST + background collector |
| `audio/noise_profile.js` | 109 | `/api/audio/noise-profile/record`, `/status`, DELETE |

Each module exports `handle(req, res, pathname, ctx)` — same signature as the old monolithic file. `adaptive_gain` also exports `shutdown()` (forwarded by the dispatcher) for the `setInterval`/arecord-child cleanup.

Pure code movement, zero behavior change:
- All endpoint URLs unchanged
- Auth logic unchanged
- Side effects (ALSA dsnoop generation on device change, recording-service restart) unchanged
- Tests 155/155 still pass
- Smoke 34/35 (only the unrelated overview MP3 404 we've been seeing for days)

Total: 1094 → 1268 lines (+16% — the overhead is per-module imports and module headers; each individual file is ~120-220 lines, navigable in one screen).

Why this matters: the project is open-source and aims to attract contributors. A 1000-line file with 8 mixed concerns is dissuasive — splitting by responsibility makes "where do I put this fix?" obvious.

`engine.py` (1573 lines) is the next refactor candidate — same approach, separate session.

## [1.35.0] — 2026-04-21

### Setup wizard — first-run onboarding modal

A 7-step modal guides new users (and existing ones via Settings → Station) through the essential configuration without forcing them to read pages of doc. Fully hardware-aware — detects the Pi model, RAM, sound cards, disks, and internet connectivity, then proposes adapted defaults the user can override.

**Backend** (`server/routes/setup.js`):
- `GET /api/setup/status` — `{ needed, completed_at, gaps }`. Setup is considered "needed" when no `config/setup-completed.json` flag exists, or `lat/lon=0/0`, or no audio device is configured.
- `GET /api/setup/hardware-profile` — Pi model + tag (pi3/pi4/pi5/other), total RAM, detected sound cards (USB-flagged for recommendation), block devices (external USB drives flagged), live Open-Meteo probe for internet status, plus computed model recommendations (Pi 5 + ≥4 GB → BirdNET FP16 + Perch FP16 dual; Pi 4 + ≥4 GB → + Perch INT8 dual; Pi 3 → BirdNET FP16 single).
- `POST /api/setup/complete` — applies all 5 categories of choices (location, audio, model, filters, integrations) in batch, writes `config/setup-completed.json` atomically. **Does not restart any service** — config goes to disk, the engine picks up changes at the user's next manual restart. Ongoing detections are not interrupted.

**Frontend** (`public/js/bird-setup-wizard.js`):
- 7 steps: Welcome → Location → Audio source → Detection model → Pre-filters → Integrations → Recap.
- Hardware-aware defaults seeded into every step from `/api/setup/hardware-profile` + current `birdnet.conf` values pre-loaded so re-runs aren't destructive.
- Per-step "Pourquoi ce réglage ?" expandable explanations educate new users.
- Audio step lists detected devices with USB/built-in badges and a "Recommended" pill on the auto-pick.
- Model step offers two simple choices (Single BirdNET vs Dual BirdNET+Perch) with hardware recommendation surfaced + "Advanced choices" expander revealing the full model picker.
- Pre-filters step exposes YAMNet privacy + dog-bark filters with GDPR-friendly defaults.
- Integrations step covers BirdWeather station ID + Apprise URLs (one per line), MQTT skipped (too complex for a wizard).
- Recap step shows all configured choices + clear note that nothing restarts automatically.
- Auto-trigger on overview.html mount when status is "needed" and not dismissed in this browser session.
- Re-run from Settings → Station → "Lancer l'assistant" — pre-loads current values, can be closed without applying.

**i18n**: ~80 new keys × 4 languages (fr, en, de, nl).

**Smoke**: bumped `scripts/smoke.mjs` `page.goto` timeout from 20 s to 45 s — pages now load more JS (weather chips, wizard) and the old timeout was tripping on `recordings.html`.

**SW v140**. Tests 155/155, smoke 35/35 green.

## [1.34.0] — 2026-04-21

### Custom weather search on weather.html (Phase B reimagined)

Phase B was originally planned as filters in detections.html, but the bird-vs-weather questions surface naturally on the weather page itself. New "Recherche par conditions" card lets ornithologists answer ad-hoc questions in seconds — no need to leave to a separate filter panel.

Backend:
- Extended `/api/weather/species-by-condition` with `hour_min`, `hour_max`, `date_from`, `date_to` (added to the existing temp/precip/wind/codes/conf params). All filters AND'd together, all optional.
- New `/api/weather/match-summary` endpoint — returns just `{detections, species}` totals for the live header counter, avoiding a row transfer just to count. Same filter shape as species-by-condition, parsed via a shared `parseWeatherFilters()` helper.

Frontend (weather.html):
- New card with 6 filter rows: temperature, precipitation, wind (range sliders), hour of day, date range, and conditions (8-checkbox WMO buckets). Each row has its own on/off toggle so an empty filter means "no constraint" rather than relying on default magic numbers.
- 4 quick presets at the top: **Grand froid** (-15…0°C), **Pluie soutenue** (≥2mm/h), **Aube dégagée** (5-9h, clear sky), **Pluie/Orage** (rain or storm codes). Click → form auto-fills.
- Live update with 300ms debounce + sequence-number race protection (older queries discarded if a newer one starts).
- Results: top 20 matching species with rank, common name, sci name, detection count, avg confidence. Click row → species page.
- Live header: `12,348 detections · 47 species` updates as you slide.
- URL params persistence via `history.replaceState` — every filter change updates the URL so links stay shareable. **Lien** button copies the current URL to clipboard.
- **CSV** export of matching species.
- 12 new i18n labels × 4 languages.

Architecture: shared `parseWeatherFilters()` keeps backend filter parsing in one place. Frontend `buildQuery()` mirrors it for URL/API serialization. Adding a new filter dimension means changing one place on each side.

This obsoletes the originally-planned phase B (filters in detections.html) — both would solve the same use cases but with a worse focus (per-detection rather than per-species).

## [1.33.0] — 2026-04-21

### Weather analytics: leaderboards, heatmap, per-species profile (Phase C)

Now that every detection has weather context, you can answer ornithological questions like "which species are still active when it's sub-zero?" or "what sings during heavy rain?" directly from the dashboard.

**4 new backend endpoints** (all JOIN active_detections × weather_hourly):

- `GET /api/weather/condition-summary?conf=0.7` — global counts of detections + distinct species per WMO category (clear, partly_cloudy, cloudy, fog, drizzle, rain, snow, storm).
- `GET /api/weather/species-by-condition?temp_min=&temp_max=&codes=&precip_min=&wind_min=&conf=&limit=` — top species matching arbitrary AND-combined weather predicates.
- `GET /api/weather/species-heatmap?top=30&bin_size=5&bin_min=-15&bin_max=35` — dense matrix: top-N species × temperature bins, suitable for heatmap rendering.
- `GET /api/weather/species-profile?species=` — per-species distribution across weather conditions + temp histogram + summary stats (avg/min/max temp, avg wind, % during precip).

**weather.html — 2 new sections:**

- **Activité par conditions météo** — 4 leaderboards in a responsive grid: cold tolerance (<0°C), storm singers (codes 95-99), heavy rain (≥5mm/h), strong wind (≥30km/h). Each shows top 10 species with click-through to species page.
- **Heatmap espèce × température** — top 30 species × temp bins from -15°C to +35°C in 5°C steps. Color gradient pale-green → green → amber → red-orange shows activity intensity. Sticky first column for horizontal scroll.

**species.html — new "Profil météo" panel:**

- 4 KPI cards: avg temperature, temp range (min…max), avg wind, % of detections during precipitation.
- Horizontal bar distribution across weather conditions (clear/cloudy/rain/etc.).
- Temperature histogram (10 bins from -15°C to +35°C).
- Hidden when the species has no detections with weather data.

13 new i18n labels per language (fr, en, de, nl). Backend queries use the existing `vdb` ATTACH (no schema changes). Architecture validated: lookup at query time over the `(date, hour)` PK index keeps queries under 1s on the Pi 5 even on 1M+ detections.

Phase C of three (badges → analytics → filters); next will be filterable views in detections.html.

## [1.32.0] — 2026-04-21

### Weather chips on detection lists (Phase A of weather audit)

The weather context that landed in 1.31.x is now visible everywhere a detection appears, not just inside the spectrogram modal.

New pieces:
- `GET /api/weather/range?from=YYYY-MM-DD&to=YYYY-MM-DD` returns all hourly snapshots in the range as a single response — a page with N detections gets weather for all of them in 1 round-trip instead of N.
- `BIRDASH.weatherCache` (Map) + `BIRDASH.loadWeatherRange(from, to)` — global in-memory cache with 5-minute TTL per range key, request deduplication for parallel callers, and silent degradation on network failures.
- New `<weather-chip :date :time :detailed>` Vue component, registered globally via the patched `BIRDASH.registerComponents`. Reads from the cache, renders nothing if the lookup misses. The `detailed` prop adds precip and wind when meaningful.
- Loaded into 23 pages via the same script-tag pattern as the spectro modal.

Pages now showing weather chips:
- `today.html` — chip next to the player meta
- `overview.html` — detailed chip (with precip + wind) on the featured-detection card
- `recordings.html` — chip on each recording row
- `rarities.html` — chip on each recent-rare-detection card
- `review.html` — chip on each flagged-detection meta line
- `favorites.html` — chip showing weather at the last detection of each favorite species

Pages still using their own fetch (no change): the spectro modal continues to fetch via `/api/weather/at` since it has no range context.

Phase A of three: badges everywhere → analytics → filters (per the ornithology roadmap).

## [1.31.1] — 2026-04-21

### Weather backfill via Open-Meteo archive API

The initial 1.31.0 release only backfilled 7 days, so detections older than a week showed no weather chip. The watcher now also runs a one-shot historical backfill via `archive-api.open-meteo.com` from the oldest detection in the DB up to ~6 days ago (the archive cutoff), chunked 1 year per request to keep responses sane. Hourly polling continues to cover the recent past.

On bird.local: 22,728 snapshots backfilled spanning Sept 2023 → April 2026 (~2.5 years of detection history) in three archive calls + one polite 500ms pause between chunks.

## [1.31.0] — 2026-04-21

### Per-detection weather context

Each new detection is now tagged with the weather conditions it was recorded in (temperature, humidity, wind, precipitation, cloud cover, pressure, weather code). Click any detection to open the spectrogram modal and see a compact weather chip next to the date/time — at a glance you know if the bird was singing in clear morning sun or under steady rain.

How it works:
- New `weather_hourly` table in `birdash.db` stores hourly snapshots indexed by `(date, hour)`.
- Background worker (`server/lib/weather-watcher.js`) backfills the past 7 days on startup, then polls Open-Meteo every hour for the last 24h. Free tier, no API key needed (~24 requests/day vs the 10K daily quota).
- New endpoint `GET /api/weather/at?date=YYYY-MM-DD&time=HH:MM:SS` resolves the timestamp to its hour and returns the snapshot, or 404 if the moment isn't yet covered (typical for very recent detections before the next hourly poll).
- Spectrogram modal: weather chip with WMO-code icon (☀ ⛅ ☁ 🌫 🌧 ❄ ⚡), temp in °C, plus precip and wind shown only when meaningful (precip > 0, wind ≥ 5 km/h).
- 8 new i18n labels per language (clear, partly cloudy, overcast, fog, drizzle, rain, snow, storm).

Idea inspired by audit of competitor projects in the Pi-based BirdNET dashboard space — first of three feature catch-ups (weather → setup wizard → multi-source audio).

## [1.30.1] — 2026-04-21

### Quality pass: CI, smoke filters, service-worker fixes

Round of housekeeping — no user-visible behaviour change, but the test harness, smoke tool, and offline cache are all tighter.

- **GitHub Actions CI** (`.github/workflows/ci.yml`) — `npm ci && npm test` on every push + PR to `main`. Catches silent regressions before they reach a Pi.
- **Test harness** — `npm test` now runs every `tests/*.test.js` file, not just `server.test.js`. The `safe-config` concurrency suite was never running before. Added `describe.skip` gates so integration suites that need Pi-only state (real `birdnet.conf`, `~/birdengine/models`, ALSA, etc.) self-skip on CI runners — the same `npm test` command works in both environments. Removed 4 zombie tests that referenced endpoints deleted in earlier refactors (`/api/detection-rules` GET/POST, `/api/detections-by-taxonomy`, `/api/photo-cache-stats`) — 155/155 green on Pi, ~140 green on CI (rest auto-skipped with reason).
- **`scripts/smoke.mjs`** — added `HTTP 502` / `HTTP 504` to console-error ignore list. These wrapper strings come from `birdQuery` when Caddy cancels the upstream during a navigation, not from actual backend failures. Smoke now reports 35/35 pages clean.
- **`public/sw.js`** — two real bugs fixed in the service worker:
  - Species photo cache was **unreachable**: the `/birds/api/photo` cache-first branch sat *after* a blanket `/birds/api/` early-return, so it never executed. Moved the photo check above the early-return — bird photos now genuinely cache in the service worker.
  - Removed unused `staleWhileRevalidate` helper (dead code).
  - Cache bumped to `v130`.

## [1.30.0] — 2026-04-20

### Bundled real BirdNET FP16 model — FP16 selection is no longer a lie

`download_birdnet.sh` only ever downloaded the FP32 model and created a `BirdNET_GLOBAL_6K_V2.4_Model_FP16.tflite → FP32.tflite` symlink for engine name compatibility. So users picking "FP16" in the Settings model picker were silently running FP32 inference (50 MB binary instead of 26 MB, no smaller-RAM / faster-load benefit).

Now:
- The real FP16 model (~26 MB) is bundled in `engine/models/` (gitignore exception, same pattern as `yamnet.tflite`)
- `download_birdnet.sh` prefers the bundled binary, falls back to the symlink only if the file is missing (older clones)
- `update.sh` syncs the FP16 to legacy `~/birdengine/models/` install layouts on every update — replaces an existing symlink properly via `cp --remove-destination` (without it, `cp -f` would follow the symlink and overwrite FP32)
- mickey, biloute, and any future install pick this up automatically through the in-app update flow — no SSH push, no model re-download

Real-world impact: FP16 is ~50 % smaller on disk and loads faster, with identical inference accuracy. The speed gain on inference itself is modest on Pi 3 / 4 ARM (XNNPACK still upcasts internally) but the smaller RAM footprint matters when several models share a 1 GB Pi 3.

## [1.29.3] — 2026-04-20

### Fix: 0-byte MP3 clips left behind by ffmpeg crashes (esp. Pi 3 / SD card)

The dashboard would show "Erreur de décodage audio" for some detections forever. Root cause: `extract_clip` runs ffmpeg as a subprocess, and on resource-constrained hosts (Pi 3 + SD card, OOM killer, broken pipe) ffmpeg can crash *after* opening the output file but *before* writing any data — leaving a 0-byte MP3 (and sometimes a 0-byte spectrogram PNG) on disk. The error was logged but the empty file persisted: every dashboard click on that detection then re-tried the decode and failed.

Surfaced on mickey.local (Pi 3, SD-card-only): `Content-Length: 0` on the served MP3.

Two-part fix in `engine.py`:
- `extract_clip` now (a) deletes any 0-byte output on ffmpeg failure, (b) verifies a non-zero file size after a "successful" return — some failure modes return 0 but write nothing, (c) cleans up after `subprocess.TimeoutExpired` too (logged as likely SD-card I/O saturation).
- New `_sweep_empty_clips()` runs once at engine startup, walking `~/BirdSongs/Extracted/By_Date/` and removing any 0-byte `*.mp3` / `*.png` files. Bird discovered 24 historical leftovers on first deploy.

mickey will pick this up on its next in-app update — no SSH push.

## [1.29.2] — 2026-04-20

### Bug-hunt sweep across today's work

Two regressions surfaced when auditing today's changes end-to-end:

- **`sqlite3.OperationalError: database is locked`** in the Perch worker. Cause: Python's default `sqlite3.connect` uses a 5 s timeout, same as Node's `busy_timeout`. When birdash's writer (aggregates rebuild, alert queries) holds the lock for >5 s during a Perch insert, the engine raises and the in-flight detections lose their MP3 clips. Fix: `sqlite3.connect(timeout=30)` + `PRAGMA busy_timeout=30000` so the engine is the patient party.

- **`birdengine-recording` restarts on every Save click.** The 1.29.1 hook fired whenever `RECORDING_LENGTH` was in the validated payload — but the settings UI re-sends the full key set on every save. Each click caused a 5–7 s gap in audio capture even when the value hadn't changed. Fix: snapshot the previous value via `parseBirdnetConf()` before writing, only restart if `prev !== new`.

Both fixes verified live: 0 DB locks since deployment, sound-level monitor still flowing, settings save no longer interrupts recording.

## [1.29.1] — 2026-04-20

### YAMNet pre-filter UX polish + recording length actually configurable

- **Privacy filter description** no longer hard-codes "30 s" — it now correctly says "the audio clip" without claiming a fixed duration. The chunk length is whatever the user has set for `RECORDING_LENGTH` (default 45 s).
- **(i) help buttons** on the Privacy and Dog filter cards in Settings → Detection → Filtres de pré-analyse. Each opens the standard help modal with full explanation of: what the filter does, how the threshold works (with 0.30 / 0.50 / 0.70 examples), what the cooldown / delete-WAV options imply, and recommended values.
- **`RECORDING_LENGTH` is now actually applied**. The setting and validator existed since forever, but `record.sh` hard-coded `RECORDING_LENGTH=45` and ignored `birdnet.conf`. Now `record.sh` reads the conf value (with fallback to 45 s), and changing it via the UI restarts `birdengine-recording` automatically so the new chunk length takes effect on the next recording cycle.
- `update.sh` extended to sync `record.sh` to `$HOME/birdengine/` for legacy install layouts (preserves executable bit).
- 4-language i18n (FR/EN/DE/NL) for the help modal content.

## [1.29.0] — 2026-04-20

### Sound-level alerts (mic dead / clipping)

Closes the loop on the Leq monitor added in 1.28.0 — the station now notifies via Apprise when the audio input goes abnormal.

- **Silent microphone**: energy-average Leq ≤ `-90 dBFS` (default) sustained for 15 min (default) → Apprise notification. Catches an unplugged USB mic, a muted card, a failed cable, or a boom stand that fell into a foam pad overnight.
- **Clipping / overdriven**: energy-average Leq ≥ `-5 dBFS` (default) sustained for 15 min → Apprise notification. Catches overdriven input: wrong gain after a calibration, mic moved next to a fan, electrical interference.
- All three values are configurable in Settings → Notifications → Alertes système.
- Skips when no recent data (< 60 % of window covered or last reading > window old) — avoids a false "silent" spam at engine restart. The existing `svc_birdengine` alert already covers engine-down.
- Uses the standard 10 min same-type cooldown; Apprise config / tags shared with all other system alerts.
- i18n for all 4 message strings (titles + bodies) in EN / FR / DE / NL.

Also fixed an import bug in `alerts.js` that silently broke *every* system alert: `fs`, `fsp`, and `BIRDNET_CONF` were referenced but never required. Every check threw a caught ReferenceError and returned. Adding explicit imports at the top of the file brings back temperature, disk, RAM, backlog, and no-detection alerts.

New config keys in `birdnet.conf`:
- `BIRDASH_ALERT_ON_SOUND` (0/1, default 1)
- `BIRDASH_ALERT_SOUND_LOW_DBFS` (default -90)
- `BIRDASH_ALERT_SOUND_HIGH_DBFS` (default -5)
- `BIRDASH_ALERT_SOUND_SUSTAINED_MIN` (default 15)

## [1.28.2] — 2026-04-20

### Fix: missing MP3 clips for Perch detections after engine restart

"Erreur de décodage audio" on the spectrogram modal. Cause: post-processing for the secondary model (Perch) was spawned as a daemon thread but — unlike the primary model — was not tracked in `self._post_threads`. So when the engine received SIGTERM (update, restart, settings reload), the shutdown handler only waited for primary-model post-processing and exited while Perch's `extract_clip` was still running, killing the daemon thread mid-ffmpeg. Perch detections were already written to the DB, but the MP3 clips were never produced → the dashboard showed the detection but the spectrogram modal reported a decode error.

Fix: track secondary post-threads in `_post_threads` as well (guarded by a new `_post_lock` since primary and secondary workers both append). Shutdown join timeout bumped from 10 s to 30 s to give room for ffmpeg + spectrogram generation on files with many detections.

Existing orphan references (detections in the DB whose MP3 was lost to this bug before the fix) remain. They're rare — expect a sprinkle per engine restart prior to 1.28.2. The dashboard degrades gracefully (error overlay in the modal), no other functional impact.

## [1.28.1] — 2026-04-20

### Fix: engine was analyzing only ~2 s out of every 45 s recording

The Sound-level monitor added in 1.28.0 surfaced a long-standing bug. `WavHandler.on_created` fired the moment arecord opened a new WAV file — *while it was still being written*. The "wait for stable size" loop in `process_file` (5 × 0.3 s = 1.5 s of waiting) gave up before the file was complete, so `sf.read()` only saw the first ~2 seconds. BirdNET / Perch then ran inference on that 2-second slice and shutil.move'd the (still being written by arecord) file to processed/ — where it grew to its full 45 s after the move, but inference had already happened.

Effect: ~95 % of every 45 s recording was never analyzed. Bird calls in seconds 2-45 of any file were silently dropped before they ever reached the model.

Fix: rotate-on-rotation. When on_created fires for file N+1, file N is *guaranteed* complete (arecord just closed it before opening N+1). `WavHandler` now keeps one "pending" path and processes the *previous* file on every rotation. Startup scan defers the most recent file if its mtime is < 3 s old (probably mid-write).

The wait-for-stable-size loop in `process_file` is simplified to a single 0.5 s sanity check (for the rsync multi-Pi case where atomicity isn't guaranteed).

You should see more detections per file going forward, especially for sparse-but-loud events that were falling in the dropped 43 seconds. No setting to change.

## [1.28.0] — 2026-04-20

### Live sound-level monitor (Leq / peak in dBFS)

Adds per-chunk acoustic health telemetry so you can spot wind, traffic, a dead mic, or silent overnight hours at a glance.

- New `compute_sound_level()` + `record_sound_level()` helpers in `engine.py` — RMS and peak in dBFS, computed on the raw signal before adaptive gain or filters (reflects what the microphone actually captured)
- Rolling ring buffer written to `config/sound_level.json` (last 120 readings ≈ 90 min at 45 s/chunk), atomic replace to avoid partial reads
- New Prometheus gauges in `server/lib/metrics.js`: `birdash_sound_leq_dbfs`, `_peak_dbfs`, `_leq_1h_avg_dbfs` (energy-average), `_last_reading_age_seconds`
- New `GET /api/sound-level` route serving `current + avg_1h + buffer` for the UI
- New "Niveau sonore (en direct)" card at the top of Settings → Audio: big Leq readout, peak, 1 h average, live sparkline (60 last points), auto-refresh every 5 s while the tab is open
- i18n keys in 4 languages, note about dBFS being uncalibrated (trend-tracking, not SPL)

Overhead: a few µs per WAV (numpy vectorized RMS on ~2 M samples). Runs unconditionally — no setting to toggle, no measurable cost.

## [1.27.0] — 2026-04-20

### Privacy filter + dog bark filter (YAMNet pre-analysis)

Two new opt-in filters that run BEFORE BirdNET / Perch inference, powered by Google's YAMNet (AudioSet, 521 audio classes, 4 MB TFLite). One model, two use cases:

- **Privacy filter (RGPD-friendly)**: human voice in the recording → drop the entire detection pass. By default the WAV file is also deleted from disk so no recording of the human ever leaves the station. Toggle in Settings → Detection → "Filtres de pré-analyse" with adjustable threshold.
- **Dog bark filter**: bark / howl / growl detected → drop the recording AND start a configurable cooldown (default 15 s) during which no detections are recorded. Stops the cascade of false positives that dogs trigger across consecutive recording windows.

Implementation:
- New `engine/yamnet_filter.py` wrapper — loads the TFLite model once, exposes `analyze(samples, sr)` returning `(voice_score, dog_score, top_label, top_score)` over 3 non-overlapping 0.975 s windows (max-aggregation per class)
- New `engine/models/yamnet.tflite` (4 MB, Apache 2.0, sourced from Google's MediaPipe public bucket) and `yamnet_class_map.csv` (521 labels)
- `engine.py` runs YAMNet on the raw audio BEFORE adaptive gain / filters / inference, so we classify what the user actually recorded
- ~30 ms added latency per file on Pi 5 — negligible vs the ~1.5 s BirdNET inference
- New validators in `config.js`: `PRIVACY_FILTER_{ENABLED,THRESHOLD,DELETE_AUDIO}`, `DOG_FILTER_{ENABLED,THRESHOLD,COOLDOWN_SEC}`
- New "Filtres de pré-analyse" card in Settings → Detection — sliders, toggles, RGPD warning, latency hint, all in 4 languages
- `update.sh` syncs `yamnet_filter.py` + the model files to `$HOME/birdengine/` for legacy install layouts

## [1.26.0] — 2026-04-20

### Range Filter — visibility for BirdNET, new eBird filter for Perch

The BirdNET MData range filter was already there (engine.py uses `species_list` from the MData TFLite to drop out-of-region predictions, configurable via `SF_THRESH`), but the user couldn't see what it was doing. Perch had no equivalent at all.

**Part A — visibility (BirdNET MData)**:
- New `engine/range_filter_cli.py` — standalone Python that loads MData TFLite for given lat/lon/week/threshold and prints the expected species list as JSON
- New `GET /api/range-filter/preview?week=N&threshold=T` route — runs the CLI, caches 5 min by (lat, lon, week, threshold, lang)
- Settings → Detection → **Range Filter** card: live count "✓ 156 species expected here in week 16" + collapsible full list (sci + com names), refreshes when you move the SF_THRESH slider (debounced 500ms)
- Existing `SF_THRESH` slider preserved with the same range/step — UI just got a brain

**Part B — eBird filter for Perch**:
- New opt-in flag `RANGE_FILTER_PERCH_EBIRD=0/1` in `birdnet.conf`. When enabled, engine.py loads `config/ebird-frequency.json` (already maintained by birdash) at startup and drops Perch predictions whose `sci_name` isn't in the local eBird "recent observations" set. Stops Perch from reporting tropical species in Belgium.
- mtime-based reload of the eBird map so engine picks up daily refreshes without restart
- Fail-open: no eBird data → no filtering (better than silently dropping every Perch detection)
- New "Filtre eBird pour Perch" card in Settings → Detection with the toggle and a warning when no eBird API key is set
- New validator `RANGE_FILTER_PERCH_EBIRD` in config.js

**Update.sh fix**:
- Engine `.py` files are now rsynced to `$HOME/birdengine/` on update if the systemd service points there (legacy install layout). Prevents the "git pull but the engine still runs the old code" trap.

## [1.25.1] — 2026-04-20

### Auth fixes — no more lockout, login page text resolved
- **Fail-safe**: if `AUTH_MODE` is set to `protected` or `public-read` but no credentials are configured (no username + password hash), the gate now degrades to `off` and logs a warning. Picking a protected mode without setting a password used to be an instant permanent lockout — you couldn't reach Settings to unset it. Fixed.
- **Login page i18n**: the page used `BIRDASH.t` and `BIRDASH.i18nReady` which don't exist. Switched to `useI18n()` (the proper composable) and `BIRDASH.ready` (the actual promise name), so labels render translated instead of showing raw `auth_login_title` / `auth_username` keys.
- Service worker bumped to `birdash-v123` to flush the broken cached `login.html`.

## [1.25.0] — 2026-04-20

### Auth & access control (opt-in, single-user, three modes)

The killer feature for actually exposing your station to the internet — show your birds to friends without giving them admin rights.

- **Three access modes** in Settings → Station → Security:
  - `off` (default, unchanged) — LAN-trust, no auth, current behavior
  - `protected` — login required for everything
  - **`public-read`** — visitors can browse detections, species, stats and audio anonymously; login required only to change settings or access sensitive data (`/api/settings`, `/api/logs`, `/api/backup*`, `/api/audio/devices`, `/api/audio/profiles`)
- New **sober login page** (`/birds/login.html`) — fully integrated with the active theme, shows station name + brand, rotating-key icons, redirect-back parameter
- **Header indicator** on every page (when AUTH_MODE != off): green pill with username + logout button when signed in, gray "visitor (read-only)" pill + login button otherwise
- **HMAC-signed session cookies** (no DB session table to manage). Secret auto-generated on first use into `AUTH_SECRET`, rotate it to invalidate every cookie. Configurable session duration via `AUTH_SESSION_HOURS` (default 7 days)
- **bcrypt** password hashing (10 rounds) via the pure-JS `bcryptjs` (no native build dance on Pi 3)
- **Login attempts rate-limited** 5/min/IP with constant-time username comparison so a wrong username can't be distinguished from a wrong password
- **`BIRDASH_API_TOKEN` (Bearer) still works** in parallel for cron / scripted automation — useful when you want both browser auth and machine auth on the same station
- **Global fetch interceptor** in `bird-vue-core.js` — any 401 from a non-auth endpoint triggers an automatic redirect to `/login.html?redirect=<current>`, so users land on the form instead of an empty page
- **Settings card** in Station tab: 3-mode picker with descriptions, username + password (set/change with current-password verification), link to the Cloudflare Tunnel mini-guide in the README
- New `/api/auth/{login,logout,status,set-password}` endpoints
- Cloudflare Tunnel mini-guide in the README — the no-port-forward, free-TLS path to a public station

## [1.24.0] — 2026-04-20

### Prometheus metrics endpoint
- New `GET /metrics` (and `/api/metrics`) serves Prometheus exposition format — point Grafana / Prometheus / VictoriaMetrics at `http://your-pi.local/birds/metrics` and you have a scrape target
- Custom gauges: `birdash_detections_total`, `birdash_detections_today`, `birdash_detections_last_hour`, `birdash_species_today`, `birdash_species_30d`, `birdash_last_detection_age_seconds`, `birdash_db_size_bytes`
- System gauges: `birdash_cpu_temp_celsius`, `birdash_cpu_usage_percent`, `birdash_memory_{used,total}_bytes`, `birdash_disk_{used,total}_bytes`, `birdash_fan_rpm`, `birdash_system_uptime_seconds`
- Feature toggles: `birdash_feature_enabled{feature="mqtt|notifications|dual_model|birdweather|weekly_digest"}`
- Standard Node.js process metrics (`birdash_node_process_*`, `birdash_node_nodejs_eventloop_lag_seconds`, GC, heap) under the `birdash_node_` prefix
- All gauges refreshed lazily on each scrape (sub-millisecond) — no background timer
- `birdash_version_info{version="x.y.z"}` always 1, useful for `count(birdash_version_info) by (version)` style queries
- New `prom-client` npm dependency (~50 KB)

## [1.23.0] — 2026-04-20

### MQTT publisher (Home Assistant ready)
- New **MQTT card** in Settings → Notifications: broker host, port, optional username/password, topic prefix, QoS (0/1/2), retain flag, TLS toggle, minimum confidence slider, Home Assistant auto-discovery toggle, and a one-click Test button
- New backend module `server/lib/mqtt-publisher.js` polls the detections DB every 15 s and publishes one JSON message per detection to `<prefix>/<station>/detection`
- Retained `<prefix>/<station>/last_species` topic gives Home Assistant a ready-to-use sensor for the most recent bird without any template work
- Last Will & Testament publishes `<prefix>/<station>/status` = `online`/`offline` so HA shows the station as unavailable when birdash is down
- Optional **HA MQTT discovery** auto-creates two sensor entities (`Last species` + `Last confidence %`) under a `BirdStation <name>` device — drag-and-drop into any dashboard
- Reconnect with exponential backoff (2 s → 60 s) and clean disconnect on settings change
- New `POST /api/mqtt/test` endpoint connects, publishes a synthetic message to `<prefix>/<station>/test`, disconnects, returns the broker result
- `mqtt` npm dependency added — installer picks it up automatically on update via `npm install`
- Service worker bumped to `birdash-v121` so the new i18n keys load on first reload

## [1.22.2] — 2026-04-19

### Station tab layout polish
- Location card becomes a flex column — the map grows vertically to fill the remaining space instead of staying fixed at 240 px, eliminating the empty gap between the coordinate row and the card bottom
- Right column card gap reduced from 1 rem to .6 rem so Language / BirdWeather / eBird sit closer together

## [1.22.1] — 2026-04-19

### Fixes to the Region & units card
- Prefs now reach the Station tab: the refs (`unitsPref`, `timeFormatPref`, `dateFormatPref`, `weekStartPref` + matching `eff*` computeds) were added to the root `settingsCtx` provide, not just the root return — the async child component renders `settings/station.html` via `inject('settingsCtx')`, so the selectors were binding to `undefined` and appeared empty
- Labels wrap above each selector instead of inline — `.set-label` is a `<span>` inline by default; added `display:block;margin-bottom:.3rem` so the four selects stack vertically like the rest of the form
- New hint under the card title clarifies that region prefs apply immediately (they persist to `localStorage`, not `birdnet.conf`, so Save stays inactive) — new i18n key `set_region_instant` in fr/en/de/nl

### Station tab layout
- eBird card moved from a separate row below the grid into the right column beneath BirdWeather
- eBird uses `flex:1` + `margin-top:auto` on the "Get API key" link so its bottom aligns with the Location card on the left (map grows to match the taller right column)

## [1.22.0] — 2026-04-18

### Locale-aware units & formats
- New **"Région & unités"** card in Settings → Station with four preferences:
  - **Unit system** (auto / metric / imperial) — auto-detected from `navigator.language` (US / LR / MM → imperial, rest → metric)
  - **Time format** (auto / 24h / 12h)
  - **Date format** (auto / DD/MM/YYYY / MM/DD/YYYY / ISO)
  - **First day of week** (auto / Monday / Sunday) — drives the calendar grid and the weekly aggregation in `bird-queries.js`
- Prefs persist in `localStorage` (client-side, per-viewer) like `theme` / `lang`; `auto` clears the key
- Reactive: changing a preference updates every template that calls `fmtTemp()` / `fmtWind()` / `fmtSize()` / `fmtDate()` / `fmtTime()` without a reload
- New `useFormat()` composable (inlined in `bird-vue-core.js`) exposes: `fmtTemp`, `fmtWind`, `fmtPressure`, `fmtSize`, `fmtDate`, `fmtTime`, `fmtDateTime`, `fmtNumber`, `fmtPercent`, `firstDayOfWeek`, `unitLabel`
- `registerComponents(app)` now injects all formatters into `app.config.globalProperties` — pages can `{{fmtTemp(x)}}` directly without touching their `setup()`
- `fmtDate` / `fmtTime` backward-compatible with the previous string signatures from `bird-shared.js` (the re-exports on `BIRDASH.*` now point at the locale-aware versions)
- Weather (°C / km/h), overview kiosk strip, liveboard, dashboard-kiosk, system health temp, file-size displays in Settings & System, and the Calendar week layout all migrated
- Weather `weather_best` / `weather_best_full` i18n keys de-unitized — callers pass pre-formatted strings via `fmtTemp` / `fmtWind`
- Imperial unit deductions in weather chart convert `°C → °F` and `km/h → mph` at render; axis titles + tooltip labels follow `unitLabel('temp')` / `unitLabel('wind')`

### Header
- "Nom du site" (`SITE_NAME`) now drives the sub-line instead of the hardcoded `Heinsch (BE)` (replacement of brand-name → site-name after user correction)

### Deferred
- Notification threshold inputs in `settings/notif.html` still hardcode `°C` for the value label — threshold is always stored in Celsius, the display unit mismatch is minor and the conversion needs a round-trip proxy that's out of scope for this pass
- `recordings.html`, `settings/audio.html`, `spectro-test.html` keep their local `KB / MB` math (low traffic, self-contained)

## [1.21.4] — 2026-04-18

### Header station identity
- Richer identity line in the header: `Poste bioacoustique · Heinsch (BE) · 49.6700° N / 5.8267° E · Alt. 280 m · v1.21.4`
- Altitude rendered dynamically from new `ELEVATION` setting (hidden when unset)

### New setting: `ELEVATION`
- New field in **Settings → Station** next to latitude/longitude
- Stored in `birdnet.conf` (validated server-side, range −500 to 9000 m)
- i18n in fr/en/de/nl (`set_elevation`) + help-text with link to topographic-map.com
- Not used by the detection engine — display-only; mirrors the lat/lon sync pattern minus the `config.toml` side

### Colonial theme (1.21.0 → 1.21.3)
- New `data-theme="colonial"` — 1930 field-notebook carnet aesthetic (IM Fell English typography, paper-grain cards, moss/ochre/rust/berry accents)
- Theme-dot swatch in the picker uses 3 earth bands + a tiny red stamp dot so the preview reflects the palette
- Body background: aged parchment (not dark wood) — legible contrast preserved
- Nav / header / button contrast: `--bg-deep` raised to paper-3 and primary-button text forced to paper so button labels stay readable on moss

### Kiosk (1.20.8)
- `dashboard-kiosk.html` widens the "Dernières observations" pool from 80 → 500 rows so confidence-filtered dedupe reliably surfaces ~10+ species

### Config sync (1.20.7)
- `writeBirdnetConf` now mirrors `LATITUDE` / `LONGITUDE` to `engine/config.toml` alongside the existing `MODEL` / `CONFIDENCE` sync, keeping the detection engine aligned with the dashboard settings

## [1.5.50] — 2026-04-12

### One-line install
- `curl -sSL .../bootstrap.sh | bash` — fully automated, zero-touch installation
- GeoIP auto-detection of latitude, longitude, and language (via ipapi.co)
- BirdNET V2.4 auto-downloaded during install (CC-BY-NC-SA 4.0 license shown)
- Perch V2 model variant auto-selected per Pi hardware (INT8/FP16/FP32)
- ALSA dsnoop for shared microphone access (recording + dashboard preview simultaneously)

### In-app updates
- Red banner with version number when updates are available (e.g. v1.5.30 → v1.5.48)
- One-click **Install now** with live progress and categorized release notes
- **Later (24h)** / **Skip** snooze options (server-side, persistent across browsers)
- `scripts/update.sh` with auto-migrations, selective service restarts, conflict resolution

### Species sharing
- Share modal with photo + pre-formatted message (🐦 + stats + Birdash promo)
- 7 targets: clipboard (text + image), native share API (with photo on mobile), SMS, WhatsApp, X, Mastodon, Email
- Localized share text in FR/EN/DE/NL with hashtags

### Data integrity (4-round QA audit)
- **safe-config.js** — centralized per-file mutex + atomic write for all 13 config files
- **active_detections VIEW** — rejected detections excluded from all statistics via SQLite ATTACH + TEMP VIEW
- **Confidence filter** applied uniformly to all 70+ queries (was missing in 7 species/overview queries)
- **Aggregates count_07** column — per-detection filtered count replaces the flawed avg_conf proxy (closed 28% gap)
- **UTC→local date fix** — `server/lib/local-date.js` canonical helper replaces 8 toISOString() bugs
- **Cache invalidation** after every mutation (delete, validate, favorite toggle)
- **160 automated tests** including 5 cross-page coherence invariants

### Rarity (eBird-based)
- Species rarity from eBird regional observations (30 days, 25 km radius)
- Conservative fallback: local heuristic only after 30+ days of data
- Fresh installs show 0 rare species (not every species flagged as rare)

### Metric honesty
- Weather correlation: weak r values (|r| < 0.2) hidden, permanent "association ≠ causation" caveat, minimum n≥10
- Confidence: tooltip warning that BirdNET (sigmoid) and Perch (softmax) scores are not directly comparable
- Tooltips on "Rare" (eBird contextual), "Activity" (detection count, not diversity), "Top species" (by volume)

### i18n consolidation
- Single source of truth: inline FR dict moved to `fr.json` (loaded at runtime like en/de/nl)
- `scripts/check-i18n.js` — drift prevention tool (coverage gaps + orphaned t() calls)
- 1155 keys × 4 languages, all aligned
- Legacy `bird-i18n.js` deleted

### Phenology picker
- Custom dropdown with search filter, detection count per species, sorted by frequency
- Species below confidence threshold excluded from picker

### Moon phase
- Standard 8-emoji Unicode set (🌑→🌘) on timeline canvas + header badge

### Model names
- Migration 003: normalized `Perch_v2` → `perch_v2_original`, `Perch_v2_int8` → `perch_v2_dynint8`
- `BirdNET_GLOBAL_6K_V2.4_Model_FP32` added to MODEL_LABELS
- Auto-swap secondary model when it collides with the changed primary

### Settings reliability
- Model badge refreshes on save (no page reload needed)
- `config/adaptive_gain.json` untracked (runtime state, was blocking git pull)

## [1.2.0] — 2026-04-07

### New Pages
- **Phenology calendar** (`phenology.html`) — observed phenology per species
  - 3 view modes: Presence / Abundance / Hourly activity
  - 53-week ribbon visualization filling card width
  - Inferred phases from local detections only:
    - Active period (first → last week with detections)
    - Peak abundance (top quartile weeks)
    - Dawn chorus dominance (>70% detections in 4-8h)
    - First / last observation dates
    - Migrant probability (continuous absence > 4 weeks)
    - Resident probability (≥40 active weeks)
  - Honest disclaimer: phases inferred from station data, not biological reference
  - Accessible via Indicators nav section + species page action card
  - URL parameter `?species=X` for direct linking
  - 5 new SQL queries in `bird-queries.js`

### Lucide Icon System
- New `bird-icons.js` (98 Lucide SVG icons, ISC license)
- New `<bird-icon name="..." :size="18">` Vue component
  - Inline SVG via template ref + onMounted innerHTML (proper SVG namespace)
  - Color via `currentColor`, size via prop
- Migrated 280+ emoji icons to Lucide across all 23 pages:
  - Main navigation (6 sections, 24 items)
  - Mobile bottom nav + drawer
  - Settings tabs (10) + System tabs (6) + backup destinations (5)
  - Dashboard Bird Flow (KPIs, quick nav, zones)
  - Action cards (Phenology + Deep Analysis on species.html)
  - Phenology phase cards
- Kept as emoji intentionally:
  - Unicode symbols ✓ ✕ ✗ ★ ☆ ⚠ ⚙
  - Moon phases 🌕🌑🌒…🌘 (timeline astronomical)
  - Weather emojis ☀🌦🌧💨🌬 (color-coded, semantic)
  - 🍓 Raspberry Pi indicator

### Unified Notification Bell
- Single notification center grouped by severity (replaces separate update button)
  - 🔴 **Critical**: GitHub update available, pipeline blocked (backlog > 20 + lag > 5 min)
  - 🟠 **Warning**: review queue pending, pipeline slow (backlog > 5 or lag > 60s)
  - 🟢 **Birds**: existing /api/whats-new alerts (out_of_season, activity_spike,
    species_return, first_of_year, species_streak, seasonal_peak)
- Bell badge color reflects highest severity present
- Number = total unseen across all categories
- "Seen" state tracked per category in localStorage
- Auto-refresh: critical/warning every 5 min, birds every 10 min
- Items grouped in 3 collapsible sections with colored left border

### Update Notification System
- New `/api/version-check` route — polls GitHub Releases once per 24h
- Server-side cache (1 GitHub call per Pi per day, no rate limit issues)
- Update modal in header with formatted release notes (markdown → HTML)
- "How to update" guide with manual git pull commands
- Dismissed version stored in localStorage

### Action Cards (species page)
- 🔬 Deep Analysis and 📅 Phenology buttons promoted from ext-link list to
  prominent action cards inside the species info panel
- Card layout: large icon, title, sub-text, hover lift, arrow indicator
- Distinct visual identity from external links (Wikipedia, eBird, etc.)

### SQL Query Library Expansion
- 5 new phenology queries: `phenologyYears`, `phenologyWeekly`,
  `phenologyHourlyByWeek`, `phenologyFirstLast`, `phenologyMultiYear`
- Total: 56 centralized queries (was 51)
- All apply `BIRD_CONFIG.defaultConfidence` automatically

### Bug Fixes
- **Critical**: `<bird-icon />` self-closing broke text rendering — Vue 3 only
  supports self-closing in pre-compiled SFC templates, not DOM templates parsed
  by the browser. Following content was eaten as a child of the component.
  Fixed 152 occurrences across 31 files.
- Latest detection now picks max confidence across both AI models (BirdNET +
  Perch) using SQLite bare-column MAX trick
- Bell + nav badge undercount: `flagged-detections` was queried with limit=1
  which only processed 1 detection. Now uses last 7 days + limit=2000 (matches
  review.html default)
- eBird notable observations broken after server modularization: `EBIRD_API_KEY`
  / `EBIRD_REGION` / `BW_STATION_ID` weren't in route context
- BirdWeather events now show species name + confidence (tracked from SSE
  species lines that were filtered out before reaching the parser)
- Settings save: `birdnet.conf` cache (60s TTL) wasn't invalidated after write
- CSS variable `--card-bg` doesn't exist (correct name is `--bg-card`) — bell
  panel and dashboard zones were transparent
- Per-model species in dashboard: regex was matching timestamp brackets
  (`[11:50:35]`) instead of model name brackets (`[perch_v2_original]`)
- Phenology calendar now fills full card width (CSS grid + aspect-ratio)
- Inline phenology calendar removed from species.html (replaced by dedicated
  phenology.html page)
- Detection card photo enlarged (120 → 170px) with confidence ring (38 → 46px)
- Inference time `⚡` icon centered in dual AI cards
- Pipeline + Dual AI: removed BN/P2 text icons, replaced with top accent bar
  + colored model name (BirdNET blue / Perch teal)
- Removed all biloute references (old Pi4 retired) — engine.py, config.toml,
  backup.js: -209 lines of dead code
- Dashboard model labels now use shared `BIRDASH.MODEL_LABELS` (consistent
  variant names: Perch V2 FP32, FP16, INT8)
- Pipeline progress bar centered on dot row instead of crossing through dots
- Connector arrows between Mic/Engine/Detection removed (zones now share
  continuous borders)

### i18n
- 28+ new keys per language (FR/EN/DE/NL) for phenology, bell, update modal,
  action cards

## [1.1.0] — 2026-04-06

### Bird Flow — Live Pipeline Dashboard
- **New landing page** (`dashboard.html`) showing the detection pipeline in real-time
- Flow corridor layout: Mic → Engine → Detection with animated pulse connectors
- **Live audio levels** via SSE `/api/audio/monitor` with breathing glow
- **Dual AI cores** — BirdNET (blue) + Perch V2 (teal) with distinct visual identity
  - Per-model species name + confidence updated live from SSE logs
  - Consensus/divergence indicator when both models detect
- **Pipeline stages** — 4-stage animated flow (Listen → Record → Analyze → Store)
  with progress bar driven by real backend events
- **Latest detection card** with 130px photo, confidence ring, entrance animation
- **Recent species strip** — today's top 8 species with thumbnails
- **Key events feed** — curated from SSE logs, humanized messages
  - BirdWeather events show species + confidence
  - Technical log messages translated to readable French/English
- **KPIs** — detections today, unique species, review queue, system health
- **System status panel** — backlog, lag, sensitivity, recording length
- index.html now redirects to dashboard.html

### UX/UI Audit & Navigation Overhaul
- **6 navigation sections** (was 5): Home, Live, History, Species, Indicators, Station
- **22 pages in nav** (was 18): reintegrated recent, models, recordings (were orphaned)
- **Mobile drawer** — hamburger button opens bottom sheet with all sections/pages
- **Fixed 5 missing NAV_KEYS** — overview, calendar, favorites, weather, log were showing raw key names
- **Fixed mobile nav labels** — weather.html was labeled "Analyses" instead of "Météo"
- **Differentiated nav_timeline/nav_calendar** — were both "Calendrier" in French
- **Homogenized 9 page titles** — 9 English `<title>` tags translated to French
- **Cross-navigation** between settings and system pages (link tabs)

### SQL Query Library
- **`bird-queries.js`** — 51 centralized SQL queries covering all pages
  - Automatic confidence filtering via `BIRD_CONFIG.defaultConfidence`
  - `Q.buildWhere()` helper for parameterized WHERE clauses (replaces inline SQL string building)
  - Fixes SQL injection risk in stats.html (dates were inlined in SQL)
  - 27 queries migrated across 10 pages; 16 pages include the script
  - Organized by domain: general, dashboard, species, detections, temporal, overview, stats, biodiversity, analyses, gallery, rarities
- **Confidence filter harmonized** — dashboard was counting all detections (27 species) while other pages filtered at 70% (16 species); now consistent
- **Settings save fix** — birdnet.conf cache (60s TTL) was not invalidated after write; settings appeared to not save

### Bug Fixes
- **Rate limiting** — reduced dashboard polling from ~18 to ~8 req/min, debounced SSE-triggered refreshes
- **Perch V2 inference time** — regex was case-sensitive, never matched lowercase `perch_v2`
- **SSE log categorization** — API messages (`GET /api/flagged-detections`) were miscategorized as "detection"
- **Vue reactivity** — `Object.assign` instead of full ref replacement prevents data flickering
- **Species persistence** — model cards keep last detected species (dimmed) instead of clearing every 45s

### i18n
- 60+ new translation keys across FR/EN/DE/NL for dashboard, events, model status, navigation

## [1.0.1] — 2026-04-05

### Architecture
- **Server modularization** — server.js split from 5759 to 208 lines (-96%)
  - 11 route modules in `server/routes/` (audio, backup, data, detections, external, photos, settings, system, timeline, whats-new)
  - 3 library modules in `server/lib/` (alerts, config, db)
  - Route modules use `handle(req, res, pathname, ctx)` pattern with dependency injection
- All 141 tests pass unchanged

### Performance
- **i18n extraction** — translations moved from inline JS to `/i18n/*.json` (4 files, loaded async)
  - `bird-vue-core.js`: 218 KB → 62 KB (-72%)
  - Pages await `BIRDASH.ready` before mounting
- **SW cache v100** — precache updated with i18n files

### Code quality
- **`useAudioPlayer()` composable** — shared audio player with rAF progress, seeking, optional Web Audio filters
  - Migrated calendar, recent, today pages — removes ~150 lines of duplicated code
- **Lazy-loaded settings tabs** — settings.html split into 9 tab fragments (2872→1594 lines, -45%)
  - Tabs loaded on first activation via `defineAsyncComponent` + fetch
  - `provide`/`inject` shares reactive state, `keep-alive` caches DOM
- **SEC-05** — Service Worker registration errors now logged instead of silently swallowed

## [1.0.0] — 2026-04-04

First public release. Complete bird detection dashboard for Raspberry Pi.

### Dashboard (15 pages)

**New pages**
- **Calendar** — unified day-by-day view merging timeline + species list + audio player
- **Weather** — dedicated weather/activity correlation page with Pearson r, tomorrow's forecast, species by conditions
- **Log live** — real-time streaming log dashboard (SSE) with color-coded categories, filters, KPIs
- **Favorites** — dedicated page with KPIs, search, sort; heart toggle on all species lists

**Timeline (full-page)**
- Drag-to-zoom on density bar and sky canvas (infinite zoom, min 15 minutes)
- Unified bird density slider (0-100%) replacing separate controls
- SVG sunrise/sunset icons, emoji moon phases with illumination %
- Filter badges with count + blink highlight (10 pulses, opacity only)
- Clusters always expanded into individual markers (no more three-dot bubbles)
- Labels repositioned for high-confidence birds near top
- Zoom preserved when changing density slider
- No flash/spinner when changing slider

**Review**
- Full spectrogram modal with gain/highpass/lowpass filters and loop selection
- Select + delete permanently (DB + audio files) with preview modal and result report
- Purge all rejected with preview
- Badge counter in nav showing pending review count

**Species**
- Favorites system (SQLite-backed with API)
- Personal notes per species and per detection (SQLite)
- Phenology calendar (12-month dot map)
- Year-over-year monthly comparison chart
- Chart PNG export on all 5 charts
- Web Share API with HTTP fallback
- "Deep analysis" link to analyses page
- Swipe gestures on photo carousel

**Today**
- Gain/highpass/lowpass audio filters on spectrogram
- New species filter (clickable KPI + badge)
- URL parameter support (?species=X)

**Detections**
- Per-detection delete button
- New species and favorites filters

**Gallery**
- Tabs: Best catches + Audio library (absorbs recordings)
- New species badge and favorites toggle
- Improved card header (count + max confidence)

### Navigation restructured
- 5 intent-based sections: Live, History, Species, Insights, Station
- Mobile bottom nav bar (< 768px)
- Quick links bar on homepage with weather widget
- Global search supports dates ("3 avril", "03/04", "merle 3 avril")
- Notification bell with unseen count from /api/whats-new
- Review badge counter

### Architecture
- DSP code consolidated into bird-shared.js (-765 lines from 6 HTML files)
- Timeline rendering extracted to bird-timeline.js
- index.html reduced from 72KB to 56KB
- Favorites and notes migrated from localStorage to SQLite with API
- localStorage keys normalized to underscore format with auto-migration
- Service worker cache versioning (v1 → v92)

### Bug fixes
- SRI integrity on Vue CDN (index/timeline)
- authHeaders() in BirdImg (was ReferenceError)
- buildAudioUrl: encode all path segments (accents caused 404s)
- UTC→localDateStr for timeline dates
- Review page: apiBase→apiUrl (was undefined, page completely broken)
- Review badge: total now counts flagged items, not pre-filter rows
- firstday/nocturnal/best/firstyear events no longer absorbed by clusters (priority 1)
- "See this day" routes to calendar for past dates, today for current
- Share button works on HTTP (fallback to execCommand/prompt)
- sessionStorage cleanup: no more mutation during iteration
- onclick removed from safeHtml whitelist (XSS prevention)
- BIRDWEATHER_ID redacted from /api/settings response
- loadFavorites race condition fixed with promise lock
- navSectionClick no longer auto-navigates to first page

### i18n
- All new features translated in FR/EN/DE/NL
- Timeline density labels, filter types, log dashboard labels
- Settings tabs, backup steps, review workflow labels

### API
- `GET/POST /api/favorites` — list/add/remove favorites
- `GET/POST/DELETE /api/notes` — species and per-detection notes
- `GET /api/logs` — SSE stream from journalctl (3 services)
- `GET /api/timeline` — accepts `minConf` and `maxEvents` parameters
- `GET /api/weather` — now includes 2-day forecast
- `DELETE /api/detections` — returns deletion report with file list
- OG meta tags on all 18 HTML pages

### Documentation
- README.md (EN), README.fr.md (FR), README.de.md (DE), README.nl.md (NL) updated
- All screenshots section restructured by navigation sections

---

## [0.1.0] — 2026-03-19

Initial commit. Dashboard with basic detection display, species pages, recordings, statistics, biodiversity analysis, live spectrogram, model comparison, settings, system health.
