/**
 * surfacenets.js — isosurface extraction (naive surface nets).
 *
 * Chosen over marching cubes because organic bodies need smooth, well-shaped
 * quads at high-curvature joins (shoulder, groin, neck) rather than the sliver
 * triangles marching cubes produces there, and because the topology of the body
 * genuinely changes as it gains mass -- arms stop being separate from the torso.
 * A mesher that re-derives topology every frame handles that for free; a fixed
 * vertex-topology loft cannot.
 *
 * Algorithm: Gibson 1998, in the form popularised by mikolalysenko/isosurface.
 * The 256-entry edge table is derived at load time rather than hardcoded.
 */

const cubeEdges = new Int32Array(24);
const edgeTable = new Int32Array(256);

(function init() {
  let k = 0;
  for (let i = 0; i < 8; ++i) {
    for (let j = 1; j <= 4; j <<= 1) {
      const p = i ^ j;
      if (i <= p) { cubeEdges[k++] = i; cubeEdges[k++] = p; }
    }
  }
  for (let i = 0; i < 256; ++i) {
    let em = 0;
    for (let j = 0; j < 24; j += 2) {
      const a = !!(i & (1 << cubeEdges[j]));
      const b = !!(i & (1 << cubeEdges[j + 1]));
      em |= a !== b ? (1 << (j >> 1)) : 0;
    }
    edgeTable[i] = em;
  }
})();

/**
 * @param {Float32Array} data scalar field, negative inside, laid out
 *        x + dims[0]*(y + dims[1]*z)
 * @param {number[]} dims grid point counts [nx, ny, nz]
 * @returns {{positions:Float32Array, indices:Uint32Array}}
 */
export function surfaceNets(data, dims) {
  const verts = [];
  const faces = [];
  const R = [1, dims[0] + 1, (dims[0] + 1) * (dims[1] + 1)];
  const grid = new Float32Array(8);
  const buffer = new Int32Array(R[2] * 2);
  let bufNo = 1;
  let n = 0;
  const x = [0, 0, 0];

  for (x[2] = 0; x[2] < dims[2] - 1; ++x[2], n += dims[0], bufNo ^= 1, R[2] = -R[2]) {
    let m = 1 + (dims[0] + 1) * (1 + bufNo * (dims[1] + 1));
    for (x[1] = 0; x[1] < dims[1] - 1; ++x[1], ++n, m += 2) {
      for (x[0] = 0; x[0] < dims[0] - 1; ++x[0], ++n, ++m) {
        let mask = 0, g = 0, idx = n;
        for (let k = 0; k < 2; ++k, idx += dims[0] * (dims[1] - 2)) {
          for (let j = 0; j < 2; ++j, idx += dims[0] - 2) {
            for (let i = 0; i < 2; ++i, ++g, ++idx) {
              const p = data[idx];
              grid[g] = p;
              mask |= p < 0 ? (1 << g) : 0;
            }
          }
        }
        if (mask === 0 || mask === 0xff) continue;

        const edgeMask = edgeTable[mask];
        const v = [0, 0, 0];
        let eCount = 0;
        for (let i = 0; i < 12; ++i) {
          if (!(edgeMask & (1 << i))) continue;
          ++eCount;
          const e0 = cubeEdges[i << 1];
          const e1 = cubeEdges[(i << 1) + 1];
          const g0 = grid[e0], g1 = grid[e1];
          let t = g0 - g1;
          if (Math.abs(t) > 1e-8) t = g0 / t; else continue;
          for (let j = 0, k = 1; j < 3; ++j, k <<= 1) {
            const a = e0 & k, b = e1 & k;
            if (a !== b) v[j] += a ? 1.0 - t : t;
            else v[j] += a ? 1.0 : 0;
          }
        }
        if (eCount === 0) continue;
        const s = 1.0 / eCount;
        for (let i = 0; i < 3; ++i) v[i] = x[i] + s * v[i];

        buffer[m] = verts.length / 3;
        verts.push(v[0], v[1], v[2]);

        for (let i = 0; i < 3; ++i) {
          if (!(edgeMask & (1 << i))) continue;
          const iu = (i + 1) % 3, iv = (i + 2) % 3;
          if (x[iu] === 0 || x[iv] === 0) continue;
          const du = R[iu], dv = R[iv];
          const a = buffer[m], b = buffer[m - du], c = buffer[m - du - dv], d = buffer[m - dv];
          if (mask & 1) faces.push(a, b, c, a, c, d);
          else faces.push(a, d, c, a, c, b);
        }
      }
    }
  }
  return { positions: new Float32Array(verts), indices: new Uint32Array(faces) };
}
