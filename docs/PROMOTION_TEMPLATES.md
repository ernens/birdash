# Talking about BirdStation

Short texts to start from, for a forum, a list or a post. Change them to sound like you, answer the comments, and go one place at a time.

Pictures: `screenshots/social-preview.jpg` (1280 × 640) for a card, those of `screenshots/en/` for an article. The photos of birds in them have authors: [CREDITS.md](../screenshots/CREDITS.md).

What can be said without stretching it:

- runs on a Raspberry Pi 3, 4 or 5, with any USB microphone;
- BirdNET V2.4, BirdNET V3 and Perch V2, alone or two together, one checking the other;
- every song can be heard again, confirmed or rejected;
- it measures how often it is right, by random listens;
- no account, no cloud, no usage statistics;
- English, French, German, Dutch, Spanish, Italian; species names in 36 languages;
- code under MIT; BirdNET V2.4 does not allow commercial use.

What not to say: a number of species « seen » (they are heard, and some are mistakes), an accuracy without the way it was measured, or that it replaces a birder.

## One line

> BirdStation: a Raspberry Pi and a microphone tell you which birds sing around your home, day and night. Free, open source, no cloud.

## A technical forum

> **BirdStation: bird detection on a Raspberry Pi, with two models that check each other**
>
> It records without a break, names the birds with BirdNET and Perch, and keeps every clip. A weak detection of one model is kept only if the other heard something of the same bird at the same moment, which removes most of the wind taken for geese.
>
> What I care about most is honest figures: days without recording and changes of model are marked in the charts, and the station tells how often it is right from songs drawn at random and listened to blind.
>
> Node.js, SQLite and Vue 3 without a build step, Python for the models. MIT.
> https://github.com/ernens/birdash

## People who love birds

> **What sings in the garden when nobody listens?**
>
> I put a microphone outside and a small computer writes down every bird it hears, with the recording. In the morning I look at who passed during the night, listen, and correct it when it is wrong.
>
> It shows arrivals and departures over the years, what usually passes in the region now, and the species never confirmed yet. It is free, and nothing leaves the house unless you decide so.
> https://github.com/ernens/birdash

## People who host their own services

> **BirdStation: your own bird station, without anyone's cloud**
>
> Two services and SQLite on a Raspberry Pi behind Caddy. MQTT with Home Assistant discovery, Prometheus, notifications through Apprise, backup to a NAS, S3 or Google Drive. Updates and rollback from the page. Optional sign-in, with a read-only mode for visitors.
> https://github.com/ernens/birdash

## A line for a list of projects

```markdown
- [BirdStation](https://github.com/ernens/birdash) - Bird detection by sound on a Raspberry Pi, with BirdNET and Perch, recordings to check, statistics and migrations. `MIT` `Nodejs/Python`
```
