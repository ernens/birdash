/**
 * _pages.mjs: the pages of the site, for screenshots.mjs and smoke.mjs.
 *
 *   name     short identifier, also the name of the picture
 *   path     after /birds/ ; {sci}, {com} and {sci2} become species of the station
 *   wait     ms left to the page once it is mounted
 *   action   async (page) => … before the picture (smoke.mjs ignores it)
 *   story    also taken in French, German and Dutch, for their README
 *   shot     false: visited by smoke.mjs only
 */
const click = sel => async page => {
  const el = page.locator(sel).first();
  await el.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
  if (await el.isVisible().catch(() => false)) { await el.click().catch(() => {}); await page.mouse.move(2, 2); await page.waitForTimeout(5000); }
};

export const pages = [
  // Home
  { name: 'overview', path: 'overview.html', wait: 5000, story: true },
  { name: 'today', path: 'today.html', wait: 6000, story: true },
  // Live
  { name: 'liveboard', path: 'liveboard.html', wait: 6000 },
  { name: 'dashboard-kiosk', path: 'dashboard-kiosk.html', wait: 7000 },
  { name: 'spectrogram', path: 'spectrogram.html', wait: 2000, shot: false },     // needs the microphone, live
  // History
  { name: 'calendar', path: 'calendar.html', wait: 4000 },
  { name: 'timeline', path: 'timeline.html', wait: 6000 },
  { name: 'detections', path: 'detections.html', wait: 6000 },
  { name: 'spectro-modal', path: 'overview.html', wait: 6000, story: true, action: click('button.hm-spec >> nth=-1') },   // the clear recording of the day
  { name: 'review', path: 'review.html?view=list', wait: 5000 },
  { name: 'review-sheet', path: 'review.html?view=sheet', wait: 9000, story: true },
  { name: 'share', path: 'share.html', wait: 5000 },
  { name: 'report', path: 'report.html', wait: 6000 },
  // Species
  { name: 'species', path: 'species.html?species={com}&sci={sci}', wait: 7000, story: true },
  { name: 'lifelist', path: 'lifelist.html', wait: 5000 },
  { name: 'rarities', path: 'rarities.html', wait: 6000 },
  { name: 'curiosities', path: 'curiosities.html', wait: 9000 },
  { name: 'recordings', path: 'recordings.html', wait: 7000 },
  { name: 'favorites', path: 'favorites.html', wait: 5000 },
  // Indicators
  { name: 'stats', path: 'stats.html', wait: 7000, story: true },
  { name: 'biodiversity', path: 'biodiversity.html?p=all', wait: 7000 },
  { name: 'comparison', path: 'comparison.html', wait: 5000 },
  { name: 'phenology', path: 'phenology.html?species={com2}&sci={sci2}', wait: 5000 },
  { name: 'migrations', path: 'migrations.html', wait: 5000, story: true },
  { name: 'weather', path: 'weather.html', wait: 6000 },
  { name: 'compare', path: 'compare.html?a={sci}&b={sci3}', wait: 7000 },
  { name: 'analyses', path: 'analyses.html', wait: 6000 },
  { name: 'quality', path: 'quality.html', wait: 6000 },
  { name: 'models', path: 'models.html', wait: 6000, story: true },
  // Station
  { name: 'system', path: 'system.html', wait: 6000 },
  { name: 'dashboard', path: 'dashboard.html', wait: 6000 },
  { name: 'recorders', path: 'recorders.html', wait: 4000 },
  { name: 'log', path: 'log.html', wait: 4000, shot: false },                     // raw journal: paths and names
  { name: 'rescue', path: 'rescue.html', wait: 2000, shot: false },               // of use only when the database does not open
  { name: 'purge', path: 'purge.html', wait: 5000 },
  ...['detection', 'audio', 'notif', 'station', 'services', 'species', 'backup', 'database']
    .map(tab => ({ name: 'settings-' + tab, path: 'settings.html#' + tab, wait: 5000 })),
  { name: 'settings-terminal', path: 'settings.html#terminal', wait: 3000, shot: false },
  { name: 'settings-external-display', path: 'settings.html#external-display', wait: 3000, shot: false },
];
