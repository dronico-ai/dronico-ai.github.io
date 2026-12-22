/* Required Notice: Copyright (c) 2026 Alejandro (dronico-ai, https://github.com/dronico-ai)
   Licencia PolyForm Noncommercial 1.0.0: https://polyformproject.org/licenses/noncommercial/1.0.0

   El mensaje viaja en el propio enlace, detrás de la almohadilla, que el navegador nunca envía al servidor.
   Está codificado, no cifrado: quien tenga el enlace puede leerlo. Lo que coincide con el texto de fábrica no se escribe, para acortar. */
'use strict';
window.Mensaje = (() => {
  const FIELDS = [                                     // el orden no se puede cambiar: los enlaces ya enviados dependen de él
    ['w1', 14, 'Feliz'], ['w2', 14, 'Navidad'],
    ['f1', 54, 'Esta melodía no existía hace un momento.'], ['f2', 54, 'Se está creando ahora, nota a nota,'], ['f3', 54, 'como tus recuerdos de esta Navidad.'],
    ['f4', 54, 'Que suenen siempre a la gente que quieres.'], ['f5', 54, 'Y feliz 2027.'], ['firma', 36, ''], ['title', 26, 'Un deseo para ti'], ['mel', 1, ''],
  ];
  const DEF = Object.fromEntries(FIELDS.map(([k, , d]) => [k, d]));
  const LINK = /https?:|www\.|\S@\S|[\p{L}\d-]\.(com|net|org|info|io|me|ru|es|lv|cc|xyz|top|link|app|shop|site|online|ly|to|co)\b/iu;
  const clean = (s, max) => [...String(s).replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, max).join('');
  const fnv = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
  const sum = s => (fnv(s) % 46656).toString(36).padStart(3, '0');   // tres letras para saber si el enlace llegó entero
  function pack(m) {
    const a = FIELDS.map(([k, max, d]) => { const v = clean(m[k] ?? d, max); return v === d ? 0 : v; }); while (a.length && a[a.length - 1] === 0) a.pop();
    const by = new TextEncoder().encode(JSON.stringify(a)); let t = ''; for (const b of by) t += String.fromCharCode(b);
    const s = btoa(t).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); return '#m=1' + s + sum(s);
  }
  /* Devuelve el mensaje, null si no hay, o false si el enlace está roto o no se admite */
  function unpack(hash) {
    if (!/^#m=/.test(hash)) return null; const q = /^#m=1([\w-]+)([0-9a-z]{3})$/.exec(hash); if (!q || sum(q[1]) !== q[2]) return false;
    try {
      const t = atob(q[1].replace(/-/g, '+').replace(/_/g, '/')), a = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(t, c => c.charCodeAt(0)))); if (!Array.isArray(a)) return false;
      const m = Object.fromEntries(FIELDS.map(([k, max, d], i) => [k, typeof a[i] === 'string' ? clean(a[i], max) : d])); return Object.values(m).some(v => LINK.test(v)) ? false : m;
    } catch (e) { return false; }
  }
  // La melodía propia: los mismos nombres dan siempre la misma, da igual la mayúscula o el acento
  const seed = m => fnv(m.firma.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '')) & 0x7fffffff;
  return { FIELDS, DEF, LINK, clean, pack, unpack, seed };
})();
