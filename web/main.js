/**
 * main.js — scene, playback and UI wiring.
 *
 * The renderer is a pure view over engine output. It never computes physiology;
 * it reads a frame from the trajectory and draws it. Swapping the mesh for a
 * scanned or sculpted asset later means reimplementing HumanBody.update() and
 * nothing else.
 */
import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
import { HumanBody } from './body.js';
import { OrganSystem, STATUS, statusFor, ORGAN_DEFS } from './organs.js';
import { TrajectoryChart, humanDuration } from './chart.js';
import { createSubject } from '../engine/energy.js';
import { simulate } from '../engine/simulate.js';
import { parseScenario } from '../engine/parse.js';
import { describePlan } from '../engine/interventions.js';
import { parseWithLLM, narrate, getKey, setKey, isConfigured } from './llm.js';

// ---------------------------------------------------------------- scene ----
const canvas = document.getElementById('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 60);
camera.position.set(1.18, 1.16, 3.05);

const controls = new OrbitControls(camera, canvas);
controls.target.set(0, 0.90, 0);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.minDistance = 1.1;
controls.maxDistance = 7;
controls.maxPolarAngle = Math.PI * 0.88;
controls.enablePan = false;
// Auto-rotate the camera rather than the scene, so stopping the idle spin
// always leaves the figure in a known orientation rather than wherever it drifted.
controls.autoRotate = true;
controls.autoRotateSpeed = 0.9;

// Three-point lighting plus a cool rim; the rim is what gives the silhouette
// its edge against the dark background.
scene.add(new THREE.HemisphereLight(0x2a3c4e, 0x05080b, 0.85));
const key = new THREE.DirectionalLight(0xfff2e6, 2.5); key.position.set(2.4, 3.4, 2.6);
const fill = new THREE.DirectionalLight(0x6da7ec, 0.85); fill.position.set(-2.8, 1.4, 1.6);
const rim = new THREE.DirectionalLight(0x9fd4ff, 2.2); rim.position.set(-1.4, 2.2, -3.2);
const under = new THREE.PointLight(0x2a78d6, 0.6, 6); under.position.set(0, 0.15, 1.0);
scene.add(key, fill, rim, under);

// soft contact shadow
{
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const rad = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  rad.addColorStop(0, 'rgba(0,0,0,0.55)'); rad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = rad; g.fillRect(0, 0, 128, 128);
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(1.5, 1.0),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }),
  );
  plane.rotation.x = -Math.PI / 2; plane.position.y = 0.002;
  scene.add(plane);
}

// ---------------------------------------------------------------- body -----
const skinMat = new THREE.MeshPhysicalMaterial({
  color: 0xd8a184, roughness: 0.62, metalness: 0.0,
  clearcoat: 0.28, clearcoatRoughness: 0.62, sheen: 0.4, sheenColor: 0xffd9c4,
});

/** Fresnel shell used for the x-ray view: edges stay bright, interior goes clear. */
const xrayMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, side: THREE.DoubleSide,
  blending: THREE.AdditiveBlending,
  uniforms: { uColor: { value: new THREE.Color(0x7fc4ff) }, uPower: { value: 2.6 }, uOpacity: { value: 0.55 } },
  vertexShader: `
    varying vec3 vN; varying vec3 vV;
    void main(){
      vec4 mv = modelViewMatrix * vec4(position,1.0);
      vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: `
    uniform vec3 uColor; uniform float uPower; uniform float uOpacity;
    varying vec3 vN; varying vec3 vV;
    void main(){
      float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), uPower);
      gl_FragColor = vec4(uColor * f, f * uOpacity);
    }`,
});

const VOXEL_PLAY = 0.024, VOXEL_STILL = 0.0155;
let body = new HumanBody(THREE, 'male');
let bodyMesh = new THREE.Mesh(body.geometry, skinMat);
scene.add(bodyMesh);

const organs = new OrganSystem(THREE);
scene.add(organs.group);

// ---------------------------------------------------------------- state ----
let subject = null;
let trajectory = null;
let frameIndex = 0;
let playing = false;
let playT = 0;
let viewMode = 'skin';
let idleSpin = true;   // camera drifts until the viewer interacts or runs a scenario

const PLAY_SECONDS = 7;

function buildSubject() {
  const sex = document.getElementById('f-sex').value;
  const s = createSubject({
    sex,
    ageYears: +document.getElementById('f-age').value,
    heightCm: +document.getElementById('f-height').value,
    weightKg: +document.getElementById('f-weight').value,
    activity: document.getElementById('f-activity').value,
  });
  if (body.sex !== sex) {
    scene.remove(bodyMesh);
    body.geometry.dispose();
    body = new HumanBody(THREE, sex);
    bodyMesh = new THREE.Mesh(body.geometry, viewMode === 'skin' ? skinMat : xrayMat);
    scene.add(bodyMesh);
  }
  return s;
}

function showFrame(i, { fine = false } = {}) {
  if (!trajectory) return;
  frameIndex = Math.max(0, Math.min(trajectory.frames.length - 1, Math.round(i)));
  const f = trajectory.frames[frameIndex];
  body.update(
    { heightM: subject.heightM, fatMassKg: f.fatMassKg, leanMassKg: f.leanMassKg },
    { voxel: fine ? VOXEL_STILL : VOXEL_PLAY },
  );
  bodyMesh.geometry = body.geometry;
  organs.layout(subject.heightM);
  organs.applyStrain(f.organs, performance.now() / 1400);
  paintReadouts(f);
  document.getElementById('scrub').value = String(
    (frameIndex / (trajectory.frames.length - 1)) * 100,
  );
  const badge = document.getElementById('daybadge');
  badge.hidden = false;
  badge.innerHTML = `day <b>${f.day}</b> &nbsp;·&nbsp; ${humanDuration(f.day)}`;
}

// ------------------------------------------------------------- readouts ----
const STAT_DEFS = [
  { k: 'Weight', get: (f) => f.weightKg, unit: 'kg', dec: 1 },
  { k: 'BMI', get: (f) => f.bmi, unit: '', dec: 1 },
  { k: 'Body fat', get: (f) => f.bodyFatPct, unit: '%', dec: 1 },
  { k: 'Waist', get: (f) => f.markers.waist, unit: 'cm', dec: 0 },
];

const MARKER_DEFS = [
  { k: 'Systolic BP', get: (f) => f.markers.systolic, unit: 'mmHg', dec: 0, worseUp: true },
  { k: 'Fasting glucose', get: (f) => f.markers.fastingGlucose, unit: 'mg/dL', dec: 0, worseUp: true },
  { k: 'HbA1c', get: (f) => f.markers.hba1c, unit: '%', dec: 1, worseUp: true },
  { k: 'HOMA-IR', get: (f) => f.markers.homaIR, unit: '', dec: 1, worseUp: true },
  { k: 'Triglycerides', get: (f) => f.markers.triglycerides, unit: 'mg/dL', dec: 0, worseUp: true },
  { k: 'HDL', get: (f) => f.markers.hdl, unit: 'mg/dL', dec: 0, worseUp: false },
  { k: 'Liver fat', get: (f) => f.markers.hepaticFatPct, unit: '%', dec: 1, worseUp: true },
  { k: 'Apnea index', get: (f) => f.markers.ahi, unit: '/hr', dec: 1, worseUp: true },
  { k: 'Knee load', get: (f) => f.markers.kneeLoadN / 1000, unit: 'kN', dec: 2, worseUp: true },
  { k: 'CRP', get: (f) => f.markers.crp, unit: 'mg/L', dec: 1, worseUp: true },
];

function paintReadouts(f) {
  const base = trajectory.frames[0];

  document.getElementById('stats').innerHTML = STAT_DEFS.map((d) => {
    const v = d.get(f), b = d.get(base), dv = v - b;
    const cls = Math.abs(dv) < 0.05 ? '' : dv > 0 ? 'up' : 'down';
    return `<div class="stat"><div class="k">${d.k}</div>
      <div class="v">${v.toFixed(d.dec)}${d.unit}</div>
      <div class="d ${cls}">${dv >= 0 ? '+' : ''}${dv.toFixed(d.dec)}</div></div>`;
  }).join('');

  document.getElementById('organlist').innerHTML = ORGAN_DEFS.map((def) => {
    const o = f.organs[def.key];
    if (!o) return '';
    const st = statusFor(o.strain);
    return `<div class="organ" style="border-left-color:${STATUS[st].hex}">
      <span class="chip" style="background:${STATUS[st].hex}"></span>
      <span class="nm">${o.label}</span>
      <span class="st s-${st}">${STATUS[st].label}</span>
      <span class="note">${o.note}</span></div>`;
  }).join('');

  document.getElementById('markerlist').innerHTML = MARKER_DEFS.map((d) => {
    const v = d.get(f), b = d.get(base), dv = v - b;
    const worse = d.worseUp ? dv > 0 : dv < 0;
    const cls = Math.abs(dv) < (d.dec ? 0.05 : 0.5) ? '' : worse ? 'up' : 'down';
    return `<tr><td>${d.k}</td><td>${v.toFixed(d.dec)} <span style="color:var(--ink-3);font-weight:400">${d.unit}</span></td>
      <td class="${cls}">${dv >= 0 ? '+' : ''}${dv.toFixed(d.dec)}</td></tr>`;
  }).join('');
}

// ---------------------------------------------------------------- chart ----
const chart = new TrajectoryChart(document.getElementById('chartbox'), {
  onScrub: (i) => { playing = false; setPlayIcon(); showFrame(i, { fine: true }); },
});

// ------------------------------------------------------------------ run ----
async function run(text) {
  const out = document.getElementById('parsed');
  let parsed = parseScenario(text);

  // The deterministic parser first; Claude only for what it cannot resolve.
  if (parsed.unresolved && isConfigured()) {
    out.className = '';
    out.textContent = 'Interpreting…';
    try {
      parsed = (await parseWithLLM(text)) ?? parsed;
    } catch (err) {
      out.className = 'err';
      out.textContent = `Claude could not be reached (${err.message}). Falling back to the built-in parser.`;
    }
  }

  if (parsed.unresolved) {
    out.className = 'err';
    out.innerHTML = isConfigured()
      ? 'That could not be expressed as a change in diet, activity or medication.'
      : 'Could not read that as a change to the body. Try naming a calorie change, an ' +
        'activity level, an exercise habit, or a drug — or add an API key under ' +
        '<b>Language model</b> to have Claude interpret it.';
    return;
  }

  subject = buildSubject();
  const days = parsed.durationDays ?? 365;
  const sampleEvery = Math.max(1, Math.round(days / 400));
  trajectory = simulate(subject, parsed.interventions, days, { sampleEvery });

  out.className = '';
  out.innerHTML = `<b>${describePlan(parsed.interventions).join(' · ')}</b> over ${humanDuration(days)}` +
    ` — maintenance ${Math.round(subject.baselineIntake)} kcal/day`;

  const markers = parsed.interventions
    .filter((iv) => iv.endDay && iv.endDay < days)
    .map((iv) => ({ day: iv.endDay, label: 'stopped' }));

  chart.render(trajectory.frames.map((f) => ({ day: f.day, value: f.weightKg })),
    { label: 'Body weight', unit: 'kg', markers });

  document.getElementById('empty').hidden = true;
  if (idleSpin) { idleSpin = false; camera.position.set(1.18, 1.16, 3.05); }
  playT = 0; playing = true; setPlayIcon();
  showFrame(0, { fine: true });

  // Narration is optional and never blocks the simulation.
  const nblk = document.getElementById('narrationblk');
  const nel = document.getElementById('narration');
  if (isConfigured()) {
    nblk.hidden = false;
    nel.className = 'loading';
    nel.textContent = 'Reading the result…';
    const planText = `${describePlan(parsed.interventions).join(' and ')} over ${humanDuration(days)}`;
    const forFrames = trajectory.frames;
    narrate(planText, forFrames).then((txt) => {
      if (trajectory.frames !== forFrames) return; // a newer run superseded this
      nel.className = '';
      nel.textContent = txt;
    }).catch(() => {
      nblk.hidden = true;
    });
  } else {
    nblk.hidden = true;
  }
}

// ------------------------------------------------------------------- ui ----
const SUGGESTIONS = [
  'eats a 2000 calorie surplus for a year',
  'takes semaglutide for 68 weeks',
  'sedentary desk job for 10 years',
  '500 kcal deficit and runs 5k a day for 6 months',
  'tirzepatide for 72 weeks then stops',
  'eats only 1200 calories for 90 days',
];
document.getElementById('suggest').innerHTML =
  SUGGESTIONS.map((s) => `<button type="button">${s}</button>`).join('');
document.getElementById('suggest').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  document.getElementById('q').value = b.textContent;
  run(b.textContent);
});

document.getElementById('go').addEventListener('click', () => run(document.getElementById('q').value));

const keyInput = document.getElementById('f-key');
keyInput.value = getKey();
keyInput.addEventListener('change', (e) => setKey(e.currentTarget.value.trim()));
document.getElementById('q').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') run(e.currentTarget.value);
});

document.getElementById('scrub').addEventListener('input', (e) => {
  if (!trajectory) return;
  playing = false; setPlayIcon();
  showFrame((+e.currentTarget.value / 100) * (trajectory.frames.length - 1), { fine: true });
});

const playBtn = document.getElementById('play');
function setPlayIcon() { playBtn.innerHTML = playing ? '&#10073;&#10073;' : '&#9654;'; }
playBtn.addEventListener('click', () => {
  if (!trajectory) return;
  if (!playing && frameIndex >= trajectory.frames.length - 1) playT = 0;
  playing = !playing; setPlayIcon();
});

document.getElementById('viewmodes').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  viewMode = b.dataset.mode;
  for (const btn of e.currentTarget.querySelectorAll('button')) {
    btn.setAttribute('aria-pressed', String(btn === b));
  }
  bodyMesh.material = viewMode === 'skin' ? skinMat : xrayMat;
  bodyMesh.visible = viewMode !== 'organs' ? true : true;
  if (viewMode === 'organs') { bodyMesh.material = xrayMat; xrayMat.uniforms.uOpacity.value = 0.16; }
  else if (viewMode === 'xray') { xrayMat.uniforms.uOpacity.value = 0.5; }
  organs.setVisible(viewMode !== 'skin');
  organs.setFillerVisible(viewMode !== 'organs');
});

for (const id of ['f-sex', 'f-age', 'f-height', 'f-weight', 'f-activity']) {
  document.getElementById(id).addEventListener('change', () => {
    if (document.getElementById('q').value.trim()) run(document.getElementById('q').value);
  });
}

canvas.addEventListener('pointerdown', () => { idleSpin = false; });

// ---------------------------------------------------------------- frame ----
function resize() {
  const stage = document.getElementById('stage');
  const w = stage.clientWidth, h = stage.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();

  // Keep the whole figure in frame on any viewport. A narrow, short stage (a
  // phone) needs the camera further back than a wide desktop one.
  const targetY = 0.90, figureTop = 1.95, figureHalf = figureTop - targetY;
  const vFov = (camera.fov * Math.PI) / 180;
  const needV = figureHalf / Math.tan(vFov / 2);
  const needH = (figureTop * 0.34) / Math.tan(Math.atan(Math.tan(vFov / 2) * camera.aspect));
  const dist = Math.max(needV, needH) * 1.06;
  const dir = camera.position.clone().sub(controls.target).normalize();
  camera.position.copy(controls.target).addScaledVector(dir, dist);
  controls.minDistance = dist * 0.45;
  if (trajectory) {
    chart.render(trajectory.frames.map((f) => ({ day: f.day, value: f.weightKg })),
      { label: 'Body weight', unit: 'kg' });
  }
}
addEventListener('resize', resize);

let last = performance.now();
function tick(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;

  if (playing && trajectory) {
    playT += dt / PLAY_SECONDS;
    const done = playT >= 1;
    if (done) { playT = 1; playing = false; setPlayIcon(); }
    // ease so the early, fast-changing part of the curve is readable
    const eased = 1 - Math.pow(1 - playT, 1.7);
    // coarse voxels while morphing, one fine rebuild when it settles
    showFrame(eased * (trajectory.frames.length - 1), { fine: done });
  } else if (trajectory && viewMode !== 'skin') {
    organs.applyStrain(trajectory.frames[frameIndex].organs, now / 1400);
  }

  controls.autoRotate = idleSpin;
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}

// initial pose: a neutral subject so the stage is never empty
subject = buildSubject();
trajectory = simulate(subject, [], 1);
body.update({ heightM: subject.heightM, fatMassKg: subject.state.FM, leanMassKg: subject.state.FFM },
  { voxel: VOXEL_STILL });
bodyMesh.geometry = body.geometry;
organs.layout(subject.heightM);
organs.setVisible(false);
resize();
requestAnimationFrame(tick);
