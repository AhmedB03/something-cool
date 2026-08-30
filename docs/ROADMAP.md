# Where this goes, and where it doesn't

Corpus started as a visualiser. The interesting question is whether it is a step
toward simulating drug trials rather than running all of them in people. This is
an honest attempt to answer that.

## The short version

Yes, it is a real stepping stone — but the 3D model is not the part that
transfers. The transferable parts are the **architecture** and the **validation
discipline**. The graphics are the demo; the engine is the thesis.

## What already transfers

Three things in this repo are the actual skeleton of a quantitative systems
pharmacology (QSP) model, which is the discipline that underpins in-silico trials:

**1. Typed intervention → ODE system → biomarker trajectory.**
`interventions.js` → `energy.js` → `clinical.js` is exactly the shape of a QSP
model: a defined perturbation drives a mechanistic dynamical system, which drives
downstream readouts. Scaling this up means more state variables and better-founded
couplings — not a different architecture.

**2. Drugs defined by mechanism, not by effect.**
Every entry in `DRUGS` is a statement about energy intake, never about weight. The
weight change is an emergent prediction. That is the only way a simulation can be
*wrong* in a useful sense, and it is what makes the trial-endpoint tests in
`energy.test.js` meaningful rather than circular. This is the single most
important habit in the codebase.

**3. Virtual populations.**
`virtualPopulation()` resamples the parameters that actually carry
inter-individual variance and runs the same protocol across N synthetic subjects.
A single simulated patient gives you a mean; a population gives you a response
distribution, which is what a trial actually measures. Running thousands of these
in parallel is the literal mechanism behind "more trials, faster, in parallel".
The parameter that carries the variance here — NEAT sensitivity, from Levine 1999 —
was chosen because it is measured, not because it made the spread look right.

## What has to be built next, roughly in order

1. **PK/PD.** Right now a drug is a step function on energy intake. A real model
   needs dose → plasma concentration over time (a compartmental PK model) →
   receptor occupancy → effect. That is what lets you ask about dose, schedule,
   missed doses, and titration, rather than just "on the drug or not".
2. **Physiologically based PK (PBPK).** Perfusion-limited tissue compartments with
   real organ volumes and blood flows. This is the most regulator-accepted class of
   model that exists today, and it is a natural fit for a body whose organ volumes
   you are already tracking.
3. **More coupled systems.** Glucose–insulin dynamics as an actual ODE loop rather
   than a regression. Then blood pressure regulation, lipoprotein kinetics.
4. **Parameter identifiability and uncertainty.** Fitting more parameters to the
   same handful of endpoints is how you get a model that reproduces everything it
   was fitted to and predicts nothing. Sensitivity analysis and held-out trial
   validation matter more than adding mechanisms.
5. **Validation infrastructure.** The test suite in this repo is the seed of the
   thing that actually matters: a corpus of digitised trial endpoints the model has
   to hit simultaneously, with the ones it *fails* recorded rather than removed.

## Where the ceiling is

Being straight about this, because the gap between the ambition and the reality is
where projects like this go wrong:

- **In-silico evidence is accepted today as supporting, not pivotal.** PBPK models
  genuinely do replace some drug–drug-interaction studies and support pediatric
  dose selection; that is real and it is narrow. No regulator currently accepts a
  simulation in place of a pivotal efficacy trial, and nothing on the near horizon
  changes that.
- **The FDA Modernization Act 2.0 (2022) is about animal testing, not human
  trials.** It removed the statutory requirement for animal testing and named
  computer modelling among the acceptable alternatives. It is a real tailwind and
  it is routinely overstated as permission to skip human trials. It is not that.
- **The hard part is validation, not simulation.** Writing an ODE system is a
  weekend. Establishing that it predicts held-out trial outcomes across populations
  it was not fitted to is the actual work, and it is gated on access to
  patient-level trial data that mostly is not public.
- **You can only simulate mechanisms you know.** Trials catch the things nobody
  modelled — idiosyncratic hepatotoxicity, rare immune reactions, effects in
  subgroups nobody thought to include. A simulation is structurally incapable of
  surprising you in the way a trial can. That is not a limitation to engineer
  around; it is the reason trials exist.

## The honest framing

Simulation's realistic near-term role is **shrinking and sharpening** trials, not
replacing them: better dose selection so fewer arms are wasted, better enrichment
so you enrol the patients most likely to show an effect, better sample-size
estimates, better bridging between populations. Every one of those makes drug
development meaningfully faster. None of them is "the trial happened in a
computer".

That is a less dramatic goal than a digital human, and it is a genuinely valuable
one that a person can actually make progress on. The path runs through QSP and
PBPK literature and through validation data — not through better graphics.
