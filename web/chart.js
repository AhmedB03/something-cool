/**
 * chart.js — the trajectory chart.
 *
 * One measure, one axis, one series -> no legend (the title names it), a 2px
 * line, recessive grid, selective direct labels, and a crosshair + tooltip on
 * hover/touch. When a virtual population is present it renders as a p10-p90
 * band behind the median line, which is the honest way to show that the model
 * predicts a distribution rather than a single number.
 */

const NS = 'http://www.w3.org/2000/svg';
const el = (n, attrs = {}) => {
  const e = document.createElementNS(NS, n);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};

export class TrajectoryChart {
  constructor(host, { onScrub } = {}) {
    this.host = host;
    this.onScrub = onScrub;
    this.svg = el('svg', { class: 'chart', preserveAspectRatio: 'none' });
    host.appendChild(this.svg);
    this.tooltip = document.createElement('div');
    this.tooltip.className = 'chart-tip';
    this.tooltip.hidden = true;
    host.appendChild(this.tooltip);
    this._bind();
  }

  _bind() {
    const move = (ev) => {
      if (!this.data) return;
      const r = this.svg.getBoundingClientRect();
      const cx = (ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left;
      const frac = Math.max(0, Math.min(1, (cx - this.pad.l) / this.plotW));
      const i = Math.round(frac * (this.data.length - 1));
      this.highlight(i);
      this.onScrub?.(i);
      if (ev.touches) ev.preventDefault();
    };
    this.svg.addEventListener('pointermove', move);
    this.svg.addEventListener('pointerdown', move);
    this.svg.addEventListener('touchmove', move, { passive: false });
    this.svg.addEventListener('pointerleave', () => { this.tooltip.hidden = true; });
  }

  /**
   * @param {Array<{day:number,value:number}>} series
   * @param {{label:string, unit:string, band?:Array<{day:number,lo:number,hi:number}>}} opts
   */
  render(series, { label, unit, band = null, markers = [] } = {}) {
    this.data = series;
    this.unit = unit;
    this.label = label;
    const w = this.host.clientWidth || 520;
    const h = this.host.clientHeight || 150;
    this.pad = { l: 42, r: 12, t: 14, b: 22 };
    this.plotW = w - this.pad.l - this.pad.r;
    this.plotH = h - this.pad.t - this.pad.b;
    this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    this.svg.setAttribute('width', w);
    this.svg.setAttribute('height', h);
    while (this.svg.firstChild) this.svg.removeChild(this.svg.firstChild);

    const vals = series.map((d) => d.value);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (band) { lo = Math.min(lo, ...band.map((b) => b.lo)); hi = Math.max(hi, ...band.map((b) => b.hi)); }
    const span = Math.max(1e-6, hi - lo);
    lo -= span * 0.12; hi += span * 0.12;
    const maxDay = series[series.length - 1].day || 1;

    this.X = (d) => this.pad.l + (d / maxDay) * this.plotW;
    this.Y = (v) => this.pad.t + (1 - (v - lo) / (hi - lo)) * this.plotH;

    // --- recessive grid + y ticks ---
    const ticks = niceTicks(lo, hi, 4);
    for (const t of ticks) {
      const y = this.Y(t);
      this.svg.appendChild(el('line', {
        x1: this.pad.l, x2: w - this.pad.r, y1: y, y2: y, class: 'grid',
      }));
      const lab = el('text', { x: this.pad.l - 8, y: y + 3.5, class: 'tick', 'text-anchor': 'end' });
      lab.textContent = fmt(t);
      this.svg.appendChild(lab);
    }

    // --- population band ---
    if (band) {
      const up = band.map((b) => `${this.X(b.day)},${this.Y(b.hi)}`).join(' ');
      const dn = band.slice().reverse().map((b) => `${this.X(b.day)},${this.Y(b.lo)}`).join(' ');
      this.svg.appendChild(el('polygon', { points: `${up} ${dn}`, class: 'band' }));
    }

    // --- phase markers (e.g. drug stopped) ---
    for (const m of markers) {
      const x = this.X(m.day);
      this.svg.appendChild(el('line', { x1: x, x2: x, y1: this.pad.t, y2: h - this.pad.b, class: 'marker-line' }));
      const t = el('text', { x: x + 4, y: this.pad.t + 10, class: 'marker-label' });
      t.textContent = m.label;
      this.svg.appendChild(t);
    }

    // --- the series (area fill under the line, then the line) ---
    const d = series.map((p, i) => `${i ? 'L' : 'M'}${this.X(p.day)},${this.Y(p.value)}`).join('');
    const baseY = h - this.pad.b;
    this.svg.appendChild(el('path', {
      d: `${d}L${this.X(last0(series).day)},${baseY}L${this.X(series[0].day)},${baseY}Z`,
      class: 'series-fill',
    }));
    this.svg.appendChild(el('path', { d, class: 'series' }));

    // --- direct labels at start and end only, never on every point ---
    const first = series[0], last = series[series.length - 1];
    const endLab = el('text', {
      x: Math.min(w - this.pad.r, this.X(last.day)) - 2,
      y: this.Y(last.value) - 9, class: 'end-label', 'text-anchor': 'end',
    });
    endLab.textContent = `${fmt(last.value)} ${unit}`;
    this.svg.appendChild(endLab);

    const xlab = el('text', { x: this.pad.l, y: h - 6, class: 'tick' });
    xlab.textContent = 'day 0';
    this.svg.appendChild(xlab);
    const xlab2 = el('text', { x: w - this.pad.r, y: h - 6, class: 'tick', 'text-anchor': 'end' });
    xlab2.textContent = humanDuration(maxDay);
    this.svg.appendChild(xlab2);

    this.cursor = el('line', { class: 'cursor', y1: this.pad.t, y2: h - this.pad.b });
    this.cursor.setAttribute('opacity', 0);
    this.svg.appendChild(this.cursor);
    this.dot = el('circle', { r: 4.5, class: 'cursor-dot', opacity: 0 });
    this.svg.appendChild(this.dot);

    this._first = first;
  }

  highlight(i) {
    if (!this.data) return;
    const p = this.data[Math.max(0, Math.min(this.data.length - 1, i))];
    if (!p) return;
    const x = this.X(p.day), y = this.Y(p.value);
    this.cursor.setAttribute('x1', x); this.cursor.setAttribute('x2', x);
    this.cursor.setAttribute('opacity', 1);
    this.dot.setAttribute('cx', x); this.dot.setAttribute('cy', y);
    this.dot.setAttribute('opacity', 1);
    const delta = p.value - this._first.value;
    this.tooltip.hidden = false;
    this.tooltip.innerHTML =
      `<b>${fmt(p.value)} ${this.unit}</b><span>${humanDuration(p.day)}</span>` +
      `<span class="${delta >= 0 ? 'up' : 'down'}">${delta >= 0 ? '+' : ''}${fmt(delta)} ${this.unit}</span>`;
    const hostW = this.host.clientWidth;
    this.tooltip.style.left = `${Math.min(hostW - 110, Math.max(4, x - 55))}px`;
    this.tooltip.style.top = `${Math.max(2, y - 54)}px`;
  }
}

const last0 = (a) => a[a.length - 1];

function niceTicks(lo, hi, count) {
  const raw = (hi - lo) / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? mag * 10;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(v);
  return out;
}

const fmt = (v) => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2));

export function humanDuration(days) {
  if (days < 14) return `${Math.round(days)} d`;
  if (days < 70) return `${(days / 7).toFixed(0)} wk`;
  if (days < 730) return `${(days / 30.44).toFixed(days < 120 ? 1 : 0)} mo`;
  return `${(days / 365.25).toFixed(1)} yr`;
}
