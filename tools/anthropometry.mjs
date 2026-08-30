/**
 * tools/anthropometry.mjs — measures the generated mesh against reference
 * circumference data. This is the calibration harness for body.js: geometry
 * that "looks about right" is not good enough when the whole premise is that
 * the visual is driven by real numbers.
 *
 * Run: node tools/anthropometry.mjs
 */
import { HumanBody } from '../web/body.js';

// minimal three.js surface used by body.js
const THREE = {
  BufferGeometry: class { constructor() { this.attributes = {}; } setAttribute(k, v) { this.attributes[k] = v; }
    setIndex() {} computeVertexNormals() {} computeBoundingSphere() {} dispose() {} },
  BufferAttribute: class { constructor(a, n) { this.array = a; this.itemSize = n; } },
};

/** Circumference of the torso cross-section at a height, excluding the arms. */
function circumferenceAt(geo, y, { excludeArms = true } = {}) {
  const pos = geo.attributes.position.array;
  const band = 0.012;
  const pts = [];
  for (let i = 0; i < pos.length; i += 3) {
    if (Math.abs(pos[i + 1] - y) < band) pts.push([pos[i], pos[i + 2]]);
  }
  if (pts.length < 8) return NaN;

  let xs = pts.map((p) => p[0]).sort((a, b) => a - b);
  let loX = -Infinity, hiX = Infinity;
  if (excludeArms) {
    // walk outward from x=0 through the contiguous cluster; a gap means a limb
    const gap = 0.022;
    let i = xs.findIndex((v) => v >= 0);
    if (i < 0) i = xs.length - 1;
    let a = i, b = i;
    while (a > 0 && xs[a] - xs[a - 1] < gap) a--;
    while (b < xs.length - 1 && xs[b + 1] - xs[b] < gap) b++;
    loX = xs[a]; hiX = xs[b];
  }
  const sel = pts.filter((p) => p[0] >= loX - 1e-6 && p[0] <= hiX + 1e-6);
  const w = Math.max(...sel.map((p) => p[0])) - Math.min(...sel.map((p) => p[0]));
  const d = Math.max(...sel.map((p) => p[1])) - Math.min(...sel.map((p) => p[1]));
  const A = w / 2, B = d / 2;
  return Math.PI * (3 * (A + B) - Math.sqrt((3 * A + B) * (A + 3 * B))) * 100; // cm
}

/** Limb circumference: isolate the lobe on one side. */
function limbCircumferenceAt(geo, y, minX) {
  const pos = geo.attributes.position.array;
  const pts = [];
  for (let i = 0; i < pos.length; i += 3) {
    if (Math.abs(pos[i + 1] - y) < 0.012 && pos[i] > minX) pts.push([pos[i], pos[i + 2]]);
  }
  if (pts.length < 6) return NaN;
  const w = Math.max(...pts.map((p) => p[0])) - Math.min(...pts.map((p) => p[0]));
  const d = Math.max(...pts.map((p) => p[1])) - Math.min(...pts.map((p) => p[1]));
  const A = w / 2, B = d / 2;
  return Math.PI * (3 * (A + B) - Math.sqrt((3 * A + B) * (A + 3 * B))) * 100;
}

const REFERENCE = {
  // NHANES / ISAK reference circumferences, cm
  male: [
    { bmi: 23, waist: 82, chest: 97, arm: 31, thigh: 55 },
    { bmi: 30, waist: 101, chest: 108, arm: 35, thigh: 60 },
    { bmi: 35, waist: 116, chest: 116, arm: 39, thigh: 64 },
    { bmi: 40, waist: 128, chest: 123, arm: 43, thigh: 68 },
  ],
  female: [
    { bmi: 22, waist: 74, chest: 86, arm: 27, thigh: 54 },
    { bmi: 30, waist: 92, chest: 98, arm: 32, thigh: 62 },
    { bmi: 35, waist: 103, chest: 105, arm: 35, thigh: 67 },
  ],
};

function report(sex, H, leanKg) {
  const b = new HumanBody(THREE, sex, { voxel: 0.011 });
  console.log(`\n${sex.toUpperCase()}  ${H} m, lean ${leanKg} kg   (measured vs reference)`);
  console.log('  BMI   waist        chest        upper-arm    thigh');
  for (const ref of REFERENCE[sex]) {
    const weight = ref.bmi * H * H;
    const fm = weight - leanKg;
    if (fm < 2) continue;
    const comp = { heightM: H, fatMassKg: fm, leanMassKg: leanKg };
    const t0 = performance.now();
    const torso = b.update(comp, { only: ['pelvis', 'abdomen', 'waist', 'chest', 'shoulders', 'bust'] });
    const waist = circumferenceAt(torso, 0.600 * H, { excludeArms: false });
    const chest = circumferenceAt(torso, 0.730 * H, { excludeArms: false });
    const armGeo = b.update(comp, { only: ['upperarm'] });
    const arm = limbCircumferenceAt(armGeo, 0.720 * H, 0);
    const legGeo = b.update(comp, { only: ['thigh'] });
    const thigh = limbCircumferenceAt(legGeo, 0.400 * H, 0);
    const geo = b.update(comp);
    const ms = performance.now() - t0;
    const cmp = (got, want) => `${got.toFixed(0).padStart(3)}/${String(want).padStart(3)}` +
      ` ${(got - want >= 0 ? '+' : '')}${(got - want).toFixed(0).padStart(3)}`;
    console.log(`  ${String(ref.bmi).padStart(3)}   ${cmp(waist, ref.waist)}   ${cmp(chest, ref.chest)}` +
      `   ${cmp(arm, ref.arm)}   ${cmp(thigh, ref.thigh)}   [${ms.toFixed(0)}ms, ${geo.attributes.position.array.length / 3} verts]`);
  }
}

report('male', 1.78, 60);
report('female', 1.65, 40);

// meshing cost at interactive resolution
const b = new HumanBody(THREE, 'male', { voxel: 0.019 });
b.update({ heightM: 1.78, fatMassKg: 15, leanMassKg: 60 });
let t = performance.now();
for (let i = 0; i < 12; i++) b.update({ heightM: 1.78, fatMassKg: 15 + i * 3, leanMassKg: 60 });
console.log(`\ninteractive voxel 19mm: ${((performance.now() - t) / 12).toFixed(1)} ms/frame`);
