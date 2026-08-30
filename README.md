# Corpus

A mechanistic human physiology simulator with a 3D anatomical view. You describe
something that happens to a body in plain English — *"eats a 2000 calorie surplus
for a year"*, *"takes semaglutide for 68 weeks then stops"* — and the engine
simulates it day by day. The model's shape is computed from the resulting body
composition, and organ systems are coloured by their modelled strain.

<!-- screenshots: run `npm run screenshots` -->

## The one idea this is built around

**The language model never produces an outcome.**

It has exactly two jobs: turn your sentence into a typed *intervention* (what was
done to the body), and afterwards describe numbers the engine already computed.
Everything in between is a deterministic ODE system that can be tested against
published data — and is, in `engine/energy.test.js`.

If an LLM were allowed to invent the trajectory, nothing here could be validated
and the project would be a chatbot doing an impression of physiology. That single
constraint is what makes it a simulator instead.

The deterministic parser in `engine/parse.js` handles the common phrasings with no
key, no network and no latency. Claude is an optional fallback for the long tail.

## What is actually validated

The energy-balance core is a two-compartment dynamic model (Hall 2011 with Forbes
partitioning, plus adaptive thermogenesis and a NEAT response). It is *not* the
"3500 kcal = 1 lb" rule, which is static and predicts unbounded linear weight
change; real bodies plateau because expenditure rises with mass.

One parameter set has to reproduce all of these at once:

| Study | Endpoint | Model |
|---|---|---|
| Bouchard 1990 (twin overfeeding) | +8.1 kg at 100 d | +8.1 kg |
| STEP-1 (semaglutide 2.4 mg) | −14.9% at 68 wk | −15.0% |
| SURMOUNT-1 (tirzepatide 15 mg) | −20.9% at 72 wk | −21.1% |
| SCALE (liraglutide 3.0 mg) | −8.0% at 56 wk | −7.3% |
| XENDOS (orlistat 120 mg) | −9.6% at 52 wk | −9.6% |
| STEP-1 placebo arm | −2.4% at 68 wk | −2.6% |

Drugs are defined by *mechanism* (their effect on energy intake), never by a
weight-loss number. The weight change is an emergent prediction, which is why
comparing it to the trial endpoint means something.

`npm test` runs these. The mesh has its own calibration harness:
`npm run anthropometry` measures the generated geometry against NHANES/ISAK
reference circumferences (currently within ~3 cm across BMI 23–40).

## What is not validated

`engine/clinical.js` — blood pressure, HOMA-IR, lipids, hepatic fat, apnea index,
eGFR — is population-level association fitted by hand to reported effect sizes and
applied to an individual. It is directionally right and roughly the right
magnitude. It is not causal, not individually predictive, and not medical advice.
The file says so at the top, where it matters.

## Running it

```bash
npm install        # only needed for the build and test tooling
npm test           # validation suite
npm run serve      # then open http://localhost:8080/web/index.html
npm run build      # single-file dist/corpus.html with three.js bundled in
```

Development is buildless — `web/` is ES modules served straight to the browser,
with three.js vendored under `web/vendor/`. There is no watch process and no
bundler in the loop. `npm run build` exists only to emit a shareable single file.

To enable the optional Claude layer, add an Anthropic API key under
**Language model** in the panel. It is kept in browser local storage; use a
personal key, and put a server in front of it for anything shared.

## How the body is drawn

The mesh is not a scanned model that gets scaled. It is a signed-distance field —
about twenty elliptical round-cone primitives joined with a smooth minimum, meshed
each update with surface nets (`web/surfacenets.js`). Smooth-union is what gives
deltoids, a groin and a jaw instead of the seams and open caps a lofted tube gives;
re-deriving topology every update is what lets the arms stop being separate from
the torso as the body gains mass.

Fat deposition is volume-conserving. The fat mass the engine reports becomes a
literal volume (adipose ≈ 0.9 kg/L), distributed across primitives by a regional
deposition weight, and each primitive's radius grows by exactly the amount needed
to hold its share. The belly leads and the forearms barely move because the
weights say so, not because anything is animated by hand. Male and female
distributions differ (android vs gynoid), and that difference is visible in the
harness output, not just on screen.

## Layout

```
engine/          pure physiology. no DOM, no rendering, fully testable
  energy.js        two-compartment energy balance (the validated core)
  clinical.js      organ-level markers (associations, not mechanism)
  interventions.js typed intervention schema + pharmacodynamic library
  simulate.js      run loop and virtual populations
  parse.js         deterministic English -> interventions
web/             the view. reads engine output, never computes physiology
  body.js          SDF skeleton + volume-conserving fat deposition
  surfacenets.js   isosurface extraction
  organs.js        anatomically placed viscera, status-coloured
  chart.js         trajectory chart
  llm.js           optional Claude layer
tools/           calibration and build harnesses
docs/ROADMAP.md  where this could go, and where it can't
```

## Scope

This is an educational simulator. It models a *generic* body under a specified
regimen. It is not a description of any individual, it does not account for
genetics, medication interactions, eating disorders, or disease states, and
nothing it outputs is medical advice.
