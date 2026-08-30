/**
 * interventions.js — the typed contract between natural language and the model.
 *
 * DESIGN RULE, load-bearing for the whole project:
 * the language model never produces an outcome. It produces one of these
 * structures, describing only what was *done* to the subject. The engine
 * computes what happens. The language model then narrates the engine's output.
 * If an LLM were allowed to invent the trajectory, nothing downstream could be
 * validated, and the project would be a chatbot cosplaying as physiology.
 */

/**
 * Pharmacodynamic library.
 * Each drug is expressed as its *mechanism* on the energy-balance state, not as
 * a weight-loss number. The weight change is then an emergent prediction that
 * can be checked against the trial endpoint recorded here.
 */
/*
 * NOTE ON CALIBRATION: `eiReduction` is the effective sustained reduction in
 * absorbed energy intake in that trial's *treatment arm*, and therefore includes
 * whatever lifestyle co-intervention the protocol ran alongside the drug. It is
 * not the pharmacological effect in isolation. That is why the placebo entry is
 * non-zero, and why placebo values are trial-specific (STEP-1's placebo arm lost
 * 2.4%; XENDOS's intensive-lifestyle placebo arm lost 5.6%).
 */
export const DRUGS = {
  'semaglutide-2.4': {
    name: 'Semaglutide 2.4 mg weekly',
    brand: 'Wegovy',
    class: 'GLP-1 receptor agonist',
    mechanism: 'Central appetite suppression and delayed gastric emptying; reduces ad-libitum energy intake.',
    eiReduction: 0.215,
    titrationDays: 112,
    trial: { name: 'STEP-1 (NEJM 2021)', weeks: 68, weightChangePct: -14.9 },
  },
  'tirzepatide-15': {
    name: 'Tirzepatide 15 mg weekly',
    brand: 'Zepbound',
    class: 'GIP / GLP-1 dual agonist',
    mechanism: 'Dual incretin agonism; larger reduction in energy intake than GLP-1 alone.',
    eiReduction: 0.295,
    titrationDays: 140,
    trial: { name: 'SURMOUNT-1 (NEJM 2022)', weeks: 72, weightChangePct: -20.9 },
  },
  'liraglutide-3.0': {
    name: 'Liraglutide 3.0 mg daily',
    brand: 'Saxenda',
    class: 'GLP-1 receptor agonist',
    mechanism: 'Shorter-acting GLP-1 agonism; smaller sustained intake reduction.',
    eiReduction: 0.115,
    titrationDays: 35,
    trial: { name: 'SCALE (NEJM 2015)', weeks: 56, weightChangePct: -8.0 },
  },
  'orlistat-120': {
    name: 'Orlistat 120 mg TID',
    brand: 'Xenical',
    class: 'Pancreatic lipase inhibitor',
    mechanism: 'Blocks roughly 30% of dietary fat absorption; acts on absorbed rather than ingested energy.',
    eiReduction: 0.155,
    titrationDays: 7,
    trial: { name: 'XENDOS (Diabetes Care 2004)', weeks: 52, weightChangePct: -9.6 },
  },
  placebo: {
    name: 'Placebo',
    brand: null,
    class: 'Control',
    mechanism: 'Trial contact and self-monitoring effects only.',
    eiReduction: 0.035,
    titrationDays: 28,
    trial: { name: 'STEP-1 placebo arm', weeks: 68, weightChangePct: -2.4 },
  },
};

export const ACTIVITY_LEVELS = ['sedentary', 'light', 'moderate', 'active', 'athlete'];

/**
 * Resolve the day-by-day intake and activity delta produced by a set of
 * interventions. Returns { intake, delta } for a given day index.
 */
export function makeSchedule(subject, interventions) {
  return function scheduleAt(day) {
    let intake = subject.baselineIntake;
    let delta = subject.delta;
    let intakeScale = 1;

    for (const iv of interventions) {
      const start = iv.startDay ?? 0;
      const end = iv.endDay ?? Infinity;
      if (day < start || day >= end) continue;
      const t = day - start;

      switch (iv.kind) {
        case 'diet':
          intake += iv.deltaKcal ?? 0;
          break;
        case 'intake':
          intake = iv.absoluteKcal;
          break;
        case 'intakeScale':
          intakeScale *= iv.factor ?? 1;
          break;
        case 'activity':
          if (iv.level) {
            const idx = ACTIVITY_LEVELS.indexOf(iv.level);
            if (idx >= 0) delta = [4.5, 7.5, 10.5, 14.0, 18.0][idx];
          }
          if (iv.deltaKcalPerDay) {
            // convert an absolute kcal/d of exercise into the per-kg delta term
            delta += iv.deltaKcalPerDay / Math.max(40, subject.baselineWeightKg);
          }
          break;
        case 'drug': {
          const drug = DRUGS[iv.id];
          if (!drug) break;
          const ramp = Math.min(1, t / Math.max(1, drug.titrationDays));
          intakeScale *= 1 - drug.eiReduction * ramp * (iv.adherence ?? 1);
          break;
        }
        default:
          break;
      }
    }
    return { intake: Math.max(400, intake * intakeScale), delta };
  };
}

/** Human-readable summary of a plan, for the UI and for the LLM to narrate. */
export function describePlan(interventions) {
  return interventions.map((iv) => {
    switch (iv.kind) {
      case 'diet':
        return `${iv.deltaKcal >= 0 ? '+' : ''}${Math.round(iv.deltaKcal)} kcal/day`;
      case 'intake':
        return `intake fixed at ${Math.round(iv.absoluteKcal)} kcal/day`;
      case 'intakeScale':
        return `intake x${iv.factor.toFixed(2)}`;
      case 'activity':
        return iv.level ? `activity: ${iv.level}`
          : `+${Math.round(iv.deltaKcalPerDay)} kcal/day of exercise`;
      case 'drug':
        return DRUGS[iv.id]?.name ?? iv.id;
      default:
        return iv.kind;
    }
  });
}
