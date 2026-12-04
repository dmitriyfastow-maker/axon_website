// «Древо памяти» (03.12, Dmitry): the knowledge tree of a person or a business inside «Память». You in the middle, the
// branches around you — goals, projects, people, facts, preferences, limits, documents, ideas — and the leaves on them.
// Glowing nodes made of sparks (the look of the owner's particle-cat references), light flowing along the branches,
// smooth blooming when a branch opens. Tap a node: its card shows where it came from (the chat), lets you fix or delete
// it, and starts a task from it in one tap. Search, zoom, pan and pinch; works on a phone; no libraries, Canvas 2D,
// pauses when it is not on screen.

export type MKind = 'goal' | 'project' | 'person' | 'fact' | 'pref' | 'limit' | 'doc' | 'idea';
export type MNode = { id: number; kind: MKind; label: string; detail: string; parent: number | null; links: number[]; src: 'auto' | 'you'; chat: number | null; project: number | null; at: string; ins?: boolean };
export type MindOpts = {
  lang: string;
  load: (rebuild?: boolean) => Promise<{ nodes: MNode[]; chats: Record<string, string>; at?: string | null } | null>;
  save: (b: Record<string, unknown>) => Promise<MNode | null | boolean>;
  task: (q: string, chat: number | null, project: number | null) => void;
  openChat: (id: number) => void;
  me?: string;
  /** 03.12 v2: the graph is an exploring mode — opened full screen, closed back to the summary, focused on one node. */
  full?: boolean; onClose?: () => void; focus?: number; data?: { nodes: MNode[]; chats: Record<string, string> };
};

const KINDS: MKind[] = ['goal', 'project', 'person', 'fact', 'pref', 'limit', 'doc', 'idea'];
const COLOR: Record<string, string> = { root: '#cfe6ff', goal: '#ffd166', project: '#5ce1f0', person: '#ff9ec4', fact: '#a8b4ff', pref: '#7ef0b4', limit: '#ff9a76', doc: '#c6f36b', idea: '#d6a2ff' };
const ICON: Record<string, string> = { goal: '🎯', project: '🚀', person: '👤', fact: '📌', pref: '💚', limit: '⛔', doc: '📄', idea: '💡' };

const TX: Record<string, Record<string, any>> = {
  ru: {
    g: ['Сайты', 'Приложения и игры', 'Тексты и документы'], me: 'Вы', tree: 'Древо памяти', edit: 'Изменить', k: { goal: 'Цели', project: 'Проекты', person: 'Люди', fact: 'Факты', pref: 'Предпочтения', limit: 'Ограничения', doc: 'Документы и сайты', idea: 'Идеи' },
    one: { goal: 'Цель', project: 'Проект', person: 'Человек', fact: 'Факт', pref: 'Предпочтение', limit: 'Ограничение', doc: 'Документ', idea: 'Идея' },
    search: 'Найти в памяти…', add: '+ Узел', rebuild: '↻ Обновить из разговоров', building: 'Собираю древо из ваших разговоров…', full: 'На весь экран', exitFull: 'Свернуть', fit: 'Показать всё',
    empty: 'Древо пока пустое. Расскажите Vax о себе, своих целях и проектах — или добавьте первый узел сами.', from: 'Источник', fromChat: 'из разговора', you: 'вы добавили или поправили', open: 'Открыть разговор',
    label: 'Название', detail: 'Подробности', kind: 'Тип', save: 'Сохранить', del: 'Удалить', saved: 'Сохранено', delQ: 'Убрать этот узел из памяти?', addChild: '+ Вложить сюда', cancel: 'Отмена',
    tasks: 'Запустить задачу', own: 'Своя задача по этому узлу…', go: 'Запустить', ctx: 'Контекст', nodes: 'узлов', updated: 'обновлено', hint: 'Нажмите на узел — раскроется ветка и карточка. Колесо или два пальца — масштаб.', none: 'Ничего не найдено',
    links: 'Связано с', parent: 'Ветка',
    q: {
      goal: ['Составь пошаговый план, как достичь цели «{l}», со сроками и первым шагом на сегодня', 'Что мешает цели «{l}» и как это убрать?'],
      project: ['Что дальше по проекту «{l}»? Дай 3 главных шага и сделай первый', 'Сделай план продвижения для «{l}» на месяц'],
      person: ['Напиши сообщение для: {l}', 'Как лучше выстроить работу с: {l}?'],
      fact: ['Как мне использовать это с пользой: {l}?'],
      pref: ['Запомни и всегда учитывай: {l}. Что поменять в моих текущих результатах с учётом этого?'],
      limit: ['Как обойти ограничение «{l}» и всё равно добиться цели?'],
      doc: ['Улучши «{l}»: сделай сильнее и понятнее'],
      idea: ['Разверни идею «{l}» в план с цифрами и первыми шагами'],
    },
  },
  ua: {
    g: ['Сайти', 'Застосунки та ігри', 'Тексти й документи'], me: 'Ви', tree: 'Дерево памʼяті', edit: 'Змінити', k: { goal: 'Цілі', project: 'Проєкти', person: 'Люди', fact: 'Факти', pref: 'Вподобання', limit: 'Обмеження', doc: 'Документи й сайти', idea: 'Ідеї' },
    one: { goal: 'Ціль', project: 'Проєкт', person: 'Людина', fact: 'Факт', pref: 'Вподобання', limit: 'Обмеження', doc: 'Документ', idea: 'Ідея' },
    search: 'Знайти в памʼяті…', add: '+ Вузол', rebuild: '↻ Оновити з розмов', building: 'Збираю дерево з ваших розмов…', full: 'На весь екран', exitFull: 'Згорнути', fit: 'Показати все',
    empty: 'Дерево поки порожнє. Розкажіть Vax про себе, свої цілі та проєкти — або додайте перший вузол самі.', from: 'Джерело', fromChat: 'з розмови', you: 'ви додали чи виправили', open: 'Відкрити розмову',
    label: 'Назва', detail: 'Подробиці', kind: 'Тип', save: 'Зберегти', del: 'Видалити', saved: 'Збережено', delQ: 'Прибрати цей вузол з памʼяті?', addChild: '+ Вкласти сюди', cancel: 'Скасувати',
    tasks: 'Запустити завдання', own: 'Своє завдання по цьому вузлу…', go: 'Запустити', ctx: 'Контекст', nodes: 'вузлів', updated: 'оновлено', hint: 'Натисніть на вузол — розкриється гілка і картка. Колесо або два пальці — масштаб.', none: 'Нічого не знайдено',
    links: 'Повʼязано з', parent: 'Гілка',
    q: {
      goal: ['Склади покроковий план, як досягти цілі «{l}», з термінами і першим кроком на сьогодні', 'Що заважає цілі «{l}» і як це прибрати?'],
      project: ['Що далі по проєкту «{l}»? Дай 3 головні кроки і зроби перший', 'Зроби план просування для «{l}» на місяць'],
      person: ['Напиши повідомлення для: {l}', 'Як краще вибудувати роботу з: {l}?'],
      fact: ['Як мені використати це з користю: {l}?'],
      pref: ['Запамʼятай і завжди враховуй: {l}. Що змінити в моїх поточних результатах з урахуванням цього?'],
      limit: ['Як обійти обмеження «{l}» і все одно досягти цілі?'],
      doc: ['Покращ «{l}»: зроби сильнішим і зрозумілішим'],
      idea: ['Розгорни ідею «{l}» у план з цифрами і першими кроками'],
    },
  },
  en: {
    g: ['Sites', 'Apps and games', 'Texts and documents'], me: 'You', tree: 'Memory tree', edit: 'Edit', k: { goal: 'Goals', project: 'Projects', person: 'People', fact: 'Facts', pref: 'Preferences', limit: 'Limits', doc: 'Documents and sites', idea: 'Ideas' },
    one: { goal: 'Goal', project: 'Project', person: 'Person', fact: 'Fact', pref: 'Preference', limit: 'Limit', doc: 'Document', idea: 'Idea' },
    search: 'Search your memory…', add: '+ Node', rebuild: '↻ Refresh from chats', building: 'Building the tree from your chats…', full: 'Full screen', exitFull: 'Exit full screen', fit: 'Show all',
    empty: 'The tree is empty so far. Tell Vax about yourself, your goals and projects — or add the first node yourself.', from: 'Source', fromChat: 'from the chat', you: 'added or edited by you', open: 'Open the chat',
    label: 'Name', detail: 'Details', kind: 'Type', save: 'Save', del: 'Delete', saved: 'Saved', delQ: 'Remove this node from memory?', addChild: '+ Add inside', cancel: 'Cancel',
    tasks: 'Start a task', own: 'Your own task about this node…', go: 'Start', ctx: 'Context', nodes: 'nodes', updated: 'updated', hint: 'Tap a node to open its branch and card. Wheel or two fingers to zoom.', none: 'Nothing found',
    links: 'Linked to', parent: 'Branch',
    q: {
      goal: ['Make a step-by-step plan to reach «{l}», with dates and a first step for today', 'What stands in the way of «{l}» and how do I remove it?'],
      project: ['What is next for «{l}»? Give the 3 main steps and do the first one', 'Make a one-month promotion plan for «{l}»'],
      person: ['Write a message for: {l}', 'How do I best work with: {l}?'],
      fact: ['How can I use this to my advantage: {l}?'],
      pref: ['Remember and always follow: {l}. What should change in my current results because of it?'],
      limit: ['How do I get around «{l}» and still reach my goal?'],
      doc: ['Improve «{l}»: make it stronger and clearer'],
      idea: ['Turn the idea «{l}» into a plan with numbers and first steps'],
    },
  },
};

const CSS = `
.mind{position:relative;height:min(70vh,680px);min-height:420px;border-radius:20px;overflow:hidden;background:radial-gradient(120% 90% at 50% 42%,#1a2a66 0%,#0b1238 46%,#050817 100%);color:#e9eeff;font:14px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;isolation:isolate;touch-action:none;user-select:none;-webkit-user-select:none}
.mind.full{position:fixed;inset:0;height:auto;min-height:0;border-radius:0;z-index:2147483000}
.mind *{box-sizing:border-box;letter-spacing:normal;text-transform:none}
.mind p,.mind h4,.mind h5,.mind form,.mind label{background:none;border:0;box-shadow:none;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
.mind button{width:auto;min-width:0;margin:0;box-shadow:none;text-transform:none;letter-spacing:normal}
.mind canvas{position:absolute;inset:0;width:100%;height:100%;display:block;cursor:grab}
.mind canvas.drag{cursor:grabbing}
.mind .mbar{position:absolute;left:12px;right:12px;top:12px;display:flex;gap:8px;align-items:center;z-index:2;flex-wrap:wrap}
.mind .mbar input{flex:1 1 160px;width:auto;min-width:0;margin:0;height:38px;border-radius:12px;border:1px solid rgba(160,190,255,.28);background:rgba(8,14,44,.72);color:#fff;padding:0 12px;font:inherit;backdrop-filter:blur(8px)}
.mind .mbar input::placeholder{color:#9fb0e0}
.mind .mbar .mb{flex:0 0 auto;width:auto;min-width:max-content;display:inline-flex;align-items:center;justify-content:center}
.mind .mbar .mb.ic{min-width:38px}
.mind .mb{flex:0 0 auto;height:38px;padding:0 12px;border-radius:12px;border:1px solid rgba(160,190,255,.28);background:rgba(8,14,44,.72);color:#e9eeff;font:600 13px/1 system-ui,sans-serif;cursor:pointer;backdrop-filter:blur(8px);white-space:nowrap}
.mind .mb:hover{border-color:rgba(160,200,255,.6)}.mind .mb:focus-visible,.mind input:focus-visible,.mind textarea:focus-visible,.mind select:focus-visible{outline:2px solid #8fd3ff;outline-offset:1px}
.mind .mb.ic{width:38px;padding:0;font-size:17px}
.mind .mlegend{position:absolute;left:12px;bottom:12px;display:flex;gap:6px;flex-wrap:wrap;z-index:2;max-width:calc(100% - 76px)}
.mind .mlegend button{flex:0 0 auto;white-space:nowrap;display:flex;gap:6px;align-items:center;height:28px;padding:0 10px;border-radius:99px;border:1px solid rgba(160,190,255,.2);background:rgba(8,14,44,.62);color:#dfe6ff;font:12px/1 system-ui,sans-serif;cursor:pointer}
.mind .mlegend i{width:8px;height:8px;border-radius:50%;box-shadow:0 0 8px currentColor;background:currentColor}
.mind .mlegend button.off{opacity:.38}
.mind .mzoom{position:absolute;right:12px;bottom:12px;display:flex;flex-direction:column;gap:6px;z-index:2}
.mind .mhint{position:absolute;left:50%;top:60px;transform:translateX(-50%);font-size:12px;color:#aebbe6;background:rgba(8,14,44,.55);padding:6px 12px;border-radius:99px;z-index:1;pointer-events:none;transition:opacity .6s;white-space:nowrap;max-width:calc(100% - 24px);overflow:hidden;text-overflow:ellipsis}
.mind .mmsg{position:absolute;inset:0;display:grid;place-items:center;text-align:center;padding:24px;color:#cdd8ff;z-index:1;pointer-events:none}
.mind .mmsg p{max-width:420px;margin:0;font-size:15px}
.mind .mcard{position:absolute;right:12px;top:62px;bottom:12px;width:min(360px,calc(100% - 24px));z-index:3;background:rgba(9,15,46,.9);border:1px solid rgba(160,190,255,.25);border-radius:18px;padding:16px;overflow:auto;backdrop-filter:blur(14px);box-shadow:0 20px 60px rgba(0,0,0,.45);transform:translateX(16px);opacity:0;transition:transform .28s cubic-bezier(.2,.8,.2,1),opacity .28s;pointer-events:none}
.mind .mcard.on{transform:none;opacity:1;pointer-events:auto}
.mind .mcard h4{margin:6px 0 4px;font:700 18px/1.25 system-ui,sans-serif;color:#fff;word-break:break-word}
.mind .mcard .mchip{display:inline-flex;gap:6px;align-items:center;font:600 11px/1 system-ui,sans-serif;letter-spacing:.04em;text-transform:uppercase;padding:5px 9px;border-radius:99px;background:rgba(255,255,255,.08)}
.mind .mcard .mx{position:absolute;right:10px;top:10px;width:32px;height:32px;border-radius:10px;border:0;background:rgba(255,255,255,.08);color:#fff;font-size:18px;cursor:pointer}
.mind .mcard p{margin:6px 0;color:#c9d4f7}
.mind .mcard .msrc{font-size:12px;color:#9fb0e0;margin:10px 0}
.mind .mcard .msrc button,.mind .mcard .lnk{background:none;border:0;color:#8fd3ff;padding:0;font:inherit;cursor:pointer;text-decoration:underline;text-underline-offset:2px}
.mind .mcard h5{margin:14px 0 6px;font:600 12px/1 system-ui,sans-serif;color:#9fb0e0;text-transform:uppercase;letter-spacing:.05em}
.mind .mcard .mqs{display:flex;flex-direction:column;gap:6px}
.mind .mcard .mqs button{text-align:left;border-radius:12px;border:1px solid rgba(160,190,255,.22);background:rgba(255,255,255,.05);color:#eef2ff;padding:10px 12px;font:13px/1.35 system-ui,sans-serif;cursor:pointer}
.mind .mcard .mqs button:hover{background:rgba(143,211,255,.12);border-color:rgba(143,211,255,.5)}
.mind .mcard .mown{background:none;border:0;padding:0;display:flex;gap:6px;margin-top:6px}
.mind .mcard .mown input{flex:1 1 auto;min-width:0}.mind .mcard .mown .mpri{flex:0 0 auto}
.mind .mcard input,.mind .mcard textarea,.mind .mcard select{width:100%;box-sizing:border-box;border-radius:10px;border:1px solid rgba(160,190,255,.28);background:rgba(3,7,26,.6);color:#fff;padding:9px 10px;font:14px/1.35 system-ui,sans-serif}
.mind .mcard textarea{min-height:70px;resize:vertical}
.mind .mcard label{display:block;font-size:12px;color:#9fb0e0;margin:10px 0 4px}
.mind .mcard .mbtns{background:none;border:0;padding:0;display:flex;gap:8px;margin-top:12px;flex-wrap:wrap}
.mind .mcard .mpri{background:linear-gradient(135deg,#5ce1f0,#7d8cff);color:#071034;border:0;border-radius:12px;padding:10px 14px;font:700 13px/1 system-ui,sans-serif;cursor:pointer}
.mind .mcard .msec{background:rgba(255,255,255,.07);color:#eef2ff;border:1px solid rgba(160,190,255,.25);border-radius:12px;padding:10px 14px;font:600 13px/1 system-ui,sans-serif;cursor:pointer}
.mind .mcard .mdan{color:#ff9a9a}
@media (max-width:720px){.mind{height:min(74vh,640px)}}
.mind.narrow .mcard{left:8px;right:8px;top:auto;bottom:8px;width:auto;max-height:62%;transform:translateY(24px);border-radius:18px 18px 14px 14px}
.mind.narrow .mcard.on{transform:none}
.mind.narrow .mbar .wide{display:none}
.mind.narrow .mbar{flex-wrap:nowrap}
.mind.narrow .mlegend{bottom:auto;top:58px;flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;max-width:calc(100% - 24px)}
.mind.narrow .mlegend::-webkit-scrollbar{display:none}
.mind.narrow .mhint{top:auto;bottom:60px}
@media (prefers-reduced-motion:reduce){.mind .mcard{transition:none}}
`;

type V = { n: MNode | null; id: number; kind: string; label: string; x: number; y: number; vx: number; vy: number; tx: number; ty: number; r: number; parent: number; depth: number; a: number; show: number; kids: number[]; sp: { a: number; d: number; s: number; p: number }[] };

export function mountMind(host: HTMLElement, o: MindOpts): () => void {
  const t = TX[o.lang] ?? TX.en;
  if (!document.getElementById('mind-css')) { const st = document.createElement('style'); st.id = 'mind-css'; st.textContent = CSS; document.head.append(st); }
  const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const box = h('div', 'mind'); box.setAttribute('role', 'application'); box.setAttribute('aria-label', t.tree);
  const cv = h('canvas'); cv.setAttribute('aria-hidden', 'true');
  const bar = h('div', 'mbar');
  const search = h('input') as HTMLInputElement; search.type = 'search'; search.placeholder = t.search; search.setAttribute('aria-label', t.search);
  const bAdd = h('button', 'mb', t.add), bRe = h('button', 'mb wide', t.rebuild), bFull = h('button', 'mb ic', '⛶');
  bFull.title = t.full; bFull.setAttribute('aria-label', t.full); bRe.title = t.rebuild;
  const bRe2 = h('button', 'mb ic', '↻'); bRe2.title = t.rebuild; bRe2.setAttribute('aria-label', t.rebuild); bRe2.style.display = 'none';
  bar.append(search, bAdd, bRe, bFull);
  const legend = h('div', 'mlegend'), zoom = h('div', 'mzoom');
  const zi = h('button', 'mb ic', '+'), zo = h('button', 'mb ic', '−'), zf = h('button', 'mb ic', '◎');
  zi.setAttribute('aria-label', '+'); zo.setAttribute('aria-label', '−'); zf.title = t.fit; zf.setAttribute('aria-label', t.fit);
  zoom.append(zi, zo, zf);
  const hint = h('div', 'mhint', t.hint), msg = h('div', 'mmsg'), card = h('div', 'mcard');
  card.setAttribute('role', 'dialog');
  box.append(cv, bar, legend, zoom, hint, msg, card);
  host.replaceChildren(box);
  setTimeout(() => (hint.style.opacity = '0'), 6000);
  bRe2.style.display = '';

  const ctx = cv.getContext('2d')!;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let W = 0, H = 0, DPR = 1;
  const cam = { x: 0, y: 0, k: 1 }, camT = { x: 0, y: 0, k: 1 };
  let nodes: MNode[] = [], chats: Record<string, string> = {};
  const vs = new Map<number, V>();
  const open = new Set<number>(); // expanded nodes (hubs are negative ids: -1 - kindIndex)
  const off = new Set<string>(); // kinds switched off in the legend
  let sel = 0, hover = 0, q = '';
  const stars = Array.from({ length: 160 }, () => ({ x: Math.random(), y: Math.random(), r: Math.random() * 1.2 + 0.2, p: Math.random() * 6.28, s: 0.4 + Math.random() * 1.4 }));
  const spark = (n: number, d0: number, d1: number) => Array.from({ length: n }, () => ({ a: Math.random() * 6.283, d: d0 + Math.random() * (d1 - d0), s: (Math.random() < 0.5 ? -1 : 1) * (0.2 + Math.random() * 0.7), p: Math.random() * 6.283 }));

  const hubId = (k: string) => -1 - KINDS.indexOf(k as MKind);
  const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е');
  const match = (n: MNode) => !q || norm(`${n.label} ${n.detail}`).includes(q);

  /* ---------- the tree: which nodes show, and where they want to be ---------- */
  function layout() {
    const byParent = new Map<number, MNode[]>();
    const ids = new Set(nodes.map((n) => n.id));
    for (const n of nodes) {
      if (off.has(n.kind)) continue;
      // A node hangs under its parent node when that one exists, otherwise under its kind's branch.
      const p = n.parent && ids.has(n.parent) && !off.has(nodes.find((x) => x.id === n.parent)!.kind) ? n.parent : hubId(n.kind);
      (byParent.get(p) ?? byParent.set(p, []).get(p)!).push(n);
    }
    // A crowded branch of documents splits into sites / apps / texts (virtual nodes, closed until tapped).
    const groups = new Map<number, string>();
    const dh = hubId('doc'), dk = byParent.get(dh) || [];
    if (dk.length > 9) {
      const by = [dk.filter((n) => n.label.startsWith('🌐')), dk.filter((n) => n.label.startsWith('🎮')), dk.filter((n) => !n.label.startsWith('🌐') && !n.label.startsWith('🎮'))];
      const top: MNode[] = [];
      by.forEach((list, i) => { if (!list.length) return; const gid = -100 - i; groups.set(gid, `${t.g[i]} · ${list.length}`); byParent.set(gid, list); top.push({ id: gid, kind: 'doc', label: groups.get(gid)!, detail: '', parent: null, links: [], src: 'auto', chat: null, project: null, at: '' }); });
      byParent.set(dh, top);
    }
    const hubs = KINDS.filter((k) => byParent.get(hubId(k))?.length);
    const want = new Map<number, { tx: number; ty: number; parent: number; depth: number; r: number; kind: string; label: string; n: MNode | null; a: number; kids: number[] }>();
    want.set(0, { tx: 0, ty: 0, parent: 0, depth: 0, r: 26, kind: 'root', label: o.me || t.me, n: null, a: 0, kids: hubs.map(hubId) });
    // Each branch gets an angle share by how much it shows (open subtrees weigh more).
    const weight = (id: number): number => { const k = byParent.get(id) || []; return 1 + (id === 0 || (id < 0 && id > -100) || open.has(id) ? k.reduce((s, c) => s + weight(c.id) * 0.9, 0) : 0); };
    // Every branch gets a fair base share plus a share by size, so small branches do not huddle together.
    const wsum = hubs.reduce((s, k) => s + weight(hubId(k)), 0) || 1;
    const hw = (k: string) => 0.45 / Math.max(1, hubs.length) + (0.55 * weight(hubId(k))) / wsum;
    let a0 = -Math.PI / 2 - Math.PI * hw(hubs[0] || 'goal');
    const R1 = 185 + Math.min(70, nodes.length * 1.1);
    const place = (pid: number, a: number, span: number, rad: number, depth: number) => {
      const kids = byParent.get(pid) || [];
      if (!kids.length || !((pid < 0 && pid > -100) || open.has(pid))) return;
      const ws = kids.map((c) => weight(c.id)), sum = ws.reduce((s, x) => s + x, 0);
      const sp = Math.max(span, Math.min(Math.PI * 2 - 0.2, kids.length * (0.34 * 230 / rad)));
      let cur = a - sp / 2;
      kids.forEach((c, i) => {
        const share = (sp * ws[i]) / sum, ang = cur + share / 2; cur += share;
        // Many leaves on one branch: alternate two rings so labels do not collide.
        const rr = rad + (kids.length > 6 ? (i % 2) * 44 : 0);
        want.set(c.id, { tx: Math.cos(ang) * rr, ty: Math.sin(ang) * rr, parent: pid, depth, r: c.id <= -100 ? 15 : c.kind === 'project' ? 14 : 10, kind: c.kind, label: c.label, n: c.id <= -100 ? null : c, a: ang, kids: (byParent.get(c.id) || []).map((x) => x.id) });
        place(c.id, ang, share, rr + 115, depth + 1);
      });
    };
    for (const k of hubs) {
      const id = hubId(k), share = Math.PI * 2 * hw(k), ang = a0 + share / 2; a0 += share;
      want.set(id, { tx: Math.cos(ang) * R1, ty: Math.sin(ang) * R1, parent: 0, depth: 1, r: 19, kind: k, label: `${t.k[k]} · ${nodes.filter((n) => n.kind === k && !off.has(k)).length}`, n: null, a: ang, kids: byParent.get(id)!.map((x) => x.id) });
      place(id, ang, share, R1 + 140, 2);
    }
    for (const [id, w] of want) {
      let v = vs.get(id);
      if (!v) {
        const p = vs.get(w.parent);
        v = { id, n: w.n, kind: w.kind, label: w.label, x: p ? p.x : w.tx * 0.2, y: p ? p.y : w.ty * 0.2, vx: 0, vy: 0, tx: w.tx, ty: w.ty, r: w.r, parent: w.parent, depth: w.depth, a: w.a, show: 0, kids: w.kids, sp: spark(id === 0 ? 46 : id < 0 ? 16 : 7, 1.25, id === 0 ? 2.6 : 2.1) };
        vs.set(id, v);
      }
      Object.assign(v, { n: w.n, kind: w.kind, label: w.label, tx: w.tx, ty: w.ty, r: w.r, parent: w.parent, depth: w.depth, a: w.a, kids: w.kids, gone: false });
    }
    for (const [id, v] of vs) if (!want.has(id)) (v as any).gone = true;
    paintLegend();
  }

  function fit(instant = false) {
    const list = [...vs.values()].filter((v) => !(v as any).gone);
    if (!list.length) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const v of list) { x0 = Math.min(x0, v.tx - 150); x1 = Math.max(x1, v.tx + 150); y0 = Math.min(y0, v.ty - 46); y1 = Math.max(y1, v.ty + 46); }
    const top = 60, bottom = 50;
    const k = Math.min(1.6, Math.max(0.25, Math.min(W / (x1 - x0), (H - top - bottom) / (y1 - y0))));
    Object.assign(camT, { k, x: -((x0 + x1) / 2) * k, y: -((y0 + y1) / 2) * k + (top - bottom) / 2 });
    if (instant) Object.assign(cam, camT);
  }
  const focus = (v: V, k = Math.max(camT.k, 1)) => Object.assign(camT, { k, x: -v.tx * k + (W >= 640 && card.classList.contains('on') ? -180 : 0), y: -v.ty * k + (W < 640 && card.classList.contains('on') ? -H * 0.22 : 0) });

  /* ---------- drawing ---------- */
  const toS = (x: number, y: number) => [W / 2 + cam.x + x * cam.k, H / 2 + cam.y + y * cam.k];
  const toW = (sx: number, sy: number) => [(sx - W / 2 - cam.x) / cam.k, (sy - H / 2 - cam.y) / cam.k];
  const rgba = (hex: string, a: number) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
  let last = performance.now(), raf = 0, visible = true, time = 0;

  function frame(now: number) {
    raf = 0;
    const dt = Math.min(0.05, (now - last) / 1000); last = now; time += dt;
    // Camera glides to its target.
    const ease = 1 - Math.pow(0.0008, dt);
    cam.x += (camT.x - cam.x) * ease; cam.y += (camT.y - cam.y) * ease; cam.k += (camT.k - cam.k) * ease;
    // Nodes: a spring to their place + a soft push apart, so the tree breathes and never overlaps.
    const list = [...vs.values()];
    for (const v of list) {
      const g = (v as any).gone, p = vs.get(v.parent);
      const tx = g && p ? p.x : v.tx, ty = g && p ? p.y : v.ty;
      v.vx += (tx - v.x) * 16 * dt; v.vy += (ty - v.y) * 16 * dt;
      v.show += ((g ? 0 : 1) - v.show) * Math.min(1, dt * 7);
    }
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j]; if (a.show < 0.3 || b.show < 0.3) continue;
      const dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy, min = 62;
      if (d2 < min * min && d2 > 0.01) { const d = Math.sqrt(d2), f = ((min - d) / d) * 14 * dt; a.vx -= dx * f; a.vy -= dy * f; b.vx += dx * f; b.vy += dy * f; }
    }
    for (const v of list) {
      if (v.id === 0) { v.x = 0; v.y = 0; v.vx = v.vy = 0; continue; }
      v.vx *= Math.pow(0.02, dt); v.vy *= Math.pow(0.02, dt); v.x += v.vx * dt * 6; v.y += v.vy * dt * 6;
      if ((v as any).gone && v.show < 0.02) vs.delete(v.id);
    }
    draw();
    if (visible && !document.hidden) raf = requestAnimationFrame(frame);
  }

  function draw() {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // A sky of faint twinkling stars, drifting a little with the camera.
    for (const s of stars) {
      const tw = reduce ? 0.6 : 0.45 + 0.55 * Math.sin(time * s.s + s.p);
      const x = ((s.x * W + cam.x * 0.08) % W + W) % W, y = ((s.y * H + cam.y * 0.08) % H + H) % H;
      ctx.fillStyle = `rgba(200,220,255,${0.25 * tw})`; ctx.fillRect(x, y, s.r, s.r);
    }
    const list = [...vs.values()];
    const hit = q ? new Set(nodes.filter(match).map((n) => n.id)) : null;
    const lit = (v: V) => !hit || v.id <= 0 || hit.has(v.id);
    const chain = new Set<number>(); // the selected node's path to the root glows brighter
    for (let c = vs.get(sel); c && c.id !== 0; c = vs.get(c.parent)) chain.add(c.id);
    ctx.lineCap = 'round';
    // Branches: soft curves from parent to child, light particles flowing outwards.
    for (const v of list) {
      if (v.id === 0) continue;
      const p = vs.get(v.parent); if (!p) continue;
      const al = Math.min(v.show, p.show) * (lit(v) ? 1 : 0.18);
      if (al < 0.02) continue;
      const [x0, y0] = toS(p.x, p.y), [x1, y1] = toS(v.x, v.y);
      const mx = (x0 + x1) / 2 + (y1 - y0) * 0.12, my = (y0 + y1) / 2 - (x1 - x0) * 0.12;
      const col = COLOR[v.kind] || '#cfe6ff', on = chain.has(v.id);
      const gr = ctx.createLinearGradient(x0, y0, x1, y1); gr.addColorStop(0, rgba(COLOR[p.kind] || '#cfe6ff', (on ? 0.7 : 0.4) * al)); gr.addColorStop(1, rgba(col, (on ? 0.85 : 0.55) * al)); // 04.12: visible along the whole branch — nodes no longer look detached
      ctx.strokeStyle = gr; ctx.lineWidth = (on ? 2.4 : 1.5) * Math.max(0.7, Math.min(1.4, cam.k));
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(mx, my, x1, y1); ctx.stroke();
      if (!reduce) for (let i = 0; i < (on ? 3 : 1); i++) {
        const u = ((time * (0.22 + (v.id % 5) * 0.03) + i / 3 + (v.id % 7) / 7) % 1);
        const qx = (1 - u) * (1 - u) * x0 + 2 * (1 - u) * u * mx + u * u * x1, qy = (1 - u) * (1 - u) * y0 + 2 * (1 - u) * u * my + u * u * y1;
        ctx.fillStyle = rgba(col, 0.85 * al * Math.sin(u * Math.PI)); ctx.beginPath(); ctx.arc(qx, qy, 1.6, 0, 6.283); ctx.fill();
      }
    }
    // Cross-links: dashed arcs of light between related leaves.
    ctx.setLineDash([3, 6]);
    for (const v of list) for (const l of v.n?.links || []) {
      const w = vs.get(l); if (!w || w.id < v.id && w.n?.links.includes(v.id)) continue;
      const al = Math.min(v.show, w.show) * (sel === v.id || sel === w.id ? 0.8 : 0.28); if (al < 0.03) continue;
      const [x0, y0] = toS(v.x, v.y), [x1, y1] = toS(w.x, w.y);
      ctx.strokeStyle = `rgba(220,230,255,${al})`; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo((x0 + x1) / 2 + (y0 - y1) * 0.3, (y0 + y1) / 2 + (x1 - x0) * 0.3, x1, y1); ctx.stroke();
    }
    ctx.setLineDash([]);
    const labels: { pri: number; s: string; lx: number; ly: number; tw: number; fs: number; big: boolean; al: number; font: string }[] = [];
    // Nodes: a glow, a bright core and a halo of sparks that drift around it.
    const order = list.sort((a, b) => (a.id === sel ? 1 : 0) - (b.id === sel ? 1 : 0) || b.depth - a.depth);
    for (const v of order) {
      const al = v.show * (lit(v) ? 1 : 0.16); if (al < 0.02) continue;
      const [x, y] = toS(v.x, v.y), r = v.r * Math.max(0.55, Math.min(1.5, cam.k)) * (0.6 + 0.4 * v.show);
      const col = COLOR[v.kind] || '#cfe6ff', on = v.id === sel || v.id === hover, pulse = reduce ? 1 : 1 + 0.06 * Math.sin(time * 2 + v.id);
      const glow = ctx.createRadialGradient(x, y, 0, x, y, r * (on ? 3.6 : 2.6) * pulse);
      glow.addColorStop(0, rgba(col, 0.55 * al)); glow.addColorStop(0.35, rgba(col, 0.18 * al)); glow.addColorStop(1, rgba(col, 0));
      ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(x, y, r * (on ? 3.6 : 2.6) * pulse, 0, 6.283); ctx.fill();
      for (const s of v.sp) {
        const a = s.a + (reduce ? 0 : time * s.s), d = r * s.d * (v.id === 0 ? 1 + 0.08 * Math.sin(time * 1.3 + s.p) : 1);
        const tw = reduce ? 0.7 : 0.35 + 0.65 * Math.abs(Math.sin(time * 2.2 + s.p));
        ctx.fillStyle = rgba(v.id === 0 ? (s.p > 3 ? '#9fdcff' : '#ffe7b0') : col, al * tw); ctx.beginPath(); ctx.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, v.id === 0 ? 1.3 : 1.1, 0, 6.283); ctx.fill();
      }
      const core = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
      core.addColorStop(0, rgba('#ffffff', 0.95 * al)); core.addColorStop(0.45, rgba(col, 0.9 * al)); core.addColorStop(1, rgba(col, 0.35 * al));
      ctx.fillStyle = core; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill();
      if (on) { ctx.strokeStyle = rgba('#ffffff', 0.8 * al); ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, r + 4, 0, 6.283); ctx.stroke(); }
      // Collapsed leaves show how many are inside.
      if ((v.id > 0 || v.id <= -100) && v.kids.length && !open.has(v.id)) {
        ctx.fillStyle = rgba('#071034', 0.85 * al); ctx.beginPath(); ctx.arc(x + r * 0.85, y - r * 0.85, 8, 0, 6.283); ctx.fill();
        ctx.fillStyle = rgba(col, al); ctx.font = '700 10px system-ui,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('+' + v.kids.length, x + r * 0.85, y - r * 0.85 + 0.5);
      }
      // Labels: the root and the branches always; leaves when close enough, matched or chosen.
      const showL = true; // every label is a candidate; the minor ones that would collide are skipped below
      if (showL) {
        const big = v.id <= 0, fs = big ? (v.id === 0 ? 15 : 13) : 12;
        ctx.font = `${big ? 700 : 500} ${fs}px system-ui,-apple-system,Segoe UI,sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        let s = v.label;
        const maxW = big ? 200 : 150;
        while (ctx.measureText(s).width > maxW && s.length > 4) s = s.slice(0, -2);
        if (s !== v.label && v.id > 0) s = s.replace(/\s*\S?$/, '') + '…';
        // The label sits on the outer side of the node (away from the centre), so it never lies on its own branch.
        const tw = ctx.measureText(s).width, ca = v.id === 0 ? 0 : Math.cos(v.a), sa = v.id === 0 ? 1 : Math.sin(v.a);
        let lx: number, ly: number;
        if (Math.abs(ca) > 0.45) { lx = ca > 0 ? x + r + 8 : x - r - 8 - tw; ly = y - fs / 2 - 1; }
        else { lx = x - tw / 2; ly = sa > 0 ? y + r + 6 : y - r - 8 - fs; }
        const pri = v.id === 0 || on ? 6 : v.id < 0 && v.id > -100 ? 5 : chain.has(v.id) ? 4 : hit && hit.has(v.id) ? 3 : v.id <= -100 || v.kind === 'project' ? 2 : 1;
        labels.push({ pri, s, lx, ly, tw, fs, big, al, font: ctx.font });
      }
    }
    // Labels last, most important first; a minor label that would cover another one waits until you zoom in.
    labels.sort((a, b) => b.pri - a.pri);
    const taken: [number, number, number, number][] = [];
    ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    for (const L of labels) {
      const bx = [L.lx - 6, L.ly - 3, L.lx + L.tw + 6, L.ly + L.fs + 4] as [number, number, number, number];
      if (L.pri < 5 && taken.some((t) => bx[0] < t[2] && bx[2] > t[0] && bx[1] < t[3] && bx[3] > t[1])) continue;
      taken.push(bx);
      ctx.font = L.font;
      ctx.fillStyle = `rgba(4,8,30,${0.6 * L.al})`;
      ctx.beginPath(); (ctx as any).roundRect ? (ctx as any).roundRect(bx[0], bx[1], bx[2] - bx[0], bx[3] - bx[1], 7) : ctx.rect(bx[0], bx[1], bx[2] - bx[0], bx[3] - bx[1]); ctx.fill();
      ctx.fillStyle = rgba(L.big ? '#ffffff' : '#e8eeff', L.al); ctx.fillText(L.s, L.lx, L.ly);
    }
  }
  const kick = () => { if (!raf && visible) { last = performance.now(); raf = requestAnimationFrame(frame); } };

  function resize() {
    const r = box.getBoundingClientRect(); DPR = Math.min(2, window.devicePixelRatio || 1);
    W = Math.max(1, r.width); H = Math.max(1, r.height);
    box.classList.toggle('narrow', W < 640);
    bAdd.textContent = W < 640 ? '+' : t.add; bAdd.classList.toggle('ic', W < 640); bAdd.title = t.add; bAdd.setAttribute('aria-label', t.add);
    if (W < 640 && bRe.isConnected) bRe.replaceWith(bRe2); else if (W >= 640 && bRe2.isConnected) bRe2.replaceWith(bRe);
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    kick();
  }
  const ro = new ResizeObserver(() => { const first = !W; resize(); if (first) fit(true); });
  ro.observe(box);
  const io = new IntersectionObserver((e) => { visible = e[0]?.isIntersecting ?? true; kick(); });
  io.observe(box);
  const onVis = () => kick();
  document.addEventListener('visibilitychange', onVis);

  /* ---------- pointer: pan, pinch, wheel, tap ---------- */
  const pts = new Map<number, { x: number; y: number }>();
  let moved = 0, pinch0 = 0, k0 = 1, downAt = 0;
  const pick = (sx: number, sy: number) => {
    let best = 0, bd = Infinity;
    for (const v of vs.values()) {
      if ((v as any).gone || v.show < 0.5) continue;
      const [x, y] = toS(v.x, v.y), d = Math.hypot(sx - x, sy - y), r = v.r * Math.max(0.55, Math.min(1.5, cam.k)) + 14;
      if (d < r && d < bd) { bd = d; best = v.id; }
    }
    return bd < Infinity ? best : null;
  };
  const local = (e: PointerEvent | WheelEvent) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  cv.addEventListener('pointerdown', (e) => {
    cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, local(e)); moved = 0; downAt = performance.now();
    if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y); k0 = camT.k; }
    cv.classList.add('drag');
  });
  cv.addEventListener('pointermove', (e) => {
    const p = local(e);
    if (!pts.has(e.pointerId)) { const id = pick(p.x, p.y); if ((id ?? -99) !== hover) { hover = id ?? -99; cv.style.cursor = id !== null ? 'pointer' : 'grab'; kick(); } return; }
    const prev = pts.get(e.pointerId)!; pts.set(e.pointerId, p);
    if (pts.size === 2) {
      const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch0 > 0) zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, (k0 * d) / pinch0 / camT.k, true);
    } else {
      camT.x += p.x - prev.x; camT.y += p.y - prev.y; cam.x = camT.x; cam.y = camT.y;
    }
    moved += Math.abs(p.x - prev.x) + Math.abs(p.y - prev.y); kick();
  });
  const up = (e: PointerEvent) => {
    const p = local(e), was = pts.size; pts.delete(e.pointerId); cv.classList.remove('drag');
    if (was === 1 && moved < 8 && performance.now() - downAt < 600) {
      const id = pick(p.x, p.y);
      if (id === null) { closeCard(); } else tap(id);
    }
    if (pts.size < 2) pinch0 = 0;
  };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('pointerleave', () => { if (hover !== -99) { hover = -99; kick(); } });
  function zoomAt(sx: number, sy: number, f: number, instant = false) {
    const k = Math.min(3, Math.max(0.2, camT.k * f)), ff = k / camT.k;
    camT.x = (camT.x - (sx - W / 2)) * ff + (sx - W / 2); camT.y = (camT.y - (sy - H / 2)) * ff + (sy - H / 2); camT.k = k;
    if (instant) Object.assign(cam, camT);
    kick();
  }
  cv.addEventListener('wheel', (e) => { e.preventDefault(); const p = local(e); zoomAt(p.x, p.y, Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
  zi.onclick = () => zoomAt(W / 2, H / 2, 1.3); zo.onclick = () => zoomAt(W / 2, H / 2, 1 / 1.3); zf.onclick = () => { closeCard(); fit(); kick(); };

  function tap(id: number) {
    const v = vs.get(id); if (!v) return;
    if (id <= -100) { open.has(id) ? open.delete(id) : open.add(id); layout(); sel = id; closeCard(false); setTimeout(() => { fit(); kick(); }, 60); kick(); return; }
    if (id <= 0) {
      // The root opens/closes every branch; a branch hub opens/closes all its leaves' sub-branches.
      if (id === 0) { if (open.size) open.clear(); else nodes.forEach((n) => open.add(n.id)); }
      else { const kids = v.kids.filter((k) => k <= -100 || nodes.some((n) => n.parent === k)); const all = kids.every((k) => open.has(k)); kids.forEach((k) => (all ? open.delete(k) : open.add(k))); }
      layout(); sel = id; closeCard(false); setTimeout(() => { fit(); kick(); }, 60); kick(); return;
    }
    if (v.kids.length) { open.has(id) ? open.delete(id) : open.add(id); layout(); }
    sel = id; showCard(v.n!); focus(v); kick();
  }

  /* ---------- the card: source, edit, tasks ---------- */
  function closeCard(clear = true) { card.classList.remove('on'); if (clear) sel = 0; kick(); }
  function showCard(n: MNode, edit = false) {
    card.replaceChildren();
    const x = h('button', 'mx', '×'); x.setAttribute('aria-label', t.cancel); x.onclick = () => closeCard();
    const col = COLOR[n.kind];
    const chip = h('span', 'mchip', `${ICON[n.kind]} ${t.one[n.kind]}`); chip.style.color = col; chip.style.boxShadow = `inset 0 0 0 1px ${col}55`;
    card.append(x, chip);
    if (edit) { card.append(editor(n)); card.classList.add('on'); return; }
    card.append(h('h4', '', n.label));
    if (n.detail) {
      const p = h('p', '', n.detail);
      if (/^https?:\/\//.test(n.detail)) { p.textContent = ''; const a = h('a', 'lnk', n.detail.replace(/^https?:\/\//, '')) as HTMLAnchorElement; a.href = n.detail; a.target = '_blank'; a.rel = 'noopener'; p.append(a); }
      card.append(p);
    }
    const par = n.parent ? nodes.find((x) => x.id === n.parent) : null;
    const rel = n.links.map((l) => nodes.find((x) => x.id === l)).filter(Boolean) as MNode[];
    if (par || rel.length) {
      const p = h('p', 'msrc');
      if (par) { p.append(`${t.parent}: `); const b = h('button', '', par.label); b.onclick = () => jump(par.id); p.append(b); }
      if (rel.length) { if (par) p.append(' · '); p.append(`${t.links}: `); rel.forEach((r, i) => { if (i) p.append(', '); const b = h('button', '', r.label); b.onclick = () => jump(r.id); p.append(b); }); }
      card.append(p);
    }
    const src = h('p', 'msrc');
    if (n.chat && chats[n.chat]) { src.append(`${t.from}: ${t.fromChat} `); const b = h('button', '', `«${chats[n.chat]}»`); b.onclick = () => o.openChat(n.chat!); src.append(b); }
    else src.append(`${t.from}: ${n.src === 'you' ? t.you : 'Vax'}`);
    if (n.at) src.append(` · ${new Date(n.at.replace(' ', 'T') + 'Z').toLocaleDateString(o.lang === 'ua' ? 'uk' : o.lang)}`);
    card.append(src);
    // Tasks straight from the node: two ready ones and your own.
    card.append(h('h5', '', t.tasks));
    const qs = h('div', 'mqs');
    const ctxLine = [n.detail && !/^https?:/.test(n.detail) ? n.detail : '', par ? `${t.parent}: ${par.label}` : ''].filter(Boolean).join('. ');
    const run = (text: string) => { o.task(text + (ctxLine ? `\n${t.ctx}: ${ctxLine}` : ''), n.chat, n.project ?? (par?.kind === 'project' ? par.project : null)); };
    for (const tpl of (t.q[n.kind] as string[]) || []) { const b = h('button', '', '→ ' + tpl.replace('{l}', n.label)); b.onclick = () => run(tpl.replace('{l}', n.label)); qs.append(b); }
    card.append(qs);
    const own = h('form', 'mown'); const oi = h('input') as HTMLInputElement; oi.placeholder = t.own; oi.setAttribute('aria-label', t.own);
    const ob = h('button', 'mpri', t.go); own.append(oi, ob);
    own.onsubmit = (e) => { e.preventDefault(); if (oi.value.trim()) run(`${oi.value.trim()} (${t.one[n.kind]}: ${n.label})`); };
    card.append(own);
    const row = h('div', 'mbtns');
    const be = h('button', 'msec', '✎ ' + t.edit); be.onclick = () => showCard(n, true);
    const bc = h('button', 'msec', t.addChild); bc.onclick = () => showCard({ id: 0, kind: n.kind === 'project' ? 'doc' : n.kind, label: '', detail: '', parent: n.id, links: [], src: 'you', chat: null, project: n.project, at: '' }, true);
    if (n.chat) { const bo = h('button', 'msec', t.open); bo.onclick = () => o.openChat(n.chat!); row.append(bo); }
    row.append(be, bc);
    card.append(row);
    card.classList.add('on');
  }
  function editor(n: MNode) {
    const f = h('form');
    const l1 = h('label', '', t.label), i1 = h('input') as HTMLInputElement; i1.value = n.label; i1.maxLength = 80; i1.required = true; l1.append(i1);
    const l2 = h('label', '', t.detail), i2 = h('textarea') as HTMLTextAreaElement; i2.value = n.detail; i2.maxLength = 600; l2.append(i2);
    const l3 = h('label', '', t.kind), i3 = h('select') as HTMLSelectElement;
    for (const k of KINDS) { const op = h('option', '', `${ICON[k]} ${t.one[k]}`) as HTMLOptionElement; op.value = k; op.selected = k === n.kind; i3.append(op); }
    l3.append(i3);
    const row = h('div', 'mbtns'), sv = h('button', 'mpri', t.save), cn = h('button', 'msec', t.cancel); cn.type = 'button';
    cn.onclick = () => (n.id ? showCard(n) : closeCard());
    row.append(sv, cn);
    if (n.id) {
      const dl = h('button', 'msec mdan', t.del); dl.type = 'button';
      dl.onclick = async () => { if (!confirm(t.delQ)) return; await o.save({ op: 'del', id: n.id }); nodes = nodes.filter((x) => x.id !== n.id).map((x) => (x.parent === n.id ? { ...x, parent: n.parent } : x)); closeCard(); layout(); };
      row.append(dl);
    }
    f.append(h('h4', '', n.id ? n.label : t.add.replace('+ ', '')), l1, l2, l3, row);
    f.onsubmit = async (e) => {
      e.preventDefault(); sv.disabled = true;
      const r = await o.save({ op: n.id ? 'edit' : 'add', id: n.id || undefined, label: i1.value, detail: i2.value, kind: i3.value, parent: n.parent ?? undefined });
      sv.disabled = false;
      if (r && typeof r === 'object') {
        nodes = n.id ? nodes.map((x) => (x.id === r.id ? r : x)) : [...nodes, r];
        if (r.parent) open.add(r.parent);
        layout(); sel = r.id; showCard(r); setTimeout(() => { const v = vs.get(r.id); if (v) focus(v); }, 120);
      }
    };
    setTimeout(() => i1.focus(), 50);
    return f;
  }
  function jump(id: number) {
    // Open every branch on the way so the node is on screen (and the documents' sub-branch it sits in).
    for (const g of [-100, -101, -102]) open.add(g);
    for (let n = nodes.find((x) => x.id === id); n?.parent; n = nodes.find((x) => x.id === n!.parent)) open.add(n.parent);
    off.delete(nodes.find((x) => x.id === id)?.kind || '');
    layout(); sel = id; const n = nodes.find((x) => x.id === id); if (n) showCard(n);
    setTimeout(() => { const v = vs.get(id); if (v) focus(v, Math.max(camT.k, 1.1)); kick(); }, 80);
  }

  /* ---------- toolbar ---------- */
  function paintLegend() {
    legend.replaceChildren(...KINDS.filter((k) => nodes.some((n) => n.kind === k)).map((k) => {
      const b = h('button', off.has(k) ? 'off' : ''); const i = h('i'); i.style.color = COLOR[k];
      b.append(i, `${t.k[k]} ${nodes.filter((n) => n.kind === k).length}`); b.setAttribute('aria-pressed', String(!off.has(k)));
      b.onclick = () => { off.has(k) ? off.delete(k) : off.add(k); layout(); setTimeout(() => { fit(); kick(); }, 60); };
      return b;
    }));
  }
  let st = 0;
  search.oninput = () => {
    clearTimeout(st);
    st = window.setTimeout(() => {
      q = norm(search.value.trim());
      const found = q ? nodes.filter(match) : [];
      // Open the branches that hold the matches.
      for (const f of found) for (let n: MNode | undefined = f; n?.parent; n = nodes.find((x) => x.id === n!.parent)) open.add(n.parent);
      if (found.some((f) => f.kind === 'doc')) for (const g of [-100, -101, -102]) open.add(g);
      layout();
      msg.replaceChildren(); if (q && !found.length) msg.append(h('p', '', t.none));
      if (found.length === 1) jump(found[0].id); else setTimeout(() => { fit(); kick(); }, 80);
      kick();
    }, 160);
  };
  search.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); const f = nodes.find(match); if (q && f) jump(f.id); } if (e.key === 'Escape') { search.value = ''; search.dispatchEvent(new Event('input')); } };
  bAdd.onclick = () => showCard({ id: 0, kind: 'goal', label: '', detail: '', parent: null, links: [], src: 'you', chat: null, project: null, at: '' }, true);
  const rebuild = async () => { msg.replaceChildren(h('p', '', t.building)); await load(true); };
  bRe.onclick = rebuild; bRe2.onclick = rebuild;
  const fullT = () => { if (o.onClose && box.classList.contains('full')) { o.onClose(); return; } const on = box.classList.toggle('full'); bFull.title = on ? t.exitFull : t.full; bFull.setAttribute('aria-label', bFull.title); bFull.textContent = on ? '✕' : '⛶'; setTimeout(() => { resize(); fit(); }, 30); };
  bFull.onclick = fullT;
  if (o.full) { box.classList.add('full'); bFull.textContent = '✕'; bFull.title = t.exitFull; bFull.setAttribute('aria-label', t.exitFull); setTimeout(() => box.focus(), 30); }
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && box.classList.contains('full') && !card.classList.contains('on')) { e.stopPropagation(); e.preventDefault(); fullT(); } else if (e.key === 'Escape' && card.classList.contains('on')) { e.stopPropagation(); e.preventDefault(); closeCard(); } };
  box.addEventListener('keydown', onKey);
  box.tabIndex = -1;

  async function load(rebuild = false) {
    if (!nodes.length) msg.replaceChildren(h('p', '', t.building));
    const d = !rebuild && o.data ? o.data : await o.load(rebuild).catch(() => null);
    msg.replaceChildren();
    if (!d) return;
    nodes = d.nodes || []; chats = d.chats || {};
    if (!nodes.length) { msg.append(h('p', '', t.empty)); }
    // First look: every branch open when the tree is small, projects open always.
    if (!open.size) { const pr = nodes.filter((n) => n.kind === 'project').sort((a, b) => b.id - a.id); for (const n of nodes) if (nodes.length < 40 || (n.kind === 'project' && pr.indexOf(n) < 3)) open.add(n.id); }
    layout(); setTimeout(() => { fit(true); kick(); if (o.focus && nodes.some((n) => n.id === o.focus)) setTimeout(() => jump(o.focus!), 250); }, 30);
  }
  load();
  return () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); document.removeEventListener('visibilitychange', onVis); };
}
