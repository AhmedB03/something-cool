/**
 * Validation suite. Each test is a published trial or controlled-feeding study
 * with a reported endpoint. The model is not fitted to these endpoints per-test;
 * it has one set of literature parameters and has to hit all of them at once.
 *
 * Run: node --test engine/
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSubject, readout, step } from './energy.js';
import { simulate, virtualPopulation, percentileBand } from './simulate.js';
import { DRUGS } from './interventions.js';

const pctChange = (frames) => {
  const a = frames[0].weightKg, b = frames.at(-1).weightKg;
  return ((b - a) / a) * 100;
};

test('weight is stable at maintenance intake (no drift over a year)', () => {
  const s = createSubject({ weightKg: 80, heightCm: 180, ageYears: 35, sex: 'male' });
  const { frames } = simulate(s, [], 365);
  assert.ok(Math.abs(frames.at(-1).weightKg - 80) < 0.05,
    `drifted to ${frames.at(-1).weightKg}`);
});

test('Bouchard 1990 twin overfeeding: +1000 kcal/d, 6 d/wk, 100 d -> +8.1 kg', () => {
  const s = createSubject({ weightKg: 60.3, heightCm: 179, ageYears: 21, sex: 'male', activity: 'light' });
  const { frames } = simulate(s, [
    { kind: 'diet', deltaKcal: 1000 * (6 / 7) },
  ], 100);
  const gain = frames.at(-1).weightKg - 60.3;
  assert.ok(Math.abs(gain - 8.1) < 1.0, `predicted ${gain.toFixed(2)} kg, observed 8.1`);
});

test('surplus produces a decelerating curve, not a straight line', () => {
  // The static 3500 kcal/lb rule predicts linear gain forever. Reject that.
  const s = createSubject({ weightKg: 75, heightCm: 175, ageYears: 30, sex: 'male' });
  const { frames } = simulate(s, [{ kind: 'diet', deltaKcal: 500 }], 730);
  const y1 = frames[365].weightKg - 75;
  const y2 = frames[730].weightKg - frames[365].weightKg;
  assert.ok(y2 < y1 * 0.75, `year2 gain ${y2.toFixed(1)} not decelerating vs year1 ${y1.toFixed(1)}`);
});

test('static 3500 kcal/lb rule is materially over-optimistic vs this model', () => {
  const s = createSubject({ weightKg: 90, heightCm: 172, ageYears: 45, sex: 'female' });
  const { frames } = simulate(s, [{ kind: 'diet', deltaKcal: -500 }], 365);
  const actual = 90 - frames.at(-1).weightKg;
  const naive = (500 * 365) / 7700; // ~23.7 kg
  assert.ok(actual < naive * 0.75, `model ${actual.toFixed(1)} kg vs naive ${naive.toFixed(1)} kg`);
});

// --- Pharmacology: mechanism in, trial endpoint out -----------------------
for (const [id, drug] of Object.entries(DRUGS)) {
  test(`${drug.name} reproduces ${drug.trial.name} (${drug.trial.weightChangePct}%)`, () => {
    // STEP-1/SURMOUNT-1/SCALE enrolled similar populations: BMI ~37-38, ~46 y,
    // majority female. One cohort definition is used for all of them.
    const s = createSubject({ weightKg: 105.3, heightCm: 167, ageYears: 46, sex: 'female', activity: 'sedentary' });
    const { frames } = simulate(s, [{ kind: 'drug', id }], drug.trial.weeks * 7);
    const got = pctChange(frames);
    assert.ok(Math.abs(got - drug.trial.weightChangePct) < 2.0,
      `${id}: predicted ${got.toFixed(1)}%, trial ${drug.trial.weightChangePct}%`);
  });
}

test('drug arm separates from placebo arm by the trial treatment difference', () => {
  const mk = () => createSubject({ weightKg: 105.3, heightCm: 167, ageYears: 46, sex: 'female', activity: 'sedentary' });
  const drug = pctChange(simulate(mk(), [{ kind: 'drug', id: 'semaglutide-2.4' }], 476).frames);
  const pbo = pctChange(simulate(mk(), [{ kind: 'drug', id: 'placebo' }], 476).frames);
  const diff = drug - pbo;
  assert.ok(Math.abs(diff - (-12.4)) < 2.0, `treatment difference ${diff.toFixed(1)}%, trial -12.4%`);
});

test('non-adherence attenuates the effect proportionally', () => {
  const mk = () => createSubject({ weightKg: 105.3, heightCm: 167, ageYears: 46, sex: 'female' });
  const full = pctChange(simulate(mk(), [{ kind: 'drug', id: 'semaglutide-2.4', adherence: 1.0 }], 476).frames);
  const half = pctChange(simulate(mk(), [{ kind: 'drug', id: 'semaglutide-2.4', adherence: 0.5 }], 476).frames);
  const ratio = half / full;
  assert.ok(ratio > 0.35 && ratio < 0.75,
    `50% adherence gave ${(ratio * 100).toFixed(0)}% of the full effect (${half.toFixed(1)} vs ${full.toFixed(1)})`);
});

test('weight regain after stopping the drug', () => {
  const s = createSubject({ weightKg: 105.3, heightCm: 167, ageYears: 46, sex: 'female' });
  const { frames } = simulate(s, [{ kind: 'drug', id: 'semaglutide-2.4', startDay: 0, endDay: 476 }], 476 + 365);
  const nadir = Math.min(...frames.map((f) => f.weightKg));
  const end = frames.at(-1).weightKg;
  assert.ok(end > nadir + 5, `expected regain; nadir ${nadir.toFixed(1)} end ${end.toFixed(1)}`);
});

// --- Population behaviour -------------------------------------------------
test('virtual population reproduces the spread seen in overfeeding studies', () => {
  // Bouchard observed 4.3-13.3 kg across 24 men on an identical protocol.
  const runs = virtualPopulation(
    ({ neatSensitivity }) => createSubject({
      weightKg: 60.3, heightCm: 179, ageYears: 21, sex: 'male', activity: 'light', neatSensitivity,
    }),
    [{ kind: 'diet', deltaKcal: 1000 * (6 / 7) }],
    100,
    { n: 400, sampleEvery: 10 },
  );
  const band = percentileBand(runs, (f) => f.weightKg, [0.05, 0.5, 0.95]);
  const [lo, mid, hi] = band.at(-1).values.map((v) => v - 60.3);
  assert.ok(mid > 6.5 && mid < 9.5, `median gain ${mid.toFixed(1)}`);
  assert.ok(hi - lo > 4, `spread too narrow: ${lo.toFixed(1)}-${hi.toFixed(1)}`);
  assert.ok(hi - lo < 14, `spread implausibly wide: ${lo.toFixed(1)}-${hi.toFixed(1)}`);
});

test('clinical markers move in the right direction with adiposity', () => {
  const s = createSubject({ weightKg: 70, heightCm: 175, ageYears: 30, sex: 'male' });
  const { frames } = simulate(s, [{ kind: 'diet', deltaKcal: 1200 }], 730);
  const a = frames[0].markers, b = frames.at(-1).markers;
  assert.ok(b.systolic > a.systolic + 10, 'systolic should rise');
  assert.ok(b.homaIR > a.homaIR * 1.5, 'insulin resistance should rise');
  assert.ok(b.hdl < a.hdl, 'HDL should fall');
  assert.ok(b.hepaticFatPct > a.hepaticFatPct, 'hepatic fat should rise');
  assert.ok(frames.at(-1).burden > frames[0].burden, 'systemic burden should rise');
});
