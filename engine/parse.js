/**
 * parse.js — natural language -> typed interventions.
 *
 * A deterministic parser handles the common phrasings with zero latency, no key
 * and no network. An LLM is the *fallback* for anything it cannot resolve, and
 * even then the LLM only emits this same intervention schema (see the design
 * rule at the top of interventions.js). Nothing here ever produces an outcome.
 */
import { DRUGS } from './interventions.js';

const NUM = String.raw`(\d[\d,]*(?:\.\d+)?)`;
const num = (s) => parseFloat(String(s).replace(/,/g, ''));

const DURATION_UNITS = { day: 1, week: 7, month: 30.44, year: 365.25 };

const DRUG_ALIASES = {
  semaglutide: 'semaglutide-2.4', wegovy: 'semaglutide-2.4', ozempic: 'semaglutide-2.4',
  tirzepatide: 'tirzepatide-15', zepbound: 'tirzepatide-15', mounjaro: 'tirzepatide-15',
  liraglutide: 'liraglutide-3.0', saxenda: 'liraglutide-3.0', victoza: 'liraglutide-3.0',
  orlistat: 'orlistat-120', xenical: 'orlistat-120', alli: 'orlistat-120',
  placebo: 'placebo', 'sugar pill': 'placebo',
  glp1: 'semaglutide-2.4', 'glp-1': 'semaglutide-2.4',
};

/** MET-based estimate of the kcal/day added by a described exercise habit. */
const EXERCISE = [
  { re: /run(?:s|ning)?|jog(?:s|ging)?/, kcalPerKm: 1.03, defaultKm: 5 },
  { re: /walk(?:s|ing)?/, kcalPerKm: 0.53, defaultKm: 5 },
  { re: /cycl(?:es|ing)|bik(?:es|ing)/, kcalPerKm: 0.30, defaultKm: 15 },
  { re: /swim(?:s|ming)?/, kcalPerKm: 3.5, defaultKm: 1 },
];

export function parseDuration(text) {
  const m = text.match(new RegExp(String.raw`(?:for|over|across|during)\s+(?:(?:a|an|one)\b|${NUM})\s*(day|week|month|year)s?`, 'i'));
  if (m) {
    const n = m[1] ? num(m[1]) : 1;
    return Math.round(n * DURATION_UNITS[m[2].toLowerCase()]);
  }
  const bare = text.match(new RegExp(String.raw`\b${NUM}\s*(day|week|month|year)s?\b`, 'i'));
  if (bare) return Math.round(num(bare[1]) * DURATION_UNITS[bare[2].toLowerCase()]);
  if (/\bdecade\b/i.test(text)) return 3653;
  return null;
}

/**
 * @returns {{interventions:Array, durationDays:number|null, matched:string[], unresolved:boolean}}
 */
export function parseScenario(text) {
  const t = ` ${text.toLowerCase()} `;
  const interventions = [];
  const matched = [];

  // --- explicit calorie surplus / deficit --------------------------------
  const surplus = t.match(new RegExp(String.raw`${NUM}\s*(?:k?cal(?:orie)?s?|kcal)\D{0,20}?(surplus|deficit|excess|over|under)`, 'i'))
    || t.match(new RegExp(String.raw`(surplus|deficit|excess)\D{0,20}?${NUM}\s*(?:k?cal(?:orie)?s?|kcal)`, 'i'));
  if (surplus) {
    const n = num(surplus[1].match(/\d/) ? surplus[1] : surplus[2]);
    const word = (surplus[1].match(/\d/) ? surplus[2] : surplus[1]).toLowerCase();
    const sign = /deficit|under/.test(word) ? -1 : 1;
    interventions.push({ kind: 'diet', deltaKcal: sign * n });
    matched.push(`${sign > 0 ? '+' : '-'}${n} kcal/day`);
  }

  // --- absolute intake ---------------------------------------------------
  if (!surplus) {
    const abs = t.match(new RegExp(String.raw`(?:eat(?:s|ing)?|consum(?:es|ing)|intake of|on)\s*(?:only|just|about|around)?\s*${NUM}\s*(?:k?cal(?:orie)?s?|kcal)`, 'i'));
    if (abs) {
      interventions.push({ kind: 'intake', absoluteKcal: num(abs[1]) });
      matched.push(`${num(abs[1])} kcal/day intake`);
    }
  }

  // --- proportional intake change ---------------------------------------
  const pct = t.match(new RegExp(String.raw`(?:eat(?:s|ing)?|intake)\D{0,12}?${NUM}\s*%\s*(more|less|fewer)`, 'i'))
    || t.match(new RegExp(String.raw`${NUM}\s*%\s*(more|less|fewer)\s*(?:food|calories|kcal)`, 'i'));
  if (pct) {
    const f = num(pct[1]) / 100;
    const factor = /more/.test(pct[2]) ? 1 + f : 1 - f;
    interventions.push({ kind: 'intakeScale', factor });
    matched.push(`intake x${factor.toFixed(2)}`);
  }

  // --- drugs -------------------------------------------------------------
  for (const [alias, id] of Object.entries(DRUG_ALIASES)) {
    if (new RegExp(String.raw`\b${alias.replace(/[-]/g, '[- ]?')}\b`, 'i').test(t)) {
      if (!interventions.some((i) => i.kind === 'drug' && i.id === id)) {
        const adh = t.match(new RegExp(String.raw`${NUM}\s*%\s*adheren`, 'i'));
        interventions.push({ kind: 'drug', id, ...(adh ? { adherence: num(adh[1]) / 100 } : {}) });
        matched.push(DRUGS[id].name);
      }
      break;
    }
  }

  // --- named activity level ---------------------------------------------
  const levelMap = [
    [/sedentary|desk job|office job|couch|sits? all day|no exercise|stops? exercis/, 'sedentary'],
    [/lightly active|light activity/, 'light'],
    [/moderately active|moderate exercise/, 'moderate'],
    [/very active|highly active|trains hard/, 'active'],
    [/athlete|professional (?:athlete|cyclist|runner)/, 'athlete'],
  ];
  for (const [re, level] of levelMap) {
    if (re.test(t)) { interventions.push({ kind: 'activity', level }); matched.push(`activity: ${level}`); break; }
  }

  // --- explicit exercise volume -----------------------------------------
  for (const ex of EXERCISE) {
    if (ex.re.test(t)) {
      const dist = t.match(new RegExp(String.raw`${NUM}\s*(km|k\b|miles?|mi\b)`, 'i'));
      let km = ex.defaultKm;
      if (dist) {
        km = num(dist[1]);
        if (/mi/.test(dist[2])) km *= 1.609;
      }
      const perWeek = t.match(new RegExp(String.raw`${NUM}\s*(?:times|x|days?)\s*(?:a|per)\s*week`, 'i'));
      const freq = perWeek ? num(perWeek[1]) / 7 : 1;
      const kcal = ex.kcalPerKm * km * 75 * freq; // ~75 kg reference; scaled by engine
      interventions.push({ kind: 'activity', deltaKcalPerDay: Math.round(kcal) });
      matched.push(`+${Math.round(kcal)} kcal/day exercise`);
      break;
    }
  }

  // --- steps -------------------------------------------------------------
  const steps = t.match(new RegExp(String.raw`${NUM}[,\s]*(?:000)?\s*steps`, 'i'));
  if (steps && !interventions.some((i) => i.kind === 'activity' && i.deltaKcalPerDay)) {
    let n = num(steps[1]);
    if (n < 100) n *= 1000;
    interventions.push({ kind: 'activity', deltaKcalPerDay: Math.round(n * 0.045) });
    matched.push(`${n} steps/day`);
  }

  let durationDays = parseDuration(text);

  // "... for 72 weeks then stops" -- bound the intervention and keep simulating
  // past it, so the follow-up period (regain, rebound) is visible.
  if (/\bthen (?:stops?|quits?|comes? off)|and then stops?|stops? taking/i.test(t) && durationDays) {
    for (const iv of interventions) iv.endDay = durationDays;
    durationDays = Math.round(durationDays * 2);
    matched.push('then stops');
  }

  return {
    interventions,
    durationDays,
    matched,
    unresolved: interventions.length === 0,
  };
}

/** JSON-schema description handed to the LLM when the deterministic parser misses. */
export const INTERVENTION_SCHEMA = {
  type: 'object',
  properties: {
    durationDays: { type: 'number', description: 'Total days to simulate.' },
    interventions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          kind: { enum: ['diet', 'intake', 'intakeScale', 'activity', 'drug'] },
          deltaKcal: { type: 'number', description: 'diet: kcal/day added (negative for a deficit)' },
          absoluteKcal: { type: 'number', description: 'intake: fixed kcal/day' },
          factor: { type: 'number', description: 'intakeScale: multiplier, e.g. 0.8 for 20% less' },
          level: { enum: ['sedentary', 'light', 'moderate', 'active', 'athlete'] },
          deltaKcalPerDay: { type: 'number', description: 'activity: kcal/day of added exercise' },
          id: { enum: Object.keys(DRUGS) },
          adherence: { type: 'number', description: 'drug: 0..1' },
          startDay: { type: 'number' },
          endDay: { type: 'number' },
        },
        required: ['kind'],
      },
    },
  },
  required: ['interventions', 'durationDays'],
};
