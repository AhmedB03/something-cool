/**
 * llm.js — optional language-model layer.
 *
 * THE RULE THIS FILE EXISTS TO ENFORCE: the model never produces an outcome.
 * It only translates English into an intervention structure that engine/ can
 * run, and afterwards narrates numbers the engine already computed. If it were
 * allowed to invent trajectories, none of the validation in
 * engine/energy.test.js would mean anything -- the app would be a chatbot
 * doing an impression of physiology.
 *
 * The deterministic parser in engine/parse.js handles the common phrasings with
 * no key, no network and no latency. This is the fallback for the long tail.
 *
 * Raw fetch rather than @anthropic-ai/sdk because the app is deliberately
 * buildless (no bundler, ES modules straight to the browser). A browser-side
 * key is only appropriate for local/personal use -- for anything shared, proxy
 * these calls through a server and keep the key there.
 */
import { DRUGS } from '../engine/interventions.js';

const API = 'https://api.anthropic.com/v1/messages';
const MODEL = 'claude-opus-5';
const KEY_STORE = 'corpus.anthropic_key';

export function getKey() {
  try { return localStorage.getItem(KEY_STORE) || ''; } catch { return ''; }
}
export function setKey(k) {
  try { k ? localStorage.setItem(KEY_STORE, k) : localStorage.removeItem(KEY_STORE); } catch { /* private mode */ }
}
export const isConfigured = () => !!getKey();

const SCENARIO_TOOL = {
  name: 'define_scenario',
  description:
    'Express what happens to the subject as a set of interventions the physiology ' +
    'engine can simulate. Describe only what is DONE to the body, never the outcome.',
  input_schema: {
    type: 'object',
    properties: {
      durationDays: { type: 'number', description: 'Total days to simulate.' },
      interventions: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: ['diet', 'intake', 'intakeScale', 'activity', 'drug'] },
            deltaKcal: { type: 'number', description: 'diet: kcal/day added; negative for a deficit' },
            absoluteKcal: { type: 'number', description: 'intake: fixed total kcal/day' },
            factor: { type: 'number', description: 'intakeScale: multiplier, 0.8 = 20% less food' },
            level: { type: 'string', enum: ['sedentary', 'light', 'moderate', 'active', 'athlete'] },
            deltaKcalPerDay: { type: 'number', description: 'activity: kcal/day of added exercise' },
            id: { type: 'string', enum: Object.keys(DRUGS) },
            adherence: { type: 'number', description: 'drug: 0..1' },
            startDay: { type: 'number' },
            endDay: { type: 'number', description: 'set this to model stopping an intervention' },
          },
          required: ['kind'],
        },
      },
    },
    required: ['interventions', 'durationDays'],
  },
};

const SYSTEM = `You translate a plain-English scenario about a human body into interventions for a physiology simulator.

Rules:
- Output ONLY what is done to the body. Never state or imply an outcome, weight change, or diagnosis: the engine computes those.
- Estimate energy amounts from ordinary knowledge of food and exercise (a can of soda ~150 kcal, a fast-food meal ~1100 kcal, an hour of running ~600 kcal).
- If a duration is not given, choose a sensible one and set durationDays.
- To model someone stopping, set endDay on that intervention and extend durationDays past it so the aftermath is visible.
- Available drugs: ${Object.entries(DRUGS).map(([k, d]) => `${k} (${d.name})`).join(', ')}.
- If the scenario is not something that can be expressed as diet, activity or a listed drug, return an empty interventions array.`;

async function callClaude(body) {
  const key = getKey();
  if (!key) throw new Error('no_key');
  const res = await fetch(API, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
      // Required for calls made directly from a browser rather than a server.
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`api_${res.status}: ${detail.slice(0, 200)}`);
  }
  return res.json();
}

/**
 * Fallback parse. Returns the same shape as engine/parse.js parseScenario,
 * or null if the model could not express the scenario.
 */
export async function parseWithLLM(text) {
  const msg = await callClaude({
    model: MODEL,
    max_tokens: 2000,
    system: SYSTEM,
    tools: [SCENARIO_TOOL],
    tool_choice: { type: 'tool', name: 'define_scenario' },
    messages: [{ role: 'user', content: text }],
  });

  const block = (msg.content || []).find((b) => b.type === 'tool_use');
  if (!block) return null;
  const out = block.input || {};
  const interventions = Array.isArray(out.interventions) ? out.interventions : [];
  if (!interventions.length) return null;
  return {
    interventions,
    durationDays: Math.max(1, Math.round(out.durationDays || 365)),
    matched: ['interpreted by Claude'],
    unresolved: false,
    viaLLM: true,
  };
}

/**
 * Narrate a finished simulation. Receives the engine's own numbers and is
 * explicitly forbidden from producing new ones.
 */
export async function narrate(planText, frames) {
  const first = frames[0], last = frames[frames.length - 1];
  const facts = {
    plan: planText,
    days: last.day,
    weightKg: [+first.weightKg.toFixed(1), +last.weightKg.toFixed(1)],
    bmi: [+first.bmi.toFixed(1), +last.bmi.toFixed(1)],
    bodyFatPct: [+first.bodyFatPct.toFixed(1), +last.bodyFatPct.toFixed(1)],
    systolic: [Math.round(first.markers.systolic), Math.round(last.markers.systolic)],
    hba1c: [+first.markers.hba1c.toFixed(1), +last.markers.hba1c.toFixed(1)],
    hepaticFatPct: [+first.markers.hepaticFatPct.toFixed(1), +last.markers.hepaticFatPct.toFixed(1)],
    organs: Object.fromEntries(Object.entries(last.organs).map(([k, o]) => [k, o.note])),
  };

  const msg = await callClaude({
    model: MODEL,
    max_tokens: 700,
    system:
      'You explain the output of a physiology simulation in plain language for a general audience. ' +
      'You are given the simulator\'s computed results as JSON. Use ONLY those numbers — never ' +
      'introduce a figure that is not in the JSON, and never estimate one yourself. Three or four ' +
      'short sentences. Say what changed and why it follows mechanistically. Do not give medical ' +
      'advice and do not address the reader as if this were about them.',
    messages: [{ role: 'user', content: JSON.stringify(facts) }],
  });
  return (msg.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
}
