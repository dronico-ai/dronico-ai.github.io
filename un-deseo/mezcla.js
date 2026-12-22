/* Required Notice: Copyright (c) 2026 Alejandro (dronico-ai, https://github.com/dronico-ai)
   Licencia PolyForm Noncommercial 1.0.0: https://polyformproject.org/licenses/noncommercial/1.0.0

   Mezcla la caja de música de antemano, para los móviles que no pueden calcularla en directo. Recibe una pieza recién
   compuesta y devuelve el sonido ya hecho; corre en un hilo aparte (Worker) mientras se ve la portada. La melodía sigue
   siendo nueva cada vez: lo único que cambia es que se fabrica unos segundos antes de sonar. */
'use strict';
const SR = 24000, TUNING = [36, 43, 50, 55, 55, 62], PAN = [.1, -.12, .2, .45, -.45, -.08];
const hz = m => 440 * 2 ** ((m - 69) / 12), side = PAN.map(p => { const x = (p + 1) * Math.PI / 4; return [Math.cos(x), Math.sin(x)]; });

/* Una campanita: los mismos parciales que en directo. Se guarda en unas pocas fuerzas, de más suave a más brillante */
const bells = new Map();
function bell(midi, v) {
  const b = Math.max(1, Math.min(5, Math.round(v * 3))), key = midi * 8 + b; if (bells.has(key)) return bells.get(key);
  const f = hz(midi), len = Math.floor(SR * 2.9), d = new Float32Array(len), life = 80 / midi, top = 2200 + 5000 * b / 3;
  for (const [r, a, tau] of [[1, .15, .95], [1.0013, .06, .8], [2, .02, .4], [3.01, .008, .2], [6.27, .012, .045]]) if (f * r < 11000) {
    const w = 2 * Math.PI * f * r / SR, q = tau * SR * life, dc = Math.exp(-1 / q), cr = Math.cos(w) * dc, ci = Math.sin(w) * dc, n = Math.min(len, q * 9); let re = a / (1 + .45 * (f * r / top) ** 2), im = 0;
    for (let i = 0; i < n; i++) { d[i] += im; const t = re * cr - im * ci; im = re * ci + im * cr; re = t; }
  }
  const at = SR * .0025; for (let i = 0; i < at; i++) d[i] *= i / at; for (let i = 0, n = SR * .5; i < n; i++) d[len - 1 - i] *= i / n;
  bells.set(key, d); return d;
}
/* Una nota del colchón: un bucle de cuatro segundos con dos voces casi iguales */
const loops = new Map();
function loop(midi) {
  if (loops.has(midi)) return loops.get(midi); const len = SR * 4, d = new Float32Array(len);
  for (const [r, a] of [[1, .46], [1.003, .46], [2, .05], [3, -.05], [3.01, .03]]) { const w = 2 * Math.PI * Math.round(hz(midi) * r * 4) / 4 / SR, c = 2 * Math.cos(w); let y1 = 0, y2 = -Math.sin(w) * a; for (let i = 0; i < len; i++) { const y = c * y1 - y2; d[i] += y1; y2 = y1; y1 = y; } }
  loops.set(midi, d); return d;
}
/* La sala: ocho retardos que se realimentan entre sí, con tiempos que no encajan. Es la receta de Schroeder y sus herederos, y cuesta
   muchísimo menos que combinar cada nota con tres segundos de sala */
function room(L, R, P, wet) {                         // L, R: campanitas · P: colchón, en el centro. Deja la mezcla final en L y R
  const N = [709, 827, 967, 1087, 1201, 1343, 1493, 1667], size = 2048, mask = 2047, g = N.map(n => 10 ** (-3 * n / (SR * 3))), len = L.length;
  const b0 = new Float32Array(size), b1 = new Float32Array(size), b2 = new Float32Array(size), b3 = new Float32Array(size), b4 = new Float32Array(size), b5 = new Float32Array(size), b6 = new Float32Array(size), b7 = new Float32Array(size);
  const [g0, g1, g2, g3, g4, g5, g6, g7] = g, [n0, n1, n2, n3, n4, n5, n6, n7] = N, D = .72; let a0 = 0, a1 = 0, a2 = 0, a3 = 0, a4 = 0, a5 = 0, a6 = 0, a7 = 0;
  for (let i = 0; i < len; i++) {
    a0 += (b0[(i - n0) & mask] - a0) * D; a1 += (b1[(i - n1) & mask] - a1) * D; a2 += (b2[(i - n2) & mask] - a2) * D; a3 += (b3[(i - n3) & mask] - a3) * D; a4 += (b4[(i - n4) & mask] - a4) * D; a5 += (b5[(i - n5) & mask] - a5) * D; a6 += (b6[(i - n6) & mask] - a6) * D; a7 += (b7[(i - n7) & mask] - a7) * D;
    const v0 = a0 * g0, v1 = a1 * g1, v2 = a2 * g2, v3 = a3 * g3, v4 = a4 * g4, v5 = a5 * g5, v6 = a6 * g6, v7 = a7 * g7, s = .25 * (v0 + v1 + v2 + v3 + v4 + v5 + v6 + v7), pad = P ? P[i] : 0, l = L[i], r = R[i], sl = l * .8 + pad * .6 - s, sr = r * .8 + pad * .6 - s, k = i & mask;
    b0[k] = v0 + sl; b1[k] = v1 + sr; b2[k] = v2 + sl; b3[k] = v3 + sr; b4[k] = v4 + sl; b5[k] = v5 + sr; b6[k] = v6 + sl; b7[k] = v7 + sr;
    L[i] = l + pad + wet * (v0 - v2 + v4 - v6 + .7 * (v1 - v5)); R[i] = r + pad + wet * (v1 - v3 + v5 - v7 + .7 * (v0 - v4));
  }
}
function hit(o, t, midi, v, s) {
  const d = bell(midi, v), at = Math.round(t * SR), l = v * .7 * side[s][0], r = v * .7 * side[s][1], n = Math.min(d.length, o.L.length - at), L = o.L, R = o.R;
  for (let i = 0; i < n; i++) { const x = d[i]; L[at + i] += x * l; R[at + i] += x * r; }
}
const desk = (sec, pad) => { const n = Math.ceil(sec * SR); return { L: new Float32Array(n), R: new Float32Array(n), P: pad ? new Float32Array(n) : null }; };
const WET = .5;
function mix(p, chords) {
  const o = desk(p.end + 1, true);
  for (const e of p.ev) {
    if (e.k === 'tine') hit(o, e.t, e.n, e.v, e.n % 6);
    else if (e.k === 'str') [[0, e.f], ...(e.leg || [])].forEach(([d, f], i) => { let m = TUNING[e.s] + f + 12; while (m < 60) m += 12; hit(o, e.t + d, m, (e.r === 'mel' ? 1.7 : .95) * e.v * (i ? .85 : 1), e.s); });
    else if (e.k === 'pad') {
      const set = new Set(chords[e.id].map((f, s) => f === null ? null : TUNING[s] + f).filter(n => n !== null).map(n => { while (n < 50) n += 12; while (n > 69) n -= 12; return n; }));
      const at = Math.round(e.t * SR), up = SR * 1.5, hold = Math.round((e.d - .1) * SR), out = SR * 2.1, amp = .036 * e.v * .6 * 1.45, P = o.P, n = Math.min(hold + out, o.L.length - at);
      for (const m of set) { const d = loop(m); for (let i = 0, k = at % d.length; i < n; i++) { P[at + i] += d[k] * amp * (i < up ? i / up : i < hold ? 1 : 1 - (i - hold) / out); if (++k === d.length) k = 0; } }
    }
  }
  room(o.L, o.R, o.P, WET);
  // El mismo papel que el compresor en directo: sujeta los momentos llenos y acerca los suaves
  const L = o.L, R = o.R, up = 1 - Math.exp(-1 / (SR * .004)), down = 1 - Math.exp(-1 / (SR * .22)); let env = 0, pk = 0;
  for (let i = 0; i < L.length; i++) { const a = Math.max(Math.abs(L[i]), Math.abs(R[i])); env += (a - env) * (a > env ? up : down); const k = env > .16 ? Math.pow(.16 / env, .42) : 1; L[i] *= k; R[i] *= k; if (a * k > pk) pk = a * k; }
  const k = .8 / pk; for (let i = 0; i < L.length; i++) { L[i] *= k; R[i] *= k; } return [L, R];
}
/* Notas sueltas, ya con su sala, para tocar el árbol */
function single(midi) { const o = desk(3.6), l = side[0][0], r = side[0][1]; hit(o, 0, midi, 1, 0); for (let i = 0; i < o.L.length; i++) { o.L[i] *= .75 / l; o.R[i] *= .75 / r; } room(o.L, o.R, null, WET); const n = SR * .8; for (let i = 0; i < n; i++) { const j = o.L.length - 1 - i; o.L[j] *= i / n; o.R[j] *= i / n; } return [o.L, o.R]; }

self.onmessage = e => {
  const m = e.data, t = performance.now();
  if (m.piece) { const [L, R] = mix(m.piece, m.chords); self.postMessage({ what: 'piece', sr: SR, L, R, ms: performance.now() - t }, [L.buffer, R.buffer]); }
  if (m.notes) for (const n of m.notes) { const [L, R] = single(n); self.postMessage({ what: 'note', n, sr: SR, L, R }, [L.buffer, R.buffer]); }
  if (m.pads) for (const n of m.pads) { const d = loop(n).slice(); self.postMessage({ what: 'pad', n, sr: SR, L: d }, [d.buffer]); }
};
