/**
 * clinical.js — maps body composition onto organ-level physiology.
 *
 * IMPORTANT, AND THE HONEST CAVEAT FOR THE WHOLE PROJECT:
 * engine/energy.js is a mechanistic model with a real literature pedigree and
 * it is validated in engine/energy.test.js against published trial endpoints.
 * This file is NOT that. These are population-level associations fitted by hand
 * to reported effect sizes, applied to an individual. They are directionally
 * right and roughly the right magnitude; they are not causal, not individually
 * predictive, and not clinical advice. Anywhere a number here is used, it is a
 * visualisation of a trend, not a prediction about a person.
 *
 * Each organ returns a `strain` in 0..1 that drives the colour of its mesh.
 */

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const lerp = (a, b, t) => a + (b - a) * clamp01(t);

/** Visceral adipose fraction of total fat mass. Rises with total adiposity, higher in males. */
export function visceralFraction({ bodyFatPct, sex, ageYears }) {
  const sexTerm = sex === 'male' ? 0.14 : 0.08;
  const ageTerm = 0.0012 * Math.max(0, ageYears - 20);
  const adiposityTerm = 0.0022 * Math.max(0, bodyFatPct - 12);
  return clamp01(sexTerm + ageTerm + adiposityTerm);
}

/** Waist circumference (cm), regressed on fat mass and height. */
export function waistCm({ fatMassKg, heightCm, sex }) {
  const base = sex === 'male' ? 62 : 58;
  return base + 1.28 * fatMassKg + 0.09 * (heightCm - 170);
}

/**
 * Full clinical panel for a body state.
 * `baseline` is the same panel computed at the subject's starting weight, used
 * so that every marker is expressed as a delta from where this person started
 * rather than from a population mean.
 */
export function clinicalPanel(subject, readout) {
  const { weightKg, fatMassKg, bodyFatPct, bmi } = readout;
  const { sex, ageYears, heightCm } = subject;

  const vf = visceralFraction({ bodyFatPct, sex, ageYears });
  const visceralKg = fatMassKg * vf;
  const waist = waistCm({ fatMassKg, heightCm, sex });
  const dWeight = weightKg - subject.baselineWeightKg;
  const excessBmi = Math.max(0, bmi - 22);

  // --- Cardiovascular ---------------------------------------------------
  // ~1 mmHg systolic per kg of weight change is the consistent finding from
  // weight-loss trials (Neter et al., Hypertension 2003: -1.05 mmHg/kg).
  const systolic = 112 + 0.35 * Math.max(0, ageYears - 20) + 1.05 * dWeight
                   + (sex === 'male' ? 3 : 0);
  const diastolic = 72 + 0.15 * Math.max(0, ageYears - 20) + 0.60 * dWeight;

  // Left-ventricular mass index: obesity drives eccentric/concentric hypertrophy.
  const lvMassIndex = 78 + 1.9 * excessBmi + 0.30 * Math.max(0, systolic - 120);

  // --- Metabolic --------------------------------------------------------
  // HOMA-IR climbs steeply with visceral fat rather than total fat.
  const homaIR = 0.9 * Math.exp(0.13 * visceralKg);
  const fastingGlucose = 84 + 9.5 * Math.log(1 + Math.max(0, homaIR - 1.2));
  const hba1c = 5.0 + 0.028 * Math.max(0, fastingGlucose - 84);

  // --- Lipids -----------------------------------------------------------
  const triglycerides = 85 * Math.exp(0.030 * Math.max(0, bodyFatPct - 15));
  const hdl = Math.max(24, (sex === 'male' ? 52 : 62) - 0.72 * Math.max(0, bodyFatPct - 15));
  const ldl = 100 + 1.15 * excessBmi;

  // --- Liver ------------------------------------------------------------
  // Hepatic fat fraction; >5.5% is the steatosis (MASLD) threshold.
  const hepaticFatPct = clamp01(0.045 * visceralKg) * 100 * 0.9 + 1.2 * Math.max(0, visceralKg - 2);
  const steatosis = hepaticFatPct > 5.5;

  // --- Respiratory ------------------------------------------------------
  // Apnea-hypopnea index rises sharply with neck/upper-airway fat.
  const ahi = Math.max(0, 0.55 * Math.exp(0.115 * excessBmi) - 0.55) * (sex === 'male' ? 1.4 : 1.0);

  // --- Renal ------------------------------------------------------------
  const egfr = Math.max(45, 103 - 0.55 * Math.max(0, ageYears - 30) - 0.42 * excessBmi);

  // --- Musculoskeletal --------------------------------------------------
  // Knee joint reaction force is ~3.5x bodyweight in level gait; each kg of
  // body mass is therefore several kg of load per step.
  const kneeLoadN = 3.5 * weightKg * 9.81;

  // --- Systemic ---------------------------------------------------------
  const crp = 0.6 * Math.exp(0.075 * Math.max(0, bodyFatPct - 15));

  const markers = {
    systolic, diastolic, lvMassIndex,
    homaIR, fastingGlucose, hba1c,
    triglycerides, hdl, ldl,
    hepaticFatPct, steatosis,
    ahi, egfr, kneeLoadN, crp,
    visceralKg, waist, visceralFraction: vf,
  };

  const organs = {
    heart: {
      strain: clamp01(0.42 * lerp(0, 1, (systolic - 118) / 42) + 0.38 * lerp(0, 1, (lvMassIndex - 85) / 55) + 0.20 * lerp(0, 1, (ldl - 105) / 60)),
      label: 'Heart',
      note: systolic >= 140 ? 'Hypertensive range; pressure overload' :
            systolic >= 130 ? 'Elevated afterload' : 'Within range',
    },
    liver: {
      strain: clamp01((hepaticFatPct - 1) / 22),
      label: 'Liver',
      note: hepaticFatPct > 18 ? 'Severe steatosis; steatohepatitis risk' :
            steatosis ? 'Hepatic steatosis (MASLD)' : 'Within range',
    },
    pancreas: {
      strain: clamp01((homaIR - 1.1) / 6.5),
      label: 'Pancreas',
      note: hba1c >= 6.5 ? 'Type 2 diabetes range' :
            hba1c >= 5.7 ? 'Prediabetic range; beta-cell compensation' : 'Within range',
    },
    lungs: {
      strain: clamp01(ahi / 32),
      label: 'Lungs / airway',
      note: ahi >= 30 ? 'Severe sleep apnea' : ahi >= 15 ? 'Moderate sleep apnea' :
            ahi >= 5 ? 'Mild sleep apnea' : 'Within range',
    },
    kidneys: {
      strain: clamp01((100 - egfr) / 45),
      label: 'Kidneys',
      note: egfr < 60 ? 'Reduced filtration' : egfr < 90 ? 'Mildly reduced filtration' : 'Within range',
    },
    joints: {
      strain: clamp01(excessBmi / 20),
      label: 'Knees',
      note: excessBmi > 13 ? 'High cumulative cartilage load' :
            excessBmi > 6 ? 'Elevated joint load' : 'Within range',
    },
    brain: {
      strain: clamp01(0.5 * lerp(0, 1, (systolic - 125) / 40) + 0.5 * lerp(0, 1, (crp - 1.5) / 5)),
      label: 'Brain',
      note: systolic >= 140 ? 'Cerebrovascular risk elevated' : 'Within range',
    },
  };

  return { markers, organs };
}

/** Overall 0..1 severity, for the headline readout. */
export function systemicBurden(organs) {
  const vals = Object.values(organs).map((o) => o.strain);
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const worst = Math.max(...vals);
  return clamp01(0.6 * mean + 0.4 * worst);
}
