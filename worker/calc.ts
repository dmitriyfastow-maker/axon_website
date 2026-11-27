// Audit R4 (27.11.2026): the free models get arithmetic wrong. Before the model answers, the server finds plain
// arithmetic in the person's message («1250*12», «15% от 2400», «(3+4)/2») and computes it exactly; the results go
// into the system prompt as facts the model must use. Safe: a tiny parser, no eval.

const num = (s: string) => Number(s.replace(/[\s ]/g, '').replace(',', '.'));

/** Evaluates + - * / ^ and parentheses. Returns null for anything else or a non-finite result. */
export function evalExpr(src: string): number | null {
  const s = src.replace(/[×х]/g, '*').replace(/[÷:]/g, '/').replace(/−/g, '-').replace(/\s+/g, '');
  let i = 0;
  const peek = () => s[i];
  function atom(): number {
    if (peek() === '(') { i++; const v = sum(); if (s[i++] !== ')') throw 0; return v; }
    if (peek() === '-') { i++; return -atom(); }
    const m = /^\d+(?:[.,]\d+)?/.exec(s.slice(i));
    if (!m) throw 0;
    i += m[0].length;
    return num(m[0]);
  }
  function pow(): number { const b = atom(); if (peek() === '^') { i++; return b ** pow(); } return b; }
  function prod(): number {
    let v = pow();
    while (peek() === '*' || peek() === '/') { const op = s[i++]; const r = pow(); if (op === '/' && r === 0) throw 0; v = op === '*' ? v * r : v / r; }
    return v;
  }
  function sum(): number {
    let v = prod();
    while (peek() === '+' || peek() === '-') { const op = s[i++]; const r = prod(); v = op === '+' ? v + r : v - r; }
    return v;
  }
  try { const v = sum(); return i === s.length && Number.isFinite(v) ? v : null; } catch { return null; }
}

export function fmt(v: number): string {
  const r = Math.round(v * 1e6) / 1e6;
  return Number.isInteger(r) ? String(r) : r.toFixed(6).replace(/0+$/, '');
}

const N = String.raw`\d[\d\s ]{0,12}(?:[.,]\d+)?`;
const EXPR = /[(\-−]*\d[\d.,]*(?:\s*[-+*/^×÷−]\s*[(\-−]*\d[\d.,]*\)*)+\)*/g;
const PCT = new RegExp(String.raw`(\d+(?:[.,]\d+)?)\s*%\s*(?:от|of|від|з)\s*(${N})`, 'gi');

/** Exact results for the arithmetic found in a message, at most 6 lines. */
export function exactMath(text: string): string[] {
  const out: string[] = [];
  const t = text.slice(0, 2000);
  for (const m of t.matchAll(EXPR)) {
    const e = m[0].trim();
    if (!/[*/^×÷+]/.test(e) && !/\d\s*[-−]\s*\d/.test(e)) continue;
    if (/^\d{1,4}[-−/.]\d{1,2}[-−/.]\d{1,4}$/.test(e.replace(/\s/g, ''))) continue; // dates
    if (!/\s[-−]\s/.test(e) && /^\+?\d[\d\s-]{8,}$/.test(e)) continue; // phone numbers
    if (!/[*/^×÷+]/.test(e) && /^\d+[-−]\d+$/.test(e)) continue; // ranges like «2-3 дня»
    const v = evalExpr(e);
    if (v !== null) out.push(`${e.replace(/\s+/g, ' ')} = ${fmt(v)}`);
  }
  for (const m of t.matchAll(PCT)) {
    const p = num(m[1]), base = num(m[2]);
    if (Number.isFinite(p) && Number.isFinite(base)) out.push(`${m[1]}% of ${m[2].trim()} = ${fmt(base * p / 100)}`);
  }
  return [...new Set(out)].slice(0, 6);
}

/** A system-prompt line, or ''. */
export function mathNote(text: string): string {
  const lines = exactMath(text);
  return lines.length ? `\nEXACT MATH, computed by code (use these results as they are, never recompute them in your head): ${lines.join('; ')}.` : '';
}
