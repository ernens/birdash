'use strict';
/**
 * Common names of bird families in the site's languages.
 *
 * Most come from taxonomy.db (family_translations); the ones below complete
 * or correct it. English comes from the eBird taxonomy itself.
 */
const MORE = {
  fr: { Alcidae: 'Guillemots et Macareux', Bombycillidae: 'Jaseurs', Burhinidae: 'Œdicnèmes', Calcariidae: 'Plectrophanes', Caprimulgidae: 'Engoulevents', Cisticolidae: 'Cisticoles',
    Coraciidae: 'Rolliers', Gaviidae: 'Plongeons', Locustellidae: 'Locustelles', Meropidae: "Guêpiers", Panuridae: 'Panure à moustaches', Phalacrocoracidae: 'Cormorans', Phoenicopteridae: 'Flamants',
    Procellariidae: 'Puffins et Fulmars', Recurvirostridae: 'Avocettes et Échasses', Remizidae: 'Rémiz', Stercorariidae: 'Labbes', Sulidae: 'Fous', Threskiornithidae: 'Ibis et Spatules', Tytonidae: 'Effraies', Upupidae: 'Huppes' },
  de: { Alcidae: 'Alkenvögel', Bombycillidae: 'Seidenschwänze', Burhinidae: 'Triele', Calcariidae: 'Spornammern', Caprimulgidae: 'Nachtschwalben', Cisticolidae: 'Halmsängerartige',
    Coraciidae: 'Racken', Gaviidae: 'Seetaucher', Locustellidae: 'Schwirle', Meropidae: 'Bienenfresser', Panuridae: 'Bartmeise', Phalacrocoracidae: 'Kormorane', Phoenicopteridae: 'Flamingos',
    Procellariidae: 'Sturmvögel', Recurvirostridae: 'Säbelschnäbler', Remizidae: 'Beutelmeisen', Stercorariidae: 'Raubmöwen', Sulidae: 'Tölpel', Threskiornithidae: 'Ibisse und Löffler', Tytonidae: 'Schleiereulen', Upupidae: 'Wiedehopfe' },
  nl: { Alcidae: 'Alken', Bombycillidae: 'Pestvogels', Burhinidae: 'Grielen', Calcariidae: 'IJsgorzen', Caprimulgidae: 'Nachtzwaluwen', Cinclidae: 'Waterspreeuwen', Cisticolidae: 'Graszangers',
    Coraciidae: 'Scharrelaars', Gaviidae: 'Duikers', Locustellidae: 'Snorren en Sprinkhaanzangers', Meropidae: 'Bijeneters', Panuridae: 'Baardman', Phalacrocoracidae: 'Aalscholvers', Phoenicopteridae: "Flamingo's", Phylloscopidae: 'Boszangers',
    Procellariidae: 'Stormvogels en Pijlstormvogels', Prunellidae: 'Heggenmussen', Recurvirostridae: 'Kluten', Remizidae: 'Buidelmezen', Stercorariidae: 'Jagers', Sulidae: 'Genten', Threskiornithidae: 'Ibissen en Lepelaars', Tytonidae: 'Kerkuilen', Upupidae: 'Hoppen' },
};

/** { family_sci: name } for a language; {} for English or without the database. */
function familyNames(taxonomyDb, lang) {
  if (!taxonomyDb || !lang || lang === 'en') return {};
  const out = {};
  for (const r of taxonomyDb.prepare('SELECT family_sci, family_com FROM family_translations WHERE locale = ?').all(lang)) out[r.family_sci] = r.family_com;
  return Object.assign(out, MORE[lang]);
}

module.exports = { familyNames };
