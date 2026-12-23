/* Required Notice: Copyright (c) 2026 Alejandro (dronico-ai, https://github.com/dronico-ai)
   Licencia PolyForm Noncommercial 1.0.0: https://polyformproject.org/licenses/noncommercial/1.0.0
   Idea y diseño: Alejandro (dronico-ai). Código: Claude, de Anthropic.

   Shimmer: la cola de la reverb, una octava arriba, dando vueltas entre dos delays cruzados. Cada vuelta sube otra octava
   y pierde un poco de fuerza y de agudos, así que florece sin chillar. Come de la cola, nunca del ataque de la cuerda.

   Octavas apiladas y quietas son un órgano: así funcionan sus registros. Para que sea aire y no tubo, las vueltas pesan poco,
   la salida pasa por un filtro grave y entra entera en una sala propia (ocho delays que se mezclan entre sí, con un vaivén
   lento y distinto en cada uno). Es un inserto: no vuelve a la reverb de la que bebe, porque se realimentaría.

   El pitch shifter es el clásico de dos cabezales: dos lecturas del mismo delay que avanzan al doble de velocidad y se
   turnan con un fundido. Como el doble es exacto, cada paso cae en una muestra entera y no hay que interpolar.
   Antes de entrar, cada cabezal busca dónde la onda se parece más a lo que está sonando: así empalma en fase y la octava
   sale afinada y sin temblor, en vez de repartida alrededor de la nota. */
class Shimmer extends AudioWorkletProcessor {
  constructor() {
    super();
    const sr = sampleRate, line = s => ({ d: new Float32Array(Math.round(s * sr)), i: 0 });
    this.on = false; this.idle = 1e9; this.gain = 0;
    this.ch = [[.128, .149, [.0113, .0197, .0311, .0437]], [.106, .211, [.0127, .0179, .0337, .0409]]].map(([grain, delay, ap]) => {
      const W = Math.round(grain * sr / 2) * 2, win = new Float32Array(W); for (let n = 0; n < W; n++) win[n] = Math.sin(Math.PI * n / W) ** 2;
      return { W, win, n: 0, S: Math.round(.022 * sr), buf: new Float32Array(W + Math.round(.022 * sr) + 8), at: 0, sa: 0, sb: 0, back: line(delay), ap: ap.map(line), hp: 0, l1: 0, l2: 0, last: 0 };
    });
    this.hk = 1 - Math.exp(-2 * Math.PI * 230 / sr); this.lk = 1 - Math.exp(-2 * Math.PI * 3000 / sr); this.gk = 1 - Math.exp(-1 / (.12 * sr));
    // La sala: largos sin divisores comunes, 4 s de cola en graves y bastante menos en agudos
    this.ok = 1 - Math.exp(-2 * Math.PI * 1900 / sr); this.o1 = [0, 0]; this.o2 = [0, 0];
    this.room = [.0431, .0533, .0617, .0709, .0797, .0887, .0971, .1093].map((s, i) => { const N = Math.round(s * sr); return { N, d: new Float32Array(N + 64), i: 0, g: 10 ** (-3 * s / 4.2), lp: 0, ph: i / 8, inc: (.11 + .067 * i) / sr, y: 0 }; });
    this.dk = 1 - Math.exp(-2 * Math.PI * 2600 / sr);
    this.port.onmessage = e => { this.on = e.data; this.idle = 0; };
  }
  splice(c, old) {                                     // old: a qué distancia va el cabezal que está sonando. Devuelve cuánto atrasar el nuevo
    const d = c.buf, L = d.length, K = Math.min(1500, old & ~1), score = s => { let p = c.at - old, q = c.at - c.W - s, x = 0, e = 1e-12; if (p < 0) p += L; if (q < 0) q += L; for (let k = 0; k < K; k += 6) { const u = d[p], v = d[q]; x += u * v; e += v * v; if ((p += 6) >= L) p -= L; if ((q += 6) >= L) q -= L; } return x > 0 ? x * x / e : 0; };
    let best = 0, top = -1; for (let s = 0; s < c.S; s += 4) { const v = score(s); if (v > top) { top = v; best = s; } }
    const b0 = best; for (let s = Math.max(0, b0 - 3); s <= Math.min(c.S - 1, b0 + 3); s++) { const v = score(s); if (v > top) { top = v; best = s; } } return best;
  }
  process(inputs, outputs) {
    const src = inputs[0], out = outputs[0], n = out[0].length, [A, B] = this.ch, FB = .4, room = this.room;
    if (!this.on && (this.idle += n) > sampleRate) return true;   // apagado: no gasta
    for (let i = 0; i < n; i++) {
      this.gain += ((this.on ? 1 : 0) - this.gain) * this.gk;
      const fa = A.last, fb = B.last;
      for (let s = 0; s < 2; s++) {
        const c = s ? B : A; let x = (src.length ? (src[s] || src[0])[i] : 0) + (s ? fa : fb) * FB + (Math.random() - .5) * 1e-9;   // cada lado recibe la vuelta del otro
        c.hp += (x - c.hp) * this.hk; x -= c.hp; c.l1 += (x - c.l1) * this.lk; c.l2 += (c.l1 - c.l2) * this.lk;
        const L = c.buf.length, W = c.W, half = W / 2, a = c.n, b = a < half ? a + half : a - half; c.buf[c.at] = c.l2;
        if (a === 0) c.sa = this.splice(c, W - half + c.sb); else if (b === 0) c.sb = this.splice(c, W - half + c.sa);
        let p = c.at - (W - a) - c.sa, q = c.at - (W - b) - c.sb; if (p < 0) p += L; if (q < 0) q += L;
        let y = c.buf[p] * c.win[a] + c.buf[q] * c.win[b]; if (++c.n === W) c.n = 0; if (++c.at === L) c.at = 0;
        for (const k of c.ap) { const z = k.d[k.i], v = y - .58 * z; k.d[k.i] = v; y = z + .58 * v; if (++k.i === k.d.length) k.i = 0; }   // difusores: borran el temblor de los cabezales
        const k = c.back; c.last = k.d[k.i]; k.d[k.i] = y; if (++k.i === k.d.length) k.i = 0;
        const o = y * .75 + c.last * .5; this.o1[s] += (o - this.o1[s]) * this.ok; this.o2[s] += (this.o1[s] - this.o2[s]) * this.ok;
      }
      let sum = 0; for (const k of room) {             // leer cada línea, con su vaivén
        k.ph += k.inc; if (k.ph >= 1) k.ph -= 1; const t = k.ph < .5 ? 4 * k.ph - 1 : 3 - 4 * k.ph, m = 14 + 12 * t * (1.5 - .5 * t * t), w = m | 0, u = m - w, L = k.d.length;
        let p = k.i - k.N + w; if (p < 0) p += L; const q = p + 1 === L ? 0 : p + 1, v = k.d[p] + (k.d[q] - k.d[p]) * u; k.lp += (v - k.lp) * this.dk; k.y = k.lp * k.g; sum += k.y;
      }
      sum *= .25; for (let j = 0; j < 8; j++) { const k = room[j]; k.d[k.i] = k.y - sum + this.o2[j & 1] * (j & 2 ? -.5 : .5); if (++k.i === k.d.length) k.i = 0; }
      out[0][i] = (room[0].y + room[2].y - room[4].y + room[7].y) * this.gain; out[1][i] = (room[1].y + room[3].y - room[5].y + room[6].y) * this.gain;
    }
    return true;
  }
}
registerProcessor('shimmer', Shimmer);
