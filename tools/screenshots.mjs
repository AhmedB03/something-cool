/**
 * tools/screenshots.mjs — drive the app in a real browser and capture states.
 * Used to eyeball the render; the numbers are checked by the test suite and
 * tools/anthropometry.mjs, not here.
 *
 * Requires a local server at the repo root (npm run serve) and Playwright.
 * Run: node tools/screenshots.mjs [outputDir]
 */
import { chromium } from 'playwright';
import fs from 'node:fs';

const OUT = process.argv[2] || './screenshots';
const URL = process.env.CORPUS_URL || 'http://127.0.0.1:8080/web/index.html';
const EXE = process.env.CHROMIUM_PATH || undefined;
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  executablePath: EXE,
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'],
});
const errors = [];

async function open(viewport, scale = 2) {
  const p = await browser.newPage({ viewport, deviceScaleFactor: scale });
  p.on('pageerror', (e) => errors.push(`PAGEERROR ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('favicon')) errors.push(m.text()); });
  await p.goto(URL, { waitUntil: 'networkidle' });
  return p;
}

async function scenario(p, text, name) {
  await p.fill('#q', text);
  await p.click('#go');
  await p.waitForTimeout(9500);
  await p.screenshot({ path: `${OUT}/${name}.png` });
  console.log(`${name}: ${(await p.textContent('#stats')).replace(/\s+/g, ' ').slice(0, 120)}`);
}

const p = await open({ width: 1440, height: 900 });
await p.waitForTimeout(2200);
await p.screenshot({ path: `${OUT}/00-idle.png` });
await scenario(p, 'eats a 2000 calorie surplus for a year', '01-surplus');
for (const mode of ['xray', 'organs']) {
  await p.click(`#viewmodes button[data-mode=${mode}]`);
  await p.waitForTimeout(900);
  await p.screenshot({ path: `${OUT}/02-${mode}.png` });
}
await p.click('#viewmodes button[data-mode=skin]');
await scenario(p, 'tirzepatide for 72 weeks then stops', '03-rebound');

const m = await open({ width: 414, height: 896 }, 3);
await m.waitForTimeout(2000);
await scenario(m, 'sedentary desk job for 10 years', '04-mobile');

console.log('errors:', errors.length ? errors.join('\n') : 'none');
await browser.close();
