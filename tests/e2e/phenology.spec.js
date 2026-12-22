// @ts-check
// Phenology ribbon: one row per year on calendar weeks, days heard over days
// recorded, click-to-zoom per (year, week).
const { test, expect } = require('@playwright/test');

function trackErrors(page) {
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  return errors;
}

// The page opens on the most detected species.
async function openFirstSpecies(page) {
  await page.goto('/birds/phenology.html', { waitUntil: 'networkidle', timeout: 45000 });
  await expect(page.locator('[data-testid=ph-year-row]').first()).toBeVisible({ timeout: 20000 });
}

test('phenology: stacked year-rows, no year selector, no JS errors', async ({ page }) => {
  const errors = trackErrors(page);
  await openFirstSpecies(page);

  // At least one year row, each with its 52 weeks.
  const rows = await page.locator('[data-testid=ph-year-row]').count();
  expect(rows).toBeGreaterThanOrEqual(1);
  // 52 calendar weeks (1.100.0): week 1 = 1–7 January every year.
  expect(await page.locator('[data-testid=ph-year-row]').first().locator('.pb-c').count()).toBe(52);

  // The legacy year <select> is gone.
  await expect(page.locator('.ph-year-select')).toHaveCount(0);

  expect(errors, errors.join('\n')).toEqual([]);
});

test('phenology: clicking a data cell opens the week zoom', async ({ page }) => {
  await openFirstSpecies(page);
  const cell = page.locator('.pb-c.heard').first();
  await cell.waitFor({ state: 'visible', timeout: 20000 });
  await cell.click();
  await expect(page.locator('[data-testid=ph-week-zoom]')).toBeVisible({ timeout: 10000 });
});
