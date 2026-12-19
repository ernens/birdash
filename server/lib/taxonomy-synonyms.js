'use strict';
/**
 * BirdNET and eBird do not always use the same Latin name for a species
 * (Corvus monedula / Coloeus monedula). One table serves the engine and the
 * server: config/taxonomy-synonyms.json, BirdNET name → eBird name.
 */
const toEbird = require('../../config/taxonomy-synonyms.json').synonyms;

/** Adds the BirdNET name next to every eBird name of a { sciName: value } map. */
function withBirdnetNames(map) {
  const out = { ...map };
  for (const [birdnet, ebird] of Object.entries(toEbird)) {
    if (ebird in map && !(birdnet in out)) out[birdnet] = map[ebird];
  }
  return out;
}

module.exports = { toEbird, withBirdnetNames };
