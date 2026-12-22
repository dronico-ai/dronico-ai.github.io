/* Required Notice: Copyright (c) 2026 Alejandro (dronico-ai, https://github.com/dronico-ai)
   Licencia PolyForm Noncommercial 1.0.0: https://polyformproject.org/licenses/noncommercial/1.0.0
   Libre para usos no comerciales, conservando este aviso. Código escrito con Claude, de Anthropic. */
'use strict';
/* Guitarra y campanitas sintetizadas para la afinación angel (C G D G G D).
   Todo es cálculo: no hay grabaciones. La cuerda es un modelo físico (Karplus-Strong). */
window.Cuerda = (() => {
  const TUNING = [36, 43, 50, 55, 55, 62];            // 6ª a 1ª: C2 G2 D3 G3 G3 D4
  const X = null;                                      // cuerda que no suena
  const CH = {
    open: { name: 'Csus2', f: [0, 0, 0, 0, 0, 0] },
    cadd9: { name: 'Cadd9', f: [0, 0, 2, 0, 0, 0] },
    c: { name: 'C', f: [0, 0, 2, 0, 0, 2] },
    em: { name: 'Em7', f: [4, 0, 2, 0, 0, 0] },
    g: { name: 'G', f: [X, 0, 0, 4, 0, 0] },
    d: { name: 'Dsus4', f: [2, 2, 0, 0, 0, 0] },
    am: { name: 'Am7(11)', f: [X, 2, 2, 5, 0, 0] },
    f: { name: 'F6sus2', f: [5, 5, 3, 0, 0, 0] },
  };
  const MEL = [0, 2, 5, 7, 9, 10, 12, 14];            // trastes de la melodía en la 1ª: D E G A B C D E
  const notesOf = c => c.f.map((f, s) => f === X ? X : TUNING[s] + f);
  const hz = m => 440 * 2 ** ((m - 69) / 12);
  const rng = seed => () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const gauss = R => (R() + R() + R() + R() - 2) * 1.73;

  /* Pulso humano. Recibe la pieza escrita en la rejilla y la devuelve como la tocaría una persona:
     el tempo respira, los finales de frase se retrasan, la mano se adelanta o se atrasa poco a poco
     (no al azar nota a nota) y la melodía va un pelo por detrás del bajo. */
  function humanize(p, R, bar, amount = 1) {
    const n = Math.ceil(p.music / bar) + 4, T = [0], dur = [], rit = []; let d = 0;
    for (let b = 0; b < n; b++) {
      d = Math.max(-.035, Math.min(.035, d * .85 + (R() - .5) * .03));
      const left = p.music / bar - b;
      dur[b] = bar * (1 + d * amount); rit[b] = (left <= 1 ? .2 : left <= 2 ? .1 : b % 4 === 3 ? .035 + R() * .03 : 0) * amount;
      T[b + 1] = T[b] + dur[b] * (1 + rit[b]);
    }
    const warp = t => { const b = Math.min(n - 1, Math.floor(t / bar + 1e-6)), u = t / bar - b; return T[b] + dur[b] * (u + rit[b] * u * u); };
    const lag = { bass: -.007, arp: 0, mel: .015, roll: 0 }, err = {};
    p.ev.sort((a, b) => a.t - b.t);
    for (const e of p.ev) {
      const r = e.r || e.k, g = e.t; e.t = warp(g);
      if (e.k === 'pad') continue;
      err[r] = (err[r] || 0) * .72 + gauss(R) * (r === 'roll' ? .003 : .0085);
      const half = (g / bar * 1000 | 0) % 250 > 60 && r === 'arp' ? .006 : 0;
      e.t = Math.max(0, e.t + ((lag[r] || 0) + err[r] + gauss(R) * .004 + half) * amount);
      e.v = Math.max(.08, Math.min(1, e.v * (.95 + .1 * Math.sin(Math.PI * (g / bar % 4) / 4) + gauss(R) * .07 * amount)));
    }
    for (const m of p.marks) m.t = warp(m.t);
    for (const s of p.sections) s.t = warp(s.t);
    p.ev.sort((a, b) => a.t - b.t);
    p.end = warp(p.music) + (p.end - p.music); p.music = warp(p.music);
    return p;
  }

  /* Ligados: notas seguidas de la melodía que se tocan con un solo ataque de la mano derecha.
     hacia arriba, hammer-on; hacia abajo, pull-off; y si el salto es de tres trastes, a veces glissando. */
  function slur(p, R, prob) {
    const mel = p.ev.filter(e => e.k === 'str' && e.s === 5 && !e.h), gone = new Set(); let head = null;
    mel.forEach((e, i) => {
      const prev = mel[i - 1];
      if (head && prev && e.r === 'mel' && prev.r === 'mel') {
        const jump = e.f - prev.f, gap = e.t - prev.t;
        if (jump && Math.abs(jump) <= 3 && gap < .55 && (head.leg || []).length < 3 && R() < prob) {
          (head.leg = head.leg || []).push([e.t - head.t, e.f, Math.abs(jump) === 3 && R() < .8 ? 'slide' : jump > 0 ? 'hammer' : 'pull']);
          if (e.vib) head.vib = true; gone.add(e); return;
        }
      }
      head = e;
    });
    p.ev = p.ev.filter(e => !gone.has(e));
    return p;
  }

  /* Con qué se pulsa: cuánto brillo tiene el golpe, en qué punto de la cuerda cae y cuánto tarda en soltarla */
  const PICKS = {
    dedo: { bright: .13, pos: .27, soft: .0045, top: 2300 },
    blanda: { bright: .24, pos: .21, soft: .0025, top: 3300 },
    dura: { bright: .5, pos: .15, soft: .0008, top: 5200 },
  };

  function makeSynth(ctx, beat, pick0 = 'blanda') {
    let pick = PICKS[pick0];
    const G = v => { const g = ctx.createGain(); g.gain.value = v; return g; };
    const sr = ctx.sampleRate, last = [], cache = new Map(), boxes = new Map();
    const lim = ctx.createDynamicsCompressor(); lim.threshold.value = -9; lim.knee.value = 4; lim.ratio.value = 14; lim.attack.value = .003; lim.release.value = .2;
    const master = G(1.15); master.connect(lim); lim.connect(ctx.destination);
    const ir = ctx.createBuffer(2, Math.floor(3.4 * sr), sr);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); let lp = 0; for (let i = 0; i < d.length; i++) { const u = i / d.length; lp += (Math.random() * 2 - 1 - lp) * (.4 - .3 * u); d[i] = lp * (1 - u) ** 2.4 * Math.min(1, i / (sr * .012)); } }
    const verb = ctx.createConvolver(); verb.buffer = ir; const wet = G(.5); verb.connect(wet); wet.connect(master);
    const dly = ctx.createDelay(2); dly.delayTime.value = beat * .75; const fb = G(.28), dlp = ctx.createBiquadFilter(); dlp.type = 'lowpass'; dlp.frequency.value = 2400;
    dly.connect(dlp); dlp.connect(fb); fb.connect(dly); const dOut = G(.22); dlp.connect(dOut); dOut.connect(master); dOut.connect(verb);
    // Caja de la guitarra: tres resonancias suaves
    const gtr = G(1); let node = gtr;
    for (const [f, q, g] of [[105, 1.4, 3], [215, 1.6, 2.5], [2700, .9, -2.5]]) { const b = ctx.createBiquadFilter(); b.type = 'peaking'; b.frequency.value = f; b.Q.value = q; b.gain.value = g; node.connect(b); node = b; }
    node.connect(master); const gs = G(.42); node.connect(gs); gs.connect(verb); const gd = G(.5); node.connect(gd); gd.connect(dly);
    const pads = G(.6); pads.connect(master); const ps = G(.6); pads.connect(ps); ps.connect(verb);
    const bells = G(.7); bells.connect(master); const bs = G(.8); bells.connect(bs); bs.connect(verb);

    /* La cuerda. Un golpe de ruido da vueltas en una línea de retardo tan larga como un periodo de la nota
       y pierde brillo en cada vuelta. En un ligado no hay púa nueva: cambia el largo de la cuerda mientras
       sigue vibrando, con un golpecito sordo (hammer-on) o un tironcito más brillante (pull-off). */
    function render(seq) {
      const per = m => sr / hz(m), dec = m => { const t60 = 9 - (m - 36) * .11; return [10 ** (-3 / (hz(m) * t60)), t60]; };
      const m0 = seq[0][1], sm = m0 < 48 ? .42 : m0 < 60 ? .32 : .22, end = seq[seq.length - 1];
      const len = Math.floor(sr * Math.min(5.2 + end[0], end[0] + dec(end[1])[1])), O = Math.ceil(per(36)) + 8, y = new Float32Array(O + len);
      const pos = pick.pos + (Math.random() - .5) * .09, tone = pick.bright * (.8 + Math.random() * .4); // ninguna pulsación es igual a otra
      const kick = (from, m, amp, bright, soft) => {   // la excitación: ruido suavizado dos veces, con volumen fijo
        const L = Math.round(per(m)), pp = Math.max(1, Math.round(L * pos)), ex = new Float32Array(L), o = new Float32Array(L); let l1 = 0, l2 = 0, mean = 0, e = 0;
        for (let i = -60; i < L; i++) { l1 += (Math.random() * 2 - 1 - l1) * bright; l2 += (l1 - l2) * Math.min(1, bright * 1.6); if (i >= 0) ex[i] = l2; }
        for (let i = 0; i < L; i++) { o[i] = ex[i] - .9 * ex[(i - pp + L) % L]; mean += o[i]; }
        for (let i = 0; i < L; i++) { o[i] -= mean / L; e += o[i] * o[i]; } const k = amp * .3 / Math.sqrt(e / L), n = Math.min(L, soft * sr);
        for (let i = 0; i < L && from + i < y.length; i++) y[from + i] += o[i] * k * Math.min(1, i / n, (L - i) / n);
      };
      // Un glissando recorre los trastes de verdad: el dedo pasa uno a uno, cada vez a otro ritmo, y a veces remata con un tironcito
      const steps = [];
      seq.slice(1).forEach(([d, m, how], i) => {
        const a = seq[i][1], n = Math.abs(m - a);
        if (how !== 'slide' || n < 2) { steps.push([d, m, how]); return; }
        const room = d - seq[i][0], total = Math.min(room * .6, n * (.03 + Math.random() * .025)), bend = .7 + Math.random() * .8;
        for (let j = 1; j <= n; j++) steps.push([d - total * (1 - (j / n) ** bend), a + Math.sign(m - a) * j, j < n ? 'fret' : Math.random() < .45 ? 'land' : 'fret']);
      });
      const HOW = { hammer: [.055, .16, .0012], pull: [.15, .3, .0012], fret: [.03 + Math.random() * .03, .09, .005], land: [.1, .16, .004] };
      kick(O, m0, 1, tone, pick.soft);
      let D = per(m0), to = D, gl = 1, [g] = dec(m0), x1 = 0, k = 0, next = steps[0] ? O + Math.round(steps[0][0] * sr) : 1e12;
      for (let i = O; i < y.length; i++) {
        if (i === next) {
          const [, m, how] = steps[k], [amp, br, gt] = HOW[how]; to = per(m); [g] = dec(m); gl = 1 / (sr * gt);
          kick(i, m, amp, Math.min(br, tone * 1.6), .001);
          k++; next = steps[k] ? O + Math.round(steps[k][0] * sr) : 1e12;
        }
        D += (to - D) * gl;
        const pos = i - D + sm, ip = Math.floor(pos), u = pos - ip, a = y[ip - 1] || 0, b = y[ip] || 0, c = y[ip + 1], d = y[ip + 2];
        const x = b + u * (c - a / 3 - b / 2 - d / 6 + u * ((a + c) / 2 - b + u * ((d - a) / 6 + (b - c) / 2)));
        y[i] += g * ((1 - sm) * x + sm * x1); x1 = x;
      }
      let e = 0; const m = Math.floor(sr * Math.min(.35, seq[1] ? Math.max(.05, seq[1][0]) : .35)); for (let i = 0; i < m; i++) e += y[O + i] ** 2;
      const amp = .17 / Math.sqrt(e / m), buf = ctx.createBuffer(1, len, sr), out = buf.getChannelData(0);
      for (let i = 0; i < len; i++) out[i] = y[O + i] * amp * Math.min(1, i / 40, (len - i) / (sr * .4));
      return buf;
    }
    // Dos tomas de cada nota, alternadas, para que una nota repetida no suene calcada
    let turn = 0;
    function string(midi) { const k = midi + (turn++ % 2 ? 'a' : 'b'); if (!cache.has(k)) cache.set(k, render([[0, midi]])); return cache.get(k); }
    function setPick(name) { pick = PICKS[name]; cache.clear(); }

    const pan = v => { if (!ctx.createStereoPanner) return G(1); const p = ctx.createStereoPanner(); p.pan.value = v; return p; };
    const PAN = [-.1, .12, -.2, -.45, .45, .08], CENTS = [0, 0, 0, -4, 4, 0]; // las dos G al unísono, casi iguales: ahí nace el coro
    const buses = PAN.map(v => { const p = pan(v); p.connect(gtr); return p; }), bbus = PAN.map(v => { const p = pan(-v); p.connect(bells); return p; });
    function pluck(t, s, f, v, o = {}) {
      // Una cuerda da una sola nota: la nueva apaga la anterior (o se apaga ella si ya hay otra programada después)
      const env = G(1), me = { t, env, srcs: [] }, old = last[s];
      const hush = (n, at) => { n.env.gain.setTargetAtTime(0, at, .014); n.srcs.forEach(x => { try { x.stop(at + .12); } catch (e) { } }); };
      env.connect(buses[s]);
      if (old && old.t <= t) hush(old, t);
      if (!old || old.t <= t) last[s] = me;
      const run = (x, stop) => { x.start(t); if (stop) x.stop(stop); me.srcs.push(x); };
      const m = TUNING[s] + f;
      if (o.h) {                                       // armónico natural: casi una senoide
        [[1, .13], [2, .03], [3, .012]].forEach(([n, a]) => { const w = ctx.createOscillator(), g = G(0); w.frequency.value = hz(m) * n; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(a * v * 1.6, t + .006); g.gain.setTargetAtTime(0, t + .01, 1.1 / n); w.connect(g); g.connect(env); run(w, t + 6); });
      } else {
        const src = ctx.createBufferSource(), lp = ctx.createBiquadFilter(), g = G(v), leg = o.leg || [];
        src.buffer = leg.length ? render([[0, m], ...leg.map(([d, fr, how]) => [d, TUNING[s] + fr, how])]) : string(m);
        src.playbackRate.value = 2 ** (CENTS[s] / 1200); lp.type = 'lowpass'; lp.Q.value = .4; lp.frequency.value = (700 + pick.top * v * v) * (.85 + Math.random() * .3);
        if (o.vib) { const w = ctx.createOscillator(), d = G(0), a = t + (leg.length ? leg[leg.length - 1][0] : 0); w.frequency.value = 4.8; d.gain.setValueAtTime(0, a + .25); d.gain.linearRampToValueAtTime(.0045, a + .8); w.connect(d); d.connect(src.playbackRate); run(w, a + 5); }
        src.connect(lp); lp.connect(g); g.connect(env); run(src);
      }
      if (old && old.t > t) hush(me, old.t);
    }
    /* Campanita: la lámina de una caja de música. Casi todo es la nota pura; dos modos casi iguales le dan un temblor
       suave, y el parcial metálico de la lámina (6,27 veces la nota) solo asoma en el ataque. */
    function box(t, midi, v, s = 5) {
      if (!boxes.has(midi)) {
        const f = hz(midi), len = Math.floor(sr * 3.4), buf = ctx.createBuffer(1, len, sr), d = buf.getChannelData(0), life = 80 / midi;
        for (const [r, a, tau] of [[1, .15, .95], [1.0013, .06, .8], [2, .02, .4], [3.01, .008, .2], [6.27, .012, .045]]) if (f * r < 11000) { // girando un vector en vez de llamar a seno y exponencial en cada muestra: suena igual y cuesta mucho menos
          const w = 2 * Math.PI * f * r / sr, q = tau * sr * life, dc = Math.exp(-1 / q), cr = Math.cos(w) * dc, ci = Math.sin(w) * dc, n = Math.min(len, q * 11); let re = a, im = 0; for (let i = 0; i < n; i++) { d[i] += im; const t = re * cr - im * ci; im = re * ci + im * cr; re = t; } }
        const at = sr * .0025; for (let i = 0; i < len; i++) d[i] *= Math.min(1, i / at, (len - i) / 6000);
        boxes.set(midi, buf);
      }
      const src = ctx.createBufferSource(), lp = ctx.createBiquadFilter(), g = G(v); src.buffer = boxes.get(midi); src.playbackRate.value = 1 + (Math.random() - .5) * .0016;
      lp.type = 'lowpass'; lp.Q.value = .3; lp.frequency.value = 2200 + 5000 * v; src.connect(lp); lp.connect(g); g.connect(bbus[s]); src.start(t);
    }
    function pad(t, id, v, dur) {
      const end = t + dur, set = [...new Set(notesOf(CH[id]).filter(n => n !== X).map(n => { while (n < 50) n += 12; while (n > 69) n -= 12; return n; }))];
      for (const m of set) {
        const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), g2 = G(.18), lp = ctx.createBiquadFilter(), env = G(0);
        o1.type = 'triangle'; o2.type = 'sawtooth'; o1.frequency.value = o2.frequency.value = hz(m); o2.detune.value = (Math.random() * 2 - 1) * 8;
        lp.type = 'lowpass'; lp.frequency.setValueAtTime(500, t); lp.frequency.linearRampToValueAtTime(1300, t + dur * .55); lp.frequency.linearRampToValueAtTime(600, end + 2);
        env.gain.setValueAtTime(0, t); env.gain.linearRampToValueAtTime(.036 * v, t + 1.5); env.gain.setValueAtTime(.036 * v, end - .1); env.gain.linearRampToValueAtTime(0, end + 2);
        o1.connect(lp); o2.connect(g2); g2.connect(lp); lp.connect(env); env.connect(pads); o1.start(t); o2.start(t); o1.stop(end + 2.1); o2.stop(end + 2.1);
      }
    }
    /* mode: 'gtr' solo guitarra, 'mix' guitarra con campanitas en la melodía, 'box' caja de música */
    function play(e, t, mode = 'gtr') {
      if (e.k === 'pad') return pad(t, e.id, e.v, e.d);
      if (e.k === 'tine') return box(t, e.n, e.v, e.n % 6);
      const ring = (gain, up) => [[0, e.f], ...(e.leg || [])].forEach(([d, f], i) => { let m = TUNING[e.s] + f + up; while (m < 60) m += 12; box(t + d, m, gain * e.v * (i ? .85 : 1), e.s); });
      if (mode === 'box') return ring(e.r === 'mel' ? 1.7 : .95, 12);
      const top = e.r === 'mel' || e.h;
      pluck(t, e.s, e.f, e.v * (mode === 'mix' && top ? .8 : 1), e);
      if (mode === 'mix' && top) ring(e.h ? .5 : .62, e.h ? 0 : 12);
    }
    return { play, pluck, string, render, box, setPick, warm: ns => ns.forEach(n => box(ctx.currentTime, n, 0)) };
  }
  /* Para móviles justos: nada se calcula en directo, solo se reproducen sonidos que mezcla.js ya dejó hechos, con su sala incluida */
  function makeLite(ctx) {
    const out = ctx.createDynamicsCompressor(), notes = new Map(), pads = new Map(); out.threshold.value = -9; out.ratio.value = 12; out.connect(ctx.destination);
    const keep = m => { const b = ctx.createBuffer(m.R ? 2 : 1, m.L.length, m.sr); b.getChannelData(0).set(m.L); if (m.R) b.getChannelData(1).set(m.R); return b; };
    const sound = (b, t, v) => { const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = b; g.gain.value = v; s.connect(g); g.connect(out); s.start(t); return [s, g]; };
    function box(t, midi, v) { let n = midi, d = 0; while (!notes.has(n) && d < 13) { d = d > 0 ? -d : 1 - d; n = midi + d; } if (!notes.has(n)) return; sound(notes.get(n), t, v * 1.25)[0].playbackRate.value = 2 ** ((midi - n) / 12); }
    function play(e, t) {
      if (e.k === 'tine') return box(t, e.n, e.v); if (e.k !== 'pad') return; const end = t + e.d;
      for (let n of new Set(notesOf(CH[e.id]).filter(n => n !== X).map(n => { while (n < 50) n += 12; while (n > 69) n -= 12; return n; }))) if (pads.has(n)) { const [s, g] = sound(pads.get(n), t, 0); s.loop = true; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.032 * e.v, t + 1.5); g.gain.setValueAtTime(.032 * e.v, end - .1); g.gain.linearRampToValueAtTime(0, end + 2); s.stop(end + 2.1); }
    }
    return { box, play, add: m => (m.what === 'pad' ? pads : notes).set(m.n, keep(m)), film: (m, t) => { const s = ctx.createBufferSource(); s.buffer = keep(m); s.connect(ctx.destination); s.start(t); return s; } };
  }

  return { TUNING, X, CH, MEL, notesOf, hz, rng, humanize, slur, makeSynth, makeLite };
})();
