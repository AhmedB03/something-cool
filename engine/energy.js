/**
 * energy.js — dynamic energy-balance model of human body composition.
 *
 * This is a simplified re-implementation of the two-compartment dynamic model
 * used by the NIH Body Weight Planner (Hall KD et al., "Quantification of the
 * effect of energy imbalance on bodyweight", Lancet 2011; Hall 2010 Am J Physiol).
 *
 * Why not the "3500 kcal = 1 lb" rule: that rule is static and predicts
 * unbounded linear weight change. Real bodies plateau, because expenditure
 * rises with mass and because adaptive thermogenesis opposes the change.
 * Reproducing that plateau is the whole point of this module.
 *
 * State vector:
 *   FM   fat mass (kg)
 *   FFM  fat-free mass (kg)
 *   AT   adaptive thermogenesis (kcal/d, negative when underfeeding)
 *
 * All energies are kcal/day, masses kg, time days.
 */

// Energy densities of tissue deposition/mobilisation (kcal/kg).
export const RHO_FAT = 9440;   // Hall 2010
export const RHO_FFM = 1800;   // hydrated lean tissue, not dry protein

// Forbes coefficient: dFFM/dFM = FORBES_C / FM  (Forbes 1987)
export const FORBES_C = 10.4;

// Resting metabolic rate regression on body composition (kcal/d per kg).
// Nelson/Hall-style coefficients; an individual offset K is fitted at baseline
// so that the subject is exactly weight-stable on their maintenance intake.
export const RMR_FFM_COEF = 22.0;
export const RMR_FM_COEF = 3.2;

export const TEF_FRACTION = 0.10;      // thermic effect of food, 10% of intake
export const AT_BETA = 0.14;           // adaptive thermogenesis gain (Hall)
export const AT_TAU_DAYS = 14;         // adaptive thermogenesis time constant

/**
 * NEAT (non-exercise activity thermogenesis) response to overfeeding.
 * Levine JA et al., Science 1999: during +1000 kcal/d overfeeding, the change
 * in NEAT ranged from -98 to +692 kcal/d across individuals and predicted
 * 10-fold differences in fat gain. This single parameter is the largest known
 * source of inter-individual variance in overfeeding response, which is why it
 * is exposed per-subject rather than fixed -- see virtualPopulation().
 * Asymmetric: NEAT rises on a surplus; the underfeeding side is carried by AT.
 */
export const NEAT_SENSITIVITY_DEFAULT = 0.20;
export const NEAT_TAU_DAYS = 14;

/** Physical-activity coefficient delta (kcal/kg/d) by activity level. */
export const ACTIVITY_DELTA = {
  sedentary: 4.5,
  light: 7.5,
  moderate: 10.5,
  active: 14.0,
  athlete: 18.0,
};

/** Mifflin-St Jeor RMR (kcal/d). sex: 'male' | 'female'. */
export function mifflinStJeor({ weightKg, heightCm, ageYears, sex }) {
  const base = 10 * weightKg + 6.25 * heightCm - 5 * ageYears;
  return sex === 'male' ? base + 5 : base - 161;
}

/**
 * Deurenberg body-fat estimate from BMI (%).
 * Deurenberg P et al., Br J Nutr 1991. Population-level; individual error ~4%.
 */
export function deurenbergBodyFatPct({ bmi, ageYears, sex }) {
  const s = sex === 'male' ? 1 : 0;
  return 1.2 * bmi + 0.23 * ageYears - 10.8 * s - 5.4;
}

/**
 * Build a calibrated subject: resolves initial FM/FFM and fits the individual
 * RMR offset K so the subject is weight-stable at their maintenance intake.
 */
export function createSubject({
  weightKg = 75,
  heightCm = 175,
  ageYears = 30,
  sex = 'male',
  activity = 'light',
  bodyFatPct = null,
  neatSensitivity = NEAT_SENSITIVITY_DEFAULT,
} = {}) {
  const heightM = heightCm / 100;
  const bmi = weightKg / (heightM * heightM);
  const bf = bodyFatPct ?? deurenbergBodyFatPct({ bmi, ageYears, sex });
  const bfClamped = Math.min(60, Math.max(4, bf));

  const FM = (bfClamped / 100) * weightKg;
  const FFM = weightKg - FM;

  const delta = ACTIVITY_DELTA[activity] ?? ACTIVITY_DELTA.light;

  // Maintenance intake: Mifflin RMR scaled by an activity multiplier that is
  // consistent with the delta*BW term used dynamically.
  const rmr0 = mifflinStJeor({ weightKg, heightCm, ageYears, sex });
  const maintenanceIntake =
    (rmr0 + delta * weightKg) / (1 - TEF_FRACTION);

  // Fit K so TEE(baseline) === maintenanceIntake exactly.
  const K =
    maintenanceIntake -
    (RMR_FFM_COEF * FFM +
      RMR_FM_COEF * FM +
      TEF_FRACTION * maintenanceIntake +
      delta * weightKg);

  return {
    heightCm, heightM, ageYears, sex, activity,
    delta, K, neatSensitivity,
    baselineIntake: maintenanceIntake,
    baselineWeightKg: weightKg,
    state: { FM, FFM, AT: 0, NEAT: 0 },
  };
}

/** Total energy expenditure (kcal/d) for a given state and intake. */
export function totalEnergyExpenditure(subject, state, intake, deltaOverride) {
  const bw = state.FM + state.FFM;
  const delta = deltaOverride ?? subject.delta;
  return (
    subject.K +
    RMR_FFM_COEF * state.FFM +
    RMR_FM_COEF * state.FM +
    TEF_FRACTION * intake +
    delta * bw +
    state.AT +
    (state.NEAT ?? 0)
  );
}

/**
 * Advance the state by dt days under a constant intake and activity delta.
 * Forward Euler; dt=1 day is stable for this system and matches the daily
 * granularity of the underlying data.
 */
export function step(subject, state, { intake, delta }, dt = 1) {
  const tee = totalEnergyExpenditure(subject, state, intake, delta);
  const imbalance = intake - tee; // kcal/d

  // Forbes partitioning reduces the 2-compartment ODE to one equation:
  //   rho_F*dFM + rho_L*(C/FM)*dFM = imbalance
  const FMsafe = Math.max(0.5, state.FM);
  const dFM = (imbalance / (RHO_FAT + (RHO_FFM * FORBES_C) / FMsafe)) * dt;
  const dFFM = (FORBES_C / FMsafe) * dFM;

  // Adaptive thermogenesis relaxes toward beta * (intake - baseline).
  const ATtarget = AT_BETA * (intake - subject.baselineIntake);
  const dAT = ((ATtarget - state.AT) / AT_TAU_DAYS) * dt;

  // NEAT rises to absorb part of a surplus only (zero on a deficit).
  const surplus = Math.max(0, intake - subject.baselineIntake);
  const NEATtarget = subject.neatSensitivity * surplus;
  const dNEAT = ((NEATtarget - (state.NEAT ?? 0)) / NEAT_TAU_DAYS) * dt;

  return {
    FM: Math.max(1.0, state.FM + dFM),
    FFM: Math.max(20.0, state.FFM + dFFM),
    AT: state.AT + dAT,
    NEAT: (state.NEAT ?? 0) + dNEAT,
  };
}

/** Convenience readouts derived from a state. */
export function readout(subject, state) {
  const weightKg = state.FM + state.FFM;
  const bmi = weightKg / (subject.heightM * subject.heightM);
  return {
    weightKg,
    fatMassKg: state.FM,
    leanMassKg: state.FFM,
    bodyFatPct: (state.FM / weightKg) * 100,
    bmi,
  };
}
