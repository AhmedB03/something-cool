/**
 * simulate.js — run a plan and produce a trajectory.
 */
import { step, readout } from './energy.js';
import { clinicalPanel, systemicBurden } from './clinical.js';
import { makeSchedule } from './interventions.js';

/**
 * @returns {{days:number[], frames:Array}} one frame per sample point.
 * Frames carry everything the renderer and the chat need, so the UI never
 * recomputes physiology itself.
 */
export function simulate(subject, interventions, durationDays, { sampleEvery = 1 } = {}) {
  const scheduleAt = makeSchedule(subject, interventions);
  let state = { ...subject.state };
  const frames = [];

  const record = (day, st, sched) => {
    const r = readout(subject, st);
    const { markers, organs } = clinicalPanel(subject, r);
    frames.push({
      day,
      ...r,
      intake: sched.intake,
      burden: systemicBurden(organs),
      markers,
      organs,
    });
  };

  record(0, state, scheduleAt(0));
  for (let day = 1; day <= durationDays; day++) {
    const sched = scheduleAt(day - 1);
    state = step(subject, state, sched, 1);
    if (day % sampleEvery === 0 || day === durationDays) record(day, state, sched);
  }
  return { frames, subject, interventions, durationDays };
}

/**
 * Virtual population: resample the parameters that actually carry
 * inter-individual variance and run the same plan across N synthetic subjects.
 *
 * This is the piece that generalises toward in-silico trials. A single
 * simulated patient tells you a mean; a population tells you a response
 * distribution, which is what a trial actually measures.
 */
export function virtualPopulation(makeSubject, interventions, durationDays, {
  n = 200, seed = 42, sampleEvery = 7,
} = {}) {
  const rng = mulberry32(seed);
  const runs = [];
  for (let i = 0; i < n; i++) {
    const subject = makeSubject({
      // Levine 1999: NEAT response is the dominant variance source in overfeeding.
      neatSensitivity: clamp(0.20 + gauss(rng) * 0.13, 0.0, 0.65),
      index: i,
      rng,
    });
    runs.push(simulate(subject, interventions, durationDays, { sampleEvery }));
  }
  return runs;
}

export function percentileBand(runs, accessor, ps = [0.1, 0.5, 0.9]) {
  const len = Math.min(...runs.map((r) => r.frames.length));
  const out = [];
  for (let i = 0; i < len; i++) {
    const vals = runs.map((r) => accessor(r.frames[i])).sort((a, b) => a - b);
    out.push({
      day: runs[0].frames[i].day,
      values: ps.map((p) => vals[Math.min(vals.length - 1, Math.floor(p * vals.length))]),
    });
  }
  return out;
}

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gauss(rng) {
  const u = Math.max(1e-9, rng()), v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
