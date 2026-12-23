/* global module */
/**
 * Ecological guilds: which group a species belongs to, from its order and
 * family. Written once, for the pages (Analyses, Detections) and the server
 * (server/routes/groups.js). A family listed by a guild wins over an order.
 */
(function (root) {
  const GUILDS = {
    raptors:           { orders: ['Accipitriformes', 'Falconiformes', 'Strigiformes'] },
    waterfowl:         { orders: ['Anseriformes', 'Podicipediformes', 'Gaviiformes', 'Suliformes'] },
    herons_rails:      { orders: ['Pelecaniformes', 'Ciconiiformes', 'Gruiformes', 'Coraciiformes'], families: ['Cinclidae'] },
    waders_gulls:      { orders: ['Charadriiformes'] },
    pigeons_doves:     { orders: ['Columbiformes'] },
    woodpeckers:       { orders: ['Piciformes'] },
    swifts_swallows:   { families: ['Apodidae', 'Hirundinidae'] },
    corvids:           { families: ['Corvidae'] },
    passerines_forest: { families: ['Paridae', 'Aegithalidae', 'Sittidae', 'Certhiidae', 'Regulidae', 'Troglodytidae'] },
    warblers:          { families: ['Sylviidae', 'Phylloscopidae', 'Acrocephalidae', 'Locustellidae', 'Cettiidae'] },
    thrushes_chats:    { families: ['Turdidae', 'Muscicapidae'] },
    sparrows_starlings: { families: ['Passeridae', 'Prunellidae', 'Sturnidae'] },
    passerines_open:   { families: ['Alaudidae', 'Motacillidae', 'Emberizidae', 'Fringillidae'] },
  };
  // Guilds of older links: waterbirds was split in three in 1.103.0.
  const OLD = { waterbirds: 'waterfowl' };

  const byFamily = {}, byOrder = {};
  for (const [key, g] of Object.entries(GUILDS)) {
    for (const f of g.families || []) byFamily[f] = key;
    for (const o of g.orders || []) byOrder[o] = key;
  }
  const KEYS = Object.keys(GUILDS).concat('other');
  const of = (order, family) => byFamily[family] || byOrder[order] || 'other';
  /** A guild key read from a link: the current one, or '' when unknown. */
  const known = key => (KEYS.includes(key) ? key : OLD[key] || '');

  root.BirdGuilds = { KEYS, of, known, GUILDS };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.BirdGuilds;
})(typeof window !== 'undefined' ? window : globalThis);
