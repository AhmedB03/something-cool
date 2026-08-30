/**
 * organs.js — anatomically placed organ meshes, coloured by physiological strain.
 *
 * Positions are in stature-normalised units (y = fraction of standing height),
 * so a 1.55 m and a 1.95 m subject both get correctly scaled viscera. Organs do
 * not move as the body gains fat -- the adipose is deposited around them, which
 * is both anatomically right and the reason the x-ray view reads the way it does.
 *
 * Colour is the fixed status palette (good/warning/serious/critical). Status
 * colour never carries meaning alone: every organ ships a text label and a
 * plain-language note in the side panel.
 */

export const STATUS = {
  good:     { hex: '#0ca30c', label: 'Normal' },
  warning:  { hex: '#fab219', label: 'Elevated' },
  serious:  { hex: '#ec835a', label: 'Serious' },
  critical: { hex: '#d03b3b', label: 'Critical' },
};

export function statusFor(strain) {
  if (strain < 0.22) return 'good';
  if (strain < 0.48) return 'warning';
  if (strain < 0.72) return 'serious';
  return 'critical';
}

/** key must match the organ keys emitted by engine/clinical.js */
/*
 * Semi-axes are in stature units, sized from adult organ dimensions: liver
 * ~15x10x12 cm in the right upper quadrant, heart ~12 cm long and left of
 * midline, lungs ~25 cm tall, kidneys retroperitoneal at ~L1-L3.
 */
export const ORGAN_DEFS = [
  { key: 'brain',    y: 0.930, x: 0,      z: -0.006, r: [0.037, 0.033, 0.032], seg: 20 },
  { key: 'lungs',    y: 0.748, x: 0.044,  z: -0.002, r: [0.032, 0.068, 0.040], seg: 18, mirror: true },
  { key: 'heart',    y: 0.732, x: -0.016, z: 0.022,  r: [0.024, 0.034, 0.020], seg: 20 },
  { key: 'liver',    y: 0.668, x: 0.030,  z: 0.014,  r: [0.051, 0.036, 0.041], seg: 18 },
  { key: 'pancreas', y: 0.641, x: -0.004, z: -0.010, r: [0.042, 0.010, 0.009], seg: 14 },
  { key: 'kidneys',  y: 0.634, x: 0.036,  z: -0.036, r: [0.017, 0.031, 0.011], seg: 14, mirror: true },
  { key: 'joints',   y: 0.292, x: 0.058,  z: 0.004,  r: [0.028, 0.030, 0.028], seg: 16, mirror: true },
];

/** Decorative viscera with no modelled strain, for anatomical plausibility. */
export const FILLER_DEFS = [
  { key: 'stomach',   y: 0.678, x: -0.036, z: 0.018,  r: [0.030, 0.026, 0.022], seg: 16 },
  { key: 'intestine', y: 0.578, x: 0,      z: 0.014,  r: [0.056, 0.044, 0.036], seg: 18 },
  { key: 'spleen',    y: 0.686, x: -0.054, z: -0.014, r: [0.018, 0.024, 0.014], seg: 14 },
];

export class OrganSystem {
  constructor(THREE) {
    this.THREE = THREE;
    this.group = new THREE.Group();
    this.meshes = {};      // key -> [mesh, ...]
    this.materials = {};

    const build = (def, isFiller) => {
      const sides = def.mirror ? [1, -1] : [1];
      const mat = new THREE.MeshStandardMaterial({
        color: isFiller ? 0x7d6a70 : 0x9c8085,
        emissive: 0x000000,
        roughness: 0.55,
        metalness: 0.0,
        transparent: true,
        opacity: 1,
      });
      this.materials[def.key] = mat;
      this.meshes[def.key] = sides.map((side) => {
        const geo = new THREE.SphereGeometry(1, def.seg * 2, def.seg);
        const m = new THREE.Mesh(geo, mat);
        m.userData = { def, side, isFiller };
        this.group.add(m);
        return m;
      });
    };
    ORGAN_DEFS.forEach((d) => build(d, false));
    FILLER_DEFS.forEach((d) => build(d, true));
  }

  /** Place and scale for a given stature. */
  layout(heightM) {
    for (const list of Object.values(this.meshes)) {
      for (const m of list) {
        const { def, side } = m.userData;
        m.position.set(def.x * heightM * side, def.y * heightM, def.z * heightM);
        m.scale.set(def.r[0] * heightM, def.r[1] * heightM, def.r[2] * heightM);
      }
    }
  }

  /**
   * @param {Record<string,{strain:number}>} organs from clinical.js
   * @param {number} pulse 0..1 animation phase, used to make critical organs breathe
   */
  applyStrain(organs, pulse = 0) {
    const { THREE } = this;
    for (const def of ORGAN_DEFS) {
      const o = organs[def.key];
      if (!o) continue;
      const mat = this.materials[def.key];
      const s = Math.max(0, Math.min(1, o.strain));
      const status = STATUS[statusFor(s)];
      const c = new THREE.Color(status.hex);
      // healthy tissue keeps its own colour; strain drives an emissive overlay
      const base = new THREE.Color(0x9c8085);
      mat.color.copy(base).lerp(c, Math.min(0.85, s * 1.1));
      const breathe = s > 0.7 ? 0.75 + 0.25 * Math.sin(pulse * Math.PI * 2) : 1;
      mat.emissive.copy(c).multiplyScalar(s * s * 1.15 * breathe);
    }
  }

  setVisible(v) { this.group.visible = v; }
  setFillerVisible(v) {
    for (const def of FILLER_DEFS) this.meshes[def.key].forEach((m) => (m.visible = v));
  }
}
