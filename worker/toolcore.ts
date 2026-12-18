// Execution engine core (Decision 38), shared by the worker and the browser. A tool is DATA, never code: the model
// writes a small spec, we validate it here, and the page draws it. Formulas go through this tiny parser (no eval),
// so nothing a model writes can run in a visitor's browser.

export type ToolField = { id: string; label: string; unit?: string; value: number };
export type ToolOutput = { label: string; unit?: string; f: string };
export type ToolSpec =
  | { kind: 'calc'; title: string; fields: ToolField[]; outputs: ToolOutput[]; note?: string }
  | { kind: 'list'; title: string; items: string[]; note?: string }
  | { kind: 'tracker'; title: string; metric: string; unit?: string; target?: number; note?: string };

const FN: Record<string, (...a: number[]) => number> = {
  min: Math.min, max: Math.max, abs: Math.abs, sqrt: Math.sqrt, floor: Math.floor, ceil: Math.ceil,
  round: (x, d = 0) => Math.round(x * 10 ** d) / 10 ** d,
};

/** Evaluates + - * / ^ ( ) numbers, variables and FN. Returns NaN on anything else. */
export function evalFormula(src: string, vars: Record<string, number>): number {
  const t = src.match(/\d+\.?\d*|\.\d+|[a-zA-Z_]\w*|[-+*/^(),]|\S/g) || [];
  let i = 0;
  const peek = () => t[i];
  const fail = (): never => { throw new Error('formula'); };
  const atom = (): number => {
    const k = t[i++];
    if (k === undefined) fail();
    if (k === '(') { const v = sum(); if (t[i++] !== ')') fail(); return v; }
    if (k === '-') return -atom();
    if (k === '+') return atom();
    if (/^[\d.]/.test(k)) return Number(k);
    if (/^[a-zA-Z_]/.test(k)) {
      if (peek() === '(') {
        if (!Object.hasOwn(FN, k)) fail();
        i++;
        const args = [sum()];
        while (peek() === ',') { i++; args.push(sum()); }
        if (t[i++] !== ')') fail();
        return FN[k](...args);
      }
      if (!Object.hasOwn(vars, k)) fail();
      return vars[k];
    }
    return fail();
  };
  const pow = (): number => { const b = atom(); if (peek() === '^') { i++; return b ** pow(); } return b; };
  const mul = (): number => { let v = pow(); while (peek() === '*' || peek() === '/') { const o = t[i++]; const r = pow(); v = o === '*' ? v * r : v / r; } return v; };
  const sum = (): number => { let v = mul(); while (peek() === '+' || peek() === '-') { const o = t[i++]; const r = mul(); v = o === '+' ? v + r : v - r; } return v; };
  try {
    const v = sum();
    return i === t.length ? v : NaN;
  } catch { return NaN; }
}

// Text only ever reaches the page through textContent (src/scripts/tool.ts), so comparison signs stay ("LTV/CAC > 3" must read right);
// anything shaped like a tag still goes, and square brackets go: they are the chat's own markers.
const txt = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/<\/?[a-z!][^>]*>?/gi, '').replace(/[\[\]]/g, '').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const num = (v: unknown) => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };

const REVENUE = /revenue|turnover|total sales|выручк|виручк|оборот/i, PROFIT = /profit|прибыл|прибут/i, MARGIN = /margin|марж[аі](?![а-яіїєґ])/i;
const NOT_TOTAL = /break|безубыт|беззбит|margin|марж|target|goal|цел[ьие]|ціл|growth|рост|зріст|share|доля|частка|per (unit|item|order|client|customer|loaf|cup)|(на|с|з|за) (1|одн|кажд|кожн|единиц|одиниц|штук|клиент|клієнт|заказ|замовл)/i;
// the period of a label: a daily revenue never goes under a monthly profit; no period counts as a month
const period = (l: string) => (/day|daily|ден[ьн]|дня|дні/i.test(l) ? 'd' : /week|недел|тиж/i.test(l) ? 'w' : /quarter|квартал/i.test(l) ? 'q' : /year|annual|yearly|год(?!н)|годов|рік|річн|року/i.test(l) ? 'y' : 'm');
const namesIn = (f: string) => (f.match(/[a-zA-Z_]\w*/g) || []).filter((n) => !Object.hasOwn(FN, n));

/** 18.12: the model divided the profit by the gross profit and showed a 56.7% margin instead of 37.8%. A net margin is
 *  profit / revenue, so when the same calculator has both, code checks the percent and writes the formula itself.
 *  A gross or per-unit margin (its formula leaves out the fixed costs) is another figure and stays as it is. */
export function fixMargin(fields: ToolField[], outputs: ToolOutput[]): ToolOutput[] {
  const vars = Object.fromEntries(fields.map((f) => [f.id, f.value]));
  const total = (re: RegExp) => outputs.filter((o) => re.test(o.label) && !NOT_TOTAL.test(o.label) && !/%/.test(`${o.unit || ''}${o.label}`)).map((o) => ({ label: o.label, f: o.f }));
  const revs = [...total(REVENUE), ...fields.filter((f) => REVENUE.test(f.label) && !NOT_TOTAL.test(f.label) && !/%/.test(`${f.unit || ''}${f.label}`)).map((f) => ({ label: f.label, f: f.id }))];
  const profits = total(PROFIT);
  if (!revs.length || !profits.length) return outputs;
  const pairs = profits.flatMap((p) => revs.filter((r) => period(r.label) === period(p.label)).map((r) => ({ p, r, v: (evalFormula(p.f, vars) / evalFormula(r.f, vars)) * 100 }))).filter((x) => Number.isFinite(x.v));
  return outputs.map((o) => {
    if (!MARGIN.test(o.label) || !/%/.test(`${o.unit || ''}${o.label}`) || /gross|валов|contribution|operating|операцион|операцій/i.test(o.label)) return o;
    const now = evalFormula(o.f, vars), own = pairs.filter((x) => period(x.p.label) === period(o.label));
    if (!own.length || pairs.some((x) => Math.abs(x.v - now) <= 0.6)) return o; // right already, also when rounded to a whole percent
    const best = own.find((x) => /net|чист/i.test(x.p.label)) ?? own.find((x) => !/gross|валов/i.test(x.p.label));
    if (!best) return o;
    const used = namesIn(o.f);
    if (!/net|profit|чист/i.test(o.label) && !namesIn(best.p.f).every((n) => used.includes(n))) return o;
    const f = `round((${best.p.f})/(${best.r.f})*100,1)`;
    return f.length <= 200 ? { ...o, f } : o;
  });
}

/** Turns anything into a valid tool, or null. Every formula is test-run on the default values. */
export function sanitizeTool(x: unknown): ToolSpec | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  const title = txt(o.title, 70), note = txt(o.note, 200) || undefined;
  if (!title) return null;
  if (o.kind === 'list') {
    const items = (Array.isArray(o.items) ? o.items : []).map((s) => txt(s, 160)).filter(Boolean).slice(0, 31);
    return items.length >= 2 ? { kind: 'list', title, items, note } : null;
  }
  if (o.kind === 'tracker') {
    const metric = txt(o.metric, 40);
    if (!metric) return null;
    const target = num(o.target);
    return { kind: 'tracker', title, metric, unit: txt(o.unit, 12) || undefined, target: target ?? undefined, note };
  }
  if (o.kind === 'calc') {
    const fields: ToolField[] = [];
    for (const f of (Array.isArray(o.fields) ? o.fields : []).slice(0, 12)) {
      const r = (f || {}) as Record<string, unknown>;
      const id = typeof r.id === 'string' && /^[a-zA-Z_]\w{0,19}$/.test(r.id) && !Object.hasOwn(FN, r.id) ? r.id : '';
      const label = txt(r.label, 50), value = num(r.value);
      if (!id || !label || value === null || fields.some((y) => y.id === id)) return null;
      fields.push({ id, label, unit: txt(r.unit, 12) || undefined, value });
    }
    if (!fields.length) return null;
    const vars = Object.fromEntries(fields.map((f) => [f.id, f.value]));
    const outputs: ToolOutput[] = [];
    for (const f of (Array.isArray(o.outputs) ? o.outputs : []).slice(0, 8)) {
      const r = (f || {}) as Record<string, unknown>;
      const label = txt(r.label, 50), src = typeof r.f === 'string' ? r.f.slice(0, 200) : '';
      if (!label || !src || !Number.isFinite(evalFormula(src, vars))) return null;
      outputs.push({ label, unit: txt(r.unit, 12) || undefined, f: src });
    }
    return outputs.length ? { kind: 'calc', title, fields, outputs: fixMargin(fields, outputs), note } : null;
  }
  return null;
}

/** Numbers written in a text, in any of our notations: «2,360», «2 360», «2360,50», «17.3». */
export function numbersIn(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?!\d)(?:[.,]\d+)?|\d+(?:[.,]\d+)*/g)) {
    const t = m[0].replace(/[ \u00a0\u202f]/g, '');
    if (/^\d{1,3}(?:[.,]\d{3})+$/.test(t)) out.push(Number(t.replace(/[.,]/g, ''))); // thousands: 2,360
    const d = Number(t.replace(/[.,](?=.*[.,])/g, '').replace(',', '.')); // the last separator is the decimal one
    if (Number.isFinite(d)) out.push(d);
  }
  return out;
}
const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.005, Math.abs(b) * 0.005);
const has = (list: number[], v: number) => list.some((n) => near(n, Math.abs(v)));

/** The calculator's results on the person's own numbers, computed by code; [] when its values are not from their message. */
export function figuresOf(tool: ToolSpec | null, said: string): { label: string; unit: string; value: number; f: string }[] {
  if (tool?.kind !== 'calc') return [];
  const given = numbersIn(said), used = tool.fields.filter((f) => f.value !== 0);
  if (used.length < 2 || !used.every((f) => has(given, f.value) || has(given, f.value * 100))) return [];
  const vars = Object.fromEntries(tool.fields.map((f) => [f.id, f.value]));
  return tool.outputs.map((o) => ({ label: o.label, unit: o.unit || '', value: Math.round(evalFormula(o.f, vars) * 100) / 100, f: o.f })).filter((x) => Number.isFinite(x.value));
}

/** The text argues with the calculator: one of its two main results is absent, or the model corrects itself mid-answer. */
export function mathOff(reply: string, figs: { value: number }[]): boolean {
  if (!figs.length) return false;
  const n = numbersIn(reply);
  if (!n.length) return false; // «ready, it is on the Canvas»: nothing to argue with
  return figs.slice(0, 2).some((f) => !has(n, f.value)) || /\bwait,|\bi recalculated|let me (recalculate|correct)|пересчита(л|ем)|перерахува(в|ла|ємо)/i.test(reply);
}

export const figureLines = (figs: { label: string; unit: string; value: number }[]) => figs.map((f) => {
  const [i, d] = String(Math.abs(f.value)).split('.'), n = (f.value < 0 ? '−' : '') + (i.length > 4 ? i.replace(/\B(?=(\d{3})+$)/g, '\u00a0') : i) + (d ? '.' + d : '');
  return `• ${f.label}: ${/^[$€£]$/.test(f.unit) ? n.replace(/^(−?)/, `$1${f.unit}`) : `${n} ${f.unit}`.trim()}`;
}).join('\n');
