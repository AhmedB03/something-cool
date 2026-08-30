/**
 * body.js — a parametric human surface driven directly by body composition.
 *
 * The body is a signed-distance field: a skeleton of ~20 elliptical round-cone
 * primitives joined with a smooth minimum, meshed each update with surface nets
 * (web/surfacenets.js). Smooth-union is what gives real deltoids, a groin, and a
 * jaw-to-neck transition instead of the seams and open caps a lofted tube gives.
 *
 * Fat deposition is volume-conserving. The fat mass reported by the physiology
 * engine becomes a literal volume (adipose ~0.9 kg/L) and is distributed across
 * primitives by a regional deposition weight; each primitive's radius then grows
 * by exactly the amount needed to hold its share (dV/dr is analytic for a round
 * cone). The belly leads and the forearms barely move because the weights say
 * so, not because anything is animated by hand.
 */
import { surfaceNets } from './surfacenets.js';

const ADIPOSE_DENSITY = 900;    // kg/m^3
const LEAN_DENSITY = 1060;      // kg/m^3

/**
 * Primitives overlap heavily (that is what makes the smooth union work), and a
 * round cone's capacity term is dominated by its end caps -- which is exactly
 * the part that lands inside a neighbour and contributes no surface. So a given
 * deposited volume shows up as less girth than the arithmetic implies, and the
 * compensation runs above 1. Calibrated against NHANES/ISAK reference
 * circumferences by tools/anthropometry.mjs.
 */
export const CONFIG = { overlapCompensation: 1.50 };

/**
 * Skeleton in stature-normalised units (1.0 = standing height).
 * Landmarks follow standard proportional anthropometry (Drillis & Contini).
 *   sx/sz  cross-section scaling -- bodies are wider than deep
 *   fat    regional deposition weight (android trunk vs gynoid hip/thigh)
 *   lean   response to fat-free mass
 */
function skeleton(sex) {
  const male = sex === 'male';
  const P = [];
  const add = (o) => { P.push(o); return o; };
  const mirror = (o) => {
    P.push(o);
    P.push({ ...o, a: [-o.a[0], o.a[1], o.a[2]], b: [-o.b[0], o.b[1], o.b[2]] });
  };

  // ---- trunk -------------------------------------------------------------
  add({ name: 'pelvis', a: [0, 0.488, 0.000], b: [0, 0.545, 0.000],
        r1: male ? 0.0715 : 0.0765, r2: male ? 0.0695 : 0.0755,
        sx: male ? 1.06 : 1.16, sz: 0.86, fat: male ? 0.85 : 1.55, lean: 0.7 });
  add({ name: 'abdomen', a: [0, 0.545, 0.002], b: [0, 0.622, 0.002],
        r1: male ? 0.0695 : 0.0680, r2: male ? 0.0665 : 0.0640,
        sx: 1.00, sz: 0.88, fat: male ? 2.60 : 1.95, lean: 0.6 });
  add({ name: 'waist', a: [0, 0.622, 0.002], b: [0, 0.692, 0.000],
        r1: male ? 0.0665 : 0.0625, r2: male ? 0.0735 : 0.0690,
        sx: 1.00, sz: 0.84, fat: male ? 1.75 : 1.30, lean: 0.8 });
  add({ name: 'chest', a: [0, 0.692, 0.000], b: [0, 0.775, -0.002],
        r1: male ? 0.0735 : 0.0700, r2: male ? 0.0845 : 0.0770,
        sx: 1.10, sz: 0.82, fat: male ? 0.95 : 1.15, lean: 1.25 });
  add({ name: 'shoulders', a: [-(male ? 0.106 : 0.093), 0.792, -0.002],
        b: [male ? 0.106 : 0.093, 0.792, -0.002],
        r1: male ? 0.050 : 0.045, r2: male ? 0.050 : 0.045,
        sx: 1.0, sz: 0.94, fat: 0.55, lean: 1.35 });

  // Breast tissue is largely adipose, so it carries a real deposition weight
  // and tracks adiposity rather than being a fixed shape.
  if (!male) {
    mirror({ name: 'bust', a: [0.030, 0.735, 0.038], b: [0.046, 0.706, 0.046],
             r1: 0.043, r2: 0.038, sx: 1.0, sz: 1.0, fat: 1.05, lean: 0.3 });
  }

  // ---- head & neck -------------------------------------------------------
  // `blend` scales the smooth-union radius for this primitive. The head needs a
  // tight blend or the jaw, neck and skull fuse into one featureless mass; the
  // torso and limbs want the generous default so joints read as anatomy.
  add({ name: 'neck', a: [0, 0.802, -0.004], b: [0, 0.868, -0.008],
        r1: 0.037, r2: 0.032, sx: 1.0, sz: 1.02, fat: 0.50, lean: 0.8, blend: 0.55 });
  add({ name: 'head', a: [0, 0.920, -0.002], b: [0, 0.944, -0.004],
        r1: 0.054, r2: 0.052, sx: 0.80, sz: 1.02, fat: 0.16, lean: 0.25, blend: 0.35 });
  add({ name: 'jaw', a: [0, 0.899, 0.012], b: [0, 0.907, 0.016],
        r1: 0.036, r2: 0.042, sx: 0.80, sz: 0.92, fat: 0.42, lean: 0.2, blend: 0.35 });
  // A nose and brow are the minimum needed for the figure to read as
  // front-facing; without them the silhouette is ambiguous from any angle.
  add({ name: 'nose', a: [0, 0.933, 0.040], b: [0, 0.916, 0.054],
        r1: 0.011, r2: 0.009, sx: 0.80, sz: 0.85, fat: 0.02, lean: 0.05, blend: 0.22 });
  add({ name: 'brow', a: [-0.030, 0.948, 0.034], b: [0.030, 0.948, 0.034],
        r1: 0.013, r2: 0.013, sx: 1.0, sz: 0.85, fat: 0.03, lean: 0.05, blend: 0.25 });
  // Carved, not added: eye sockets are the cheapest cue that makes the head
  // read as a face and the figure as front-facing. Without them a smooth
  // ovoid is ambiguous from every angle.
  mirror({ name: 'eye', subtract: true, a: [0.020, 0.941, 0.055], b: [0.020, 0.939, 0.061],
           r1: 0.013, r2: 0.012, sx: 1.0, sz: 1.0, fat: 0, lean: 0 });

  // ---- arms --------------------------------------------------------------
  mirror({ name: 'upperarm', a: [male ? 0.107 : 0.095, 0.788, 0.000], b: [male ? 0.140 : 0.128, 0.632, -0.004],
        r1: male ? 0.0310 : 0.0275, r2: male ? 0.0240 : 0.0212,
        sx: 1.0, sz: 1.0, fat: 0.62, lean: 1.2 });
  mirror({ name: 'forearm', a: [male ? 0.140 : 0.128, 0.632, -0.004], b: [male ? 0.162 : 0.150, 0.492, 0.008],
        r1: male ? 0.0240 : 0.0212, r2: male ? 0.0185 : 0.0167,
        sx: 1.0, sz: 1.0, fat: 0.24, lean: 0.9 });
  mirror({ name: 'hand', a: [male ? 0.162 : 0.150, 0.492, 0.008], b: [male ? 0.168 : 0.156, 0.436, 0.012],
        r1: male ? 0.0195 : 0.0177, r2: male ? 0.0152 : 0.0135,
        sx: 1.0, sz: 0.58, fat: 0.05, lean: 0.4 });

  // ---- legs --------------------------------------------------------------
  mirror({ name: 'thigh', a: [male ? 0.048 : 0.052, 0.512, 0.000], b: [male ? 0.058 : 0.060, 0.292, 0.004],
        r1: male ? 0.062 : 0.062, r2: male ? 0.043 : 0.043,
        sx: 1.0, sz: 1.0, fat: male ? 0.70 : 1.25, lean: 1.15 });
  mirror({ name: 'calf', a: [male ? 0.058 : 0.060, 0.292, 0.004], b: [male ? 0.052 : 0.054, 0.062, -0.004],
        r1: male ? 0.043 : 0.042, r2: male ? 0.024 : 0.023,
        sx: 1.0, sz: 1.0, fat: male ? 0.32 : 0.62, lean: 1.0 });
  mirror({ name: 'foot', a: [male ? 0.052 : 0.054, 0.030, -0.014], b: [male ? 0.052 : 0.054, 0.024, 0.068],
        r1: 0.024, r2: 0.019, sx: 0.86, sz: 0.72, fat: 0.03, lean: 0.3 });

  return P;
}

/** Signed distance to a round cone (elliptical via axis scaling). iq's formulation. */
function sdRoundCone(px, py, pz, ax, ay, az, bx, by, bz, r1, r2) {
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const l2 = bax * bax + bay * bay + baz * baz;
  const rr = r1 - r2;
  const a2 = l2 - rr * rr;
  const il2 = 1.0 / l2;

  const pax = px - ax, pay = py - ay, paz = pz - az;
  const y = pax * bax + pay * bay + paz * baz;
  const z = y - l2;

  const xvx = pax * l2 - bax * y;
  const xvy = pay * l2 - bay * y;
  const xvz = paz * l2 - baz * y;
  const x2 = xvx * xvx + xvy * xvy + xvz * xvz;
  const y2 = y * y * l2;
  const z2 = z * z * l2;

  const k = Math.sign(rr) * rr * rr * x2;
  if (Math.sign(z) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
  if (Math.sign(y) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
  return (Math.sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
}

const smin = (a, b, k) => {
  const h = Math.max(0, Math.min(1, 0.5 + 0.5 * (b - a) / k));
  return b * (1 - h) + a * h - k * h * (1 - h);
};
/** Smooth subtraction: carves `d` out of the accumulated field. */
const smaxSub = (field, d, k) => -smin(-field, d, k);

export class HumanBody {
  constructor(THREE, sex = 'male', { voxel = 0.019 } = {}) {
    this.THREE = THREE;
    this.sex = sex;
    this.prims = skeleton(sex);
    this.voxel = voxel;
    this.geometry = new THREE.BufferGeometry();
  }

  /** Resolve current radii for a body composition, without meshing. */
  resolve({ heightM, fatMassKg, leanMassKg }) {
    const H = heightM;
    const male = this.sex === 'male';
    const essentialPct = male ? 0.035 : 0.115;
    const total = fatMassKg + leanMassKg;
    const depositKg = Math.max(0, fatMassKg - essentialPct * total);
    const fatVol = (depositKg / ADIPOSE_DENSITY) * CONFIG.overlapCompensation;

    const refLean = (male ? 21.5 : 18.2) * H * H;
    const leanVol = ((leanMassKg - refLean) / LEAN_DENSITY) * CONFIG.overlapCompensation;

    // dV/dr for each primitive, in world units
    let fatDenom = 0, leanDenom = 0;
    const caps = this.prims.map((p) => {
      const L = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1], p.b[2] - p.a[2]) * H;
      const r1 = p.r1 * H, r2 = p.r2 * H;
      const cap = (Math.PI * L * (r1 + r2) + 2 * Math.PI * (r1 * r1 + r2 * r2)) * p.sx * p.sz;
      if (!p.subtract) { fatDenom += p.fat * cap; leanDenom += p.lean * cap; }
      return cap;
    });

    return this.prims.map((p, i) => {
      const dFat = fatDenom > 0 ? (fatVol * p.fat) / fatDenom : 0;
      const dLean = leanDenom > 0 ? (leanVol * p.lean) / leanDenom : 0;
      const dr = dFat + dLean;
      return {
        ...p,
        A: [p.a[0] * H, p.a[1] * H, p.a[2] * H],
        B: [p.b[0] * H, p.b[1] * H, p.b[2] * H],
        R1: Math.max(0.006, p.r1 * H + dr),
        R2: Math.max(0.006, p.r2 * H + dr),
      };
    });
  }

  /**
   * Rebuild the mesh for a body composition.
   * @param {{heightM:number, fatMassKg:number, leanMassKg:number}} p
   */
  update(p, { only = null, voxel = null } = {}) {
    // Radii always resolve over the whole skeleton so each primitive keeps its
    // correct size; `only` filters what gets meshed, which is how the
    // calibration harness measures a torso without the arms fused to it.
    let prims = this.resolve(p);
    if (only) prims = prims.filter((q) => only.includes(q.name));
    const H = p.heightM;
    const blend = 0.030 * H;
    // Carving needs a far tighter blend than joining: at the union's 3 cm blend
    // a socket is wider than the feature it is supposed to dimple, and it
    // punches through the skull instead.
    const carveBlend = 0.007 * H;
    const v = voxel ?? this.voxel;

    // bounds from the resolved skeleton so a heavier body still fits
    let lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (const q of prims) {
      for (const [pt, r] of [[q.A, q.R1], [q.B, q.R2]]) {
        const ex = r * q.sx + blend, ez = r * q.sz + blend, ey = r + blend;
        lo[0] = Math.min(lo[0], pt[0] - ex); hi[0] = Math.max(hi[0], pt[0] + ex);
        lo[1] = Math.min(lo[1], pt[1] - ey); hi[1] = Math.max(hi[1], pt[1] + ey);
        lo[2] = Math.min(lo[2], pt[2] - ez); hi[2] = Math.max(hi[2], pt[2] + ez);
      }
    }
    for (let i = 0; i < 3; i++) { lo[i] -= v * 2; hi[i] += v * 2; }

    const dims = [0, 1, 2].map((i) => Math.max(4, Math.ceil((hi[i] - lo[i]) / v) + 1));
    const [nx, ny, nz] = dims;
    const field = this.field && this.field.length >= nx * ny * nz
      ? this.field : (this.field = new Float32Array(nx * ny * nz * 1.35 | 0));
    field.fill(1e3, 0, nx * ny * nz);

    // Rasterise each primitive only inside its own bounding box. Evaluating the
    // whole grid against every primitive would be ~20x the work for the same
    // result, since each primitive is local.
    // additive primitives first, then the carved ones
    for (const q of [...prims.filter((p) => !p.subtract), ...prims.filter((p) => p.subtract)]) {
      const ex = Math.max(q.R1, q.R2) * q.sx + blend * 2;
      const ey = Math.max(q.R1, q.R2) + blend * 2;
      const ez = Math.max(q.R1, q.R2) * q.sz + blend * 2;
      const i0 = Math.max(0, Math.floor((Math.min(q.A[0], q.B[0]) - ex - lo[0]) / v));
      const i1 = Math.min(nx - 1, Math.ceil((Math.max(q.A[0], q.B[0]) + ex - lo[0]) / v));
      const j0 = Math.max(0, Math.floor((Math.min(q.A[1], q.B[1]) - ey - lo[1]) / v));
      const j1 = Math.min(ny - 1, Math.ceil((Math.max(q.A[1], q.B[1]) + ey - lo[1]) / v));
      const k0 = Math.max(0, Math.floor((Math.min(q.A[2], q.B[2]) - ez - lo[2]) / v));
      const k1 = Math.min(nz - 1, Math.ceil((Math.max(q.A[2], q.B[2]) + ez - lo[2]) / v));

      const kb = blend * (q.blend ?? 1);
      const isx = 1 / q.sx, isz = 1 / q.sz;
      const ax = q.A[0] * isx, ay = q.A[1], az = q.A[2] * isz;
      const bx = q.B[0] * isx, by = q.B[1], bz = q.B[2] * isz;

      for (let k = k0; k <= k1; k++) {
        const pz = (lo[2] + k * v) * isz;
        for (let j = j0; j <= j1; j++) {
          const py = lo[1] + j * v;
          let idx = i0 + nx * (j + ny * k);
          for (let i = i0; i <= i1; i++, idx++) {
            const px = (lo[0] + i * v) * isx;
            const d = sdRoundCone(px, py, pz, ax, ay, az, bx, by, bz, q.R1, q.R2);
            const cur = field[idx];
            if (q.subtract) { field[idx] = smaxSub(cur, d, carveBlend); continue; }
            if (d > cur + kb) continue;
            field[idx] = d < cur - kb ? d : smin(d, cur, kb);
          }
        }
      }
    }

    // clip below the floor so the figure stands rather than floating
    for (let k = 0; k < nz; k++) {
      for (let j = 0; j < ny; j++) {
        const wy = lo[1] + j * v;
        if (wy >= 0) break;
        for (let i = 0; i < nx; i++) field[i + nx * (j + ny * k)] = Math.max(field[i + nx * (j + ny * k)], -wy);
      }
    }

    const { positions, indices } = surfaceNets(field, dims);
    for (let i = 0; i < positions.length; i += 3) {
      positions[i] = lo[0] + positions[i] * v;
      positions[i + 1] = lo[1] + positions[i + 1] * v;
      positions[i + 2] = lo[2] + positions[i + 2] * v;
    }

    const { THREE } = this;
    this.geometry.dispose();
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    this.geometry.computeVertexNormals();
    this.geometry.computeBoundingSphere();
    this.heightM = H;
    return this.geometry;
  }
}
