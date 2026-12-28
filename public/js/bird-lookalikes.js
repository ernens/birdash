/**
 * Species close by ear (compare.html, reference sounds): [a, b, how, where it is said].
 *
 * how: song, call, or mimic (the first imitates the second). Only pairs that a
 * guide, an association or a published recording describes as close by ear; a
 * pair that only looks alike has no place here.
 */
(function () {
  const FOAE = 'friendsofastonseyot.org, Hints for recognising bird song (2017)';
  const BLCH = 'BirdLife Schweiz (NVST), Eselsbrücken für Vogelstimmen';
  const LPO = 'LPO Normandie, Les chants et les cris des oiseaux';
  const NET = 'oiseaux.net, voix chant et cris';
  const XC = 'xeno-canto.org';
  const SA = 'soundapproach.co.uk';
  /* global module */
  // Also read by the server (server/routes/reference.js).
  (typeof window === 'object' ? window : module.exports).BIRDASH_LOOKALIKES = [
    ['Phylloscopus collybita', 'Phylloscopus trochilus', 'call', BLCH],
    ['Phylloscopus trochilus', 'Fringilla coelebs', 'song', BLCH + '; ' + FOAE],
    ['Curruca curruca', 'Fringilla coelebs', 'song', FOAE],
    ['Phylloscopus bonelli', 'Phylloscopus sibilatrix', 'song', BLCH],
    ['Phylloscopus bonelli', 'Curruca curruca', 'song', BLCH],
    ['Sylvia atricapilla', 'Sylvia borin', 'song', 'Wildlife Trusts; Woodland Trust'],
    ['Acrocephalus scirpaceus', 'Acrocephalus schoenobaenus', 'song', 'Woodland Trust, UK warblers'],
    ['Acrocephalus scirpaceus', 'Acrocephalus palustris', 'song', SA + ', In your dreams'],
    ['Hippolais icterina', 'Acrocephalus palustris', 'song', SA + ', In your dreams'],
    ['Hippolais icterina', 'Hippolais polyglotta', 'song', SA + ', In your dreams'],
    ['Poecile palustris', 'Poecile montanus', 'call', 'LPO Normandie, homologation'],
    ['Parus major', 'Poecile montanus', 'mimic', 'LPO Normandie, homologation'],
    ['Parus major', 'Periparus ater', 'song', 'NABU; Scottish Ornithologists’ Club'],
    ['Parus major', 'Fringilla coelebs', 'call', 'offene-naturfuehrer.de, Vogelbestimmung nach Ruf und Gesang'],
    ['Phoenicurus ochruros', 'Phoenicurus phoenicurus', 'call', 'classic pair of this page since 1.102.0'],
    ['Anthus pratensis', 'Anthus trivialis', 'song', 'classic pair of this page since 1.102.0'],
    ['Anthus trivialis', 'Fringilla coelebs', 'song', 'birdnet-forum.de, topic 1102'],
    ['Passer domesticus', 'Passer montanus', 'call', 'classic pair of this page since 1.102.0'],
    ['Turdus merula', 'Turdus viscivorus', 'song', BLCH + '; ' + FOAE],
    ['Turdus merula', 'Turdus philomelos', 'song', FOAE],
    ['Turdus philomelos', 'Turdus viscivorus', 'song', FOAE],
    ['Turdus iliacus', 'Turdus merula', 'call', SA + ', nocmig guide'],
    ['Turdus philomelos', 'Erithacus rubecula', 'call', XC + ', forum topic 24469'],
    ['Erithacus rubecula', 'Muscicapa striata', 'call', SA + ', nocmig guide'],
    ['Erithacus rubecula', 'Troglodytes troglodytes', 'song', FOAE],
    ['Erithacus rubecula', 'Prunella modularis', 'song', FOAE],
    ['Prunella modularis', 'Troglodytes troglodytes', 'song', FOAE],
    ['Certhia brachydactyla', 'Certhia familiaris', 'call', 'oiseaux-birds.com; ' + NET],
    ['Certhia familiaris', 'Regulus regulus', 'call', NET + '; ' + LPO],
    ['Certhia familiaris', 'Troglodytes troglodytes', 'song', LPO + '; fr.wikipedia.org'],
    ['Certhia familiaris', 'Cyanistes caeruleus', 'song', 'fr.wikipedia.org'],
    ['Regulus regulus', 'Regulus ignicapilla', 'call', BLCH],
    ['Emberiza cirlus', 'Emberiza citrinella', 'song', NET],
    ['Emberiza cirlus', 'Curruca curruca', 'song', LPO],
    ['Emberiza cirlus', 'Poecile palustris', 'song', LPO],
    ['Emberiza cirlus', 'Phylloscopus bonelli', 'song', LPO],
    ['Serinus serinus', 'Chloris chloris', 'call', NET],
    ['Fringilla montifringilla', 'Chloris chloris', 'song', NET],
    ['Linaria cannabina', 'Carduelis carduelis', 'song', NET],
    ['Carduelis carduelis', 'Spinus spinus', 'song', 'de.wikipedia.org, Stieglitz'],
    ['Corvus corone', 'Corvus frugilegus', 'call', FOAE],
    ['Streptopelia decaocto', 'Cuculus canorus', 'song', FOAE],
    ['Picus viridis', 'Dryocopus martius', 'call', BLCH],
    ['Picus viridis', 'Picus canus', 'song', 'wildechoes.org'],
    ['Dendrocopos major', 'Dryobates minor', 'call', 'RSPB; Countryfile'],
    ['Dendrocopos major', 'Dendrocoptes medius', 'call', XC + ', XC614216'],
    ['Garrulus glandarius', 'Buteo buteo', 'mimic', XC + ', XC716356, XC828418'],
    ['Garrulus glandarius', 'Strix aluco', 'mimic', XC + ', XC891446'],
    ['Garrulus glandarius', 'Accipiter gentilis', 'mimic', XC + ', XC635026'],
  ];
})();
