// Vax for Chrome, side panel. The person writes a task; Vax works on the active tab one step at a time.
// Every step: read the tab (text + numbered buttons and fields) → ask vaxogroup.com/api/ws/agent for ONE action →
// show it → do it. Anything that sends, pays, publishes, deletes or accepts waits for "Yes". Passwords, cards,
// codes and ID details are never typed (checked on the server and again here). Stop works at any moment.
const API = 'https://vaxogroup.com';
// Language (Dmitry 14.12): the browser's language by default, or the one the person picked in the header.
const SYS = (() => { const l = (navigator.language || 'en').toLowerCase(); return l.startsWith('uk') ? 'ua' : l.startsWith('ru') ? 'ru' : 'en'; })();
const L = ['en', 'ru', 'ua'].includes(localStorage.vaxLang) ? localStorage.vaxLang : SYS;
const TX = {
  en: { ph: 'What should Vax do on this page? For example: find a flight to Rome for 12 December and show me the cheapest', go: 'Start', stop: 'Stop', rules: 'Vax asks before anything important and never types passwords or card details. You can stop it at any moment.', mAuto: 'Auto', mConfirm: 'Ask before sending', mStep: 'Step by step', hAuto: 'Auto: Vax does the whole task itself and asks only before paying, buying, deleting, publishing or accepting terms. Passwords, cards and codes — only you. Stop at any moment.', hConfirm: 'Ask before sending: like Auto, plus Vax asks before every form it sends and clarifies unclear details.', hStep: 'Step by step: Vax shows each step and waits for your Yes.', signTxt: 'Sign in to Vaxo in this browser to use Vax here.', signBtn: 'Continue with Google', hello: 'Vax does tasks on websites for you: finds, fills in, opens and sets things up — step by step, and it shows every step. Sign in once and write what you need.', R: { clicked: 'clicked', typed: 'typed', scrolled: 'scrolled', opened: 'opened', selected: 'selected', hovered: 'hovered', pressed: 'pressed', 'went back': 'went back', waited: 'waited', found: 'found', 'found nothing for': 'found nothing for', answered: 'answered' }, signMail: 'Sign in with email', yes: 'Yes, do it', no: 'No', cont: 'Continue', allow: 'Allow Vax on this site', denied: 'Vax works only on sites you allow. Press Start again and allow this site.', noPage: 'Open a normal website tab (not a Chrome settings or store page) and try again.', stopped: 'Stopped.', fail: 'Something went wrong. Try again.', limit: 'Today\'s step limit is reached. It resets tomorrow.', many: 'I have done many steps. Press Continue if I should keep going.', answer: 'Write your answer below and press Start.', hist: 'Task history', back: 'Back', none: 'No tasks yet. Everything Vax does here is saved in your account.', again: 'Run again', open: 'Open in Vaxo', noLoad: 'Could not load the history. Try again.' },
  ru: { ph: 'Что сделать на этой странице? Например: найди билет в Рим на 12 декабря и покажи самый дешёвый', go: 'Начать', stop: 'Стоп', rules: 'Vax спрашивает перед всем важным и никогда не вводит пароли и данные карт. Остановить можно в любой момент.', mAuto: 'Авто', mConfirm: 'Спрашивать перед отправкой', mStep: 'Пошагово', hAuto: 'Авто: Vax сам делает всю задачу и спрашивает только перед оплатой, покупкой, удалением, публикацией и согласием с условиями. Пароли, карты и коды — только вы. Остановить можно в любой момент.', hConfirm: 'С подтверждением: как «Авто», но Vax спрашивает перед каждой отправкой формы и уточняет неясное.', hStep: 'Пошагово: Vax показывает каждый шаг и ждёт вашего «Да».', signTxt: 'Войдите в Vaxo в этом браузере, чтобы Vax работал здесь.', signBtn: 'Войти через Google', hello: 'Vax делает задачи на сайтах за вас: находит, заполняет, открывает и настраивает — по шагам и показывает каждый шаг. Войдите один раз и напишите, что нужно.', R: { clicked: 'нажал', typed: 'ввёл', scrolled: 'прокрутил', opened: 'открыл', selected: 'выбрал', hovered: 'навёл курсор', pressed: 'нажал клавишу', 'went back': 'вернулся назад', waited: 'подождал', found: 'нашёл', 'found nothing for': 'не нашёл', answered: 'ответил' }, signMail: 'Войти по email', yes: 'Да, сделать', no: 'Нет', cont: 'Продолжить', allow: 'Разрешить Vax на этом сайте', denied: 'Vax работает только на сайтах, которые вы разрешили. Нажмите «Начать» и разрешите этот сайт.', noPage: 'Откройте обычный сайт (не настройки Chrome и не магазин расширений) и попробуйте снова.', stopped: 'Остановлено.', fail: 'Что-то пошло не так. Попробуйте ещё раз.', limit: 'Лимит шагов на сегодня исчерпан. Обновится завтра.', many: 'Я сделал много шагов. Нажмите «Продолжить», если нужно дальше.', answer: 'Напишите ответ ниже и нажмите «Начать».', hist: 'История задач', back: 'Назад', none: 'Задач пока нет. Всё, что Vax сделает здесь, сохранится в вашем аккаунте.', again: 'Повторить', open: 'Открыть в Vaxo', noLoad: 'Не удалось загрузить историю. Попробуйте ещё раз.' },
  ua: { ph: 'Що зробити на цій сторінці? Наприклад: знайди квиток до Рима на 12 грудня й покажи найдешевший', go: 'Почати', stop: 'Стоп', rules: 'Vax питає перед усім важливим і ніколи не вводить паролі та дані карток. Зупинити можна будь-коли.', mAuto: 'Авто', mConfirm: 'Питати перед надсиланням', mStep: 'Покроково', hAuto: 'Авто: Vax сам виконує все завдання й питає лише перед оплатою, покупкою, видаленням, публікацією та згодою з умовами. Паролі, картки й коди — лише ви. Зупинити можна будь-коли.', hConfirm: 'З підтвердженням: як «Авто», але Vax питає перед кожним надсиланням форми й уточнює незрозуміле.', hStep: 'Покроково: Vax показує кожен крок і чекає вашого «Так».', signTxt: 'Увійдіть у Vaxo в цьому браузері, щоб Vax працював тут.', signBtn: 'Увійти через Google', hello: 'Vax виконує завдання на сайтах за вас: знаходить, заповнює, відкриває й налаштовує — крок за кроком і показує кожен крок. Увійдіть один раз і напишіть, що потрібно.', R: { clicked: 'натиснув', typed: 'ввів', scrolled: 'прокрутив', opened: 'відкрив', selected: 'обрав', hovered: 'навів курсор', pressed: 'натиснув клавішу', 'went back': 'повернувся назад', waited: 'зачекав', found: 'знайшов', 'found nothing for': 'не знайшов', answered: 'відповів' }, signMail: 'Увійти через email', yes: 'Так, зробити', no: 'Ні', cont: 'Продовжити', allow: 'Дозволити Vax на цьому сайті', denied: 'Vax працює лише на сайтах, які ви дозволили. Натисніть «Почати» й дозвольте цей сайт.', noPage: 'Відкрийте звичайний сайт (не налаштування Chrome і не магазин розширень) і спробуйте знову.', stopped: 'Зупинено.', fail: 'Щось пішло не так. Спробуйте ще раз.', limit: 'Ліміт кроків на сьогодні вичерпано. Оновиться завтра.', many: 'Я зробив багато кроків. Натисніть «Продовжити», якщо треба далі.', answer: 'Напишіть відповідь нижче й натисніть «Почати».', hist: 'Історія завдань', back: 'Назад', none: 'Завдань поки немає. Усе, що Vax зробить тут, збережеться у вашому акаунті.', again: 'Повторити', open: 'Відкрити у Vaxo', noLoad: 'Не вдалося завантажити історію. Спробуйте ще раз.' },
}[L];
const $ = (s) => document.querySelector(s);
document.querySelectorAll('[data-t]').forEach((e) => (e.textContent = TX[e.dataset.t]));
// Mode (Dmitry 14.12): Auto by default — as automatic as the law allows; money, legal and irreversible steps always ask.
let MODE = ['auto', 'confirm', 'step'].includes(localStorage.vaxMode) ? localStorage.vaxMode : 'auto';
const showMode = () => { $('#mode').value = MODE; $('#rules').textContent = TX[{ auto: 'hAuto', confirm: 'hConfirm', step: 'hStep' }[MODE]]; };
$('#mode').onchange = () => { MODE = $('#mode').value; localStorage.vaxMode = MODE; showMode(); };
showMode();
{
  const sel = $('#lang'); const auto = { en: 'Auto', ru: 'Авто', ua: 'Авто' }[SYS] + ' (' + { en: 'English', ru: 'Русский', ua: 'Українська' }[SYS] + ')';
  sel.options[0].textContent = auto; sel.value = ['en', 'ru', 'ua'].includes(localStorage.vaxLang) ? localStorage.vaxLang : '';
  sel.onchange = () => { if (sel.value) localStorage.vaxLang = sel.value; else delete localStorage.vaxLang; if (!run) location.reload(); };
}
$('#goal').placeholder = TX.ph;

const log = $('#log');
function say(text, cls = '') { const d = document.createElement('div'); d.className = 'm ' + cls; d.textContent = text; log.append(d); log.scrollTop = log.scrollHeight; return d; }
function buttons(d, list) { const r = document.createElement('div'); r.className = 'row'; for (const [t, cls, fn] of list) { const b = document.createElement('button'); b.className = cls; b.textContent = t; b.onclick = () => { r.remove(); fn(); }; r.append(b); } d.append(r); log.scrollTop = log.scrollHeight; }

let run = null; // { goal, steps, tab, n, stopped }

// 13.12: the session is read with chrome.cookies and sent as a header, so sign-in works even when Chrome
// does not attach the site's cookie to requests from the side panel (third-party cookie settings).
async function auth() {
  try { const c = await chrome.cookies.get({ url: API + '/', name: 'vaxo_me' }); return c && c.value ? { 'X-Vax-Session': c.value } : {}; } catch { return {}; }
}
async function signedIn() {
  try { const r = await fetch(API + '/api/ws', { credentials: 'include', headers: await auth() }); const d = await r.json(); return !!d.signedIn; } catch { return false; }
}
let helloEl = null;
function showSign(on) { $('#sign').hidden = !on; $('#form').hidden = on; $('#histBtn').hidden = on; if (on) showHist(false); if (on && !helloEl && !log.children.length) helloEl = say(TX.hello, 'hello'); if (!on && helloEl) { helloEl.remove(); helloEl = null; } }
let signPoll = null;
async function checkSign() { const ok = await signedIn(); showSign(!ok); if (ok && signPoll) { clearInterval(signPoll); signPoll = null; } return ok; }
(async () => { if (!(await checkSign())) signPoll = setInterval(checkSign, 2000); })();
function openSign(url) { chrome.tabs.create({ url }); if (!signPoll) signPoll = setInterval(checkSign, 2000); }
$('#signBtn').onclick = () => openSign(API + '/api/me/google');
$('#signMail').onclick = () => openSign(API + (L === 'en' ? '' : '/' + L) + '/app/#signin');
chrome.cookies.onChanged.addListener((ch) => { if (ch.cookie.name === 'vaxo_me' && /vaxogroup\.com$/.test(ch.cookie.domain)) checkSign(); });
window.addEventListener('focus', () => { if (!$('#sign').hidden) checkSign(); });

// 16.12: past tasks. The server keeps every task as a chat titled «🌐 …» (worker/agentlog.ts); the panel only reads them.
const HIST = '🌐 ';
let histSeq = 0; // a slow answer must not draw over a newer screen
function showHist(on) { histSeq++; $('#hist').hidden = !on; $('#log').hidden = on; $('#histBtn').setAttribute('aria-expanded', String(on)); }
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
async function getJson(p) { const r = await fetch(API + p, { credentials: 'include', headers: await auth() }); if (!r.ok) throw new Error(String(r.status)); return r.json(); }
async function histList() {
  showHist(true); const seq = histSeq, box = $('#hist'); box.replaceChildren(el('h2', '', TX.hist), el('p', 'mut', '…'));
  let list;
  try { const d = await getJson('/api/ws'); if (seq !== histSeq) return; if (!d.signedIn) { showSign(true); return; } list = (d.chats || []).filter((c) => String(c.title).startsWith(HIST)); } catch { if (seq === histSeq) box.lastChild.textContent = TX.noLoad; return; }
  box.lastChild.remove();
  if (!list.length) box.append(el('p', 'mut', TX.none));
  for (const c of list) { const b = el('button', 'hi', c.title.slice(HIST.length)); b.type = 'button'; b.onclick = () => histOpen(c); box.append(b); }
}
async function histOpen(c) {
  showHist(true); const seq = histSeq, box = $('#hist');
  const back = el('button', 'sec', '← ' + TX.back); back.type = 'button'; back.onclick = histList;
  box.replaceChildren(back, el('p', 'mut', '…'));
  let msgs;
  try { msgs = (await getJson('/api/ws/chat/' + c.id)).msgs || []; } catch { if (seq === histSeq) box.lastChild.textContent = TX.noLoad; return; }
  if (seq !== histSeq) return;
  box.lastChild.remove();
  for (const m of msgs) if (m.content) box.append(el('div', 'm' + (m.role === 'user' ? ' me' : ''), m.content));
  const row = el('div', 'row'), first = msgs.find((m) => m.role === 'user');
  // «Run again» only fills the field: the person checks the page and presses Start.
  if (first) { const a = el('button', 'pri', TX.again); a.type = 'button'; a.onclick = () => { showHist(false); $('#goal').value = first.content; $('#goal').focus(); }; row.append(a); }
  const o = el('button', 'sec', TX.open); o.type = 'button'; o.onclick = () => chrome.tabs.create({ url: API + (L === 'en' ? '' : '/' + L) + '/app/#chat=' + c.id }); row.append(o);
  box.append(row); box.scrollTop = 0;
}
$('#histBtn').title = TX.hist; $('#histBtn').setAttribute('aria-label', TX.hist);
$('#histBtn').onclick = () => ($('#hist').hidden ? histList() : showHist(false));

async function activeTab() { const [t] = await chrome.tabs.query({ active: true, currentWindow: true }); return t; }
const originOf = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.origin + '/*' : null; } catch { return null; } };

// Runs inside the page: numbers the buttons and fields (on-screen first), marks them with badges for the screenshot,
// returns the page text with long numbers hidden. 14.12: values, links, form kind, on/off-screen, scroll position.
function snap(mark) {
  const SECRET = /pass(word)?|парол|cc-|card|карт|cvv|cvc|iban|pin\b|otp|one.?time|sms|смс|паспорт|passport|ssn|token|secret/i;
  const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0'; };
  document.querySelectorAll('[data-vax-i]').forEach((e) => e.removeAttribute('data-vax-i'));
  document.querySelectorAll('.__vaxmark').forEach((e) => e.remove());
  const q = 'a[href],button,input:not([type=hidden]),textarea,select,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=option],[role=switch],[role=combobox],[role=textbox],[contenteditable=""],[contenteditable=true],summary,[onclick],img[alt]';
  const all = [...document.querySelectorAll(q)].filter(vis);
  const H = innerHeight, W = innerWidth;
  const inView = (e) => { const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < H && r.right > 0 && r.left < W; };
  all.sort((x, y) => (inView(y) ? 1 : 0) - (inView(x) ? 1 : 0));
  const formKind = (e) => {
    const f = e.form || e.closest('form'); if (!f) return undefined;
    if (f.getAttribute('role') === 'search' || f.closest('[role=search]') || /search|поиск|пошук/i.test(f.action + ' ' + f.id + ' ' + f.className)) return 'search';
    const ins = [...f.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=button]),textarea,select')];
    if (ins.length === 1 && /^(search|text)$/.test(ins[0].type || 'text') && /^(q|query|search|s|k|text|keyword|search_query)$/i.test(ins[0].name || '')) return 'search';
    return 'data';
  };
  const els = []; let i = 0;
  for (const e of all) {
    if (els.length >= 200) break;
    if (e.tagName === 'IMG' && e.closest('a,button')) continue;
    i++; e.setAttribute('data-vax-i', String(i));
    const field = /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName);
    let label = e.getAttribute('aria-label') || (e.labels && e.labels[0] && e.labels[0].innerText) || e.getAttribute('placeholder') || (!field && e.innerText) || e.getAttribute('title') || e.getAttribute('alt') || e.getAttribute('name') || (e.querySelector && e.querySelector('img[alt]') && e.querySelector('img[alt]').alt) || '';
    if (e.tagName === 'SELECT' && e.selectedOptions[0]) label += ' = ' + e.selectedOptions[0].text + ' (options: ' + [...e.options].slice(0, 12).map((o) => o.text.trim()).join(' | ') + ')';
    const ch = e.type === 'checkbox' || e.type === 'radio' ? e.checked : e.getAttribute('aria-checked') ? e.getAttribute('aria-checked') === 'true' : null;
    if (ch !== null) label += ch ? ' [checked]' : ' [unchecked]';
    const secret = e.type === 'password' || /cc-|one-time-code/.test(e.autocomplete || '') || (field && SECRET.test([e.name, e.id, e.autocomplete, label].join(' ')));
    const value = field && e.tagName !== 'SELECT' && !/checkbox|radio|submit|button/.test(e.type) && !secret ? e.value : e.isContentEditable ? e.innerText.slice(0, 80) : undefined;
    const view = inView(e);
    els.push({ i, tag: e.tagName.toLowerCase(), type: e.type || e.getAttribute('role') || undefined, label: label.replace(/\s+/g, ' ').trim().slice(0, 90), secret,
      form: (e.type === 'submit' || field) ? formKind(e) : undefined, value: value ? String(value).slice(0, 80) : undefined,
      href: e.tagName === 'A' ? (e.getAttribute('href') || '').slice(0, 120) : undefined, view });
    if (mark && view && i <= 120) {
      const r = e.getBoundingClientRect(); const m = document.createElement('div'); m.className = '__vaxmark'; m.textContent = i;
      m.style.cssText = `position:fixed;z-index:2147483647;left:${Math.max(0, r.left - 4)}px;top:${Math.max(0, r.top - 8)}px;background:#ffd34d;color:#000;font:bold 11px/14px Arial;padding:0 3px;border:1px solid #000;border-radius:3px;pointer-events:none`;
      document.documentElement.append(m);
    }
  }
  const text = (document.body ? document.body.innerText : '').replace(/\b(?:\d[ -]?){12,19}\b/g, '[number]').slice(0, 9000);
  const sh = document.documentElement.scrollHeight - H;
  return { url: location.href, title: document.title, text, els, scroll: sh > 0 ? Math.round((scrollY / sh) * 100) : 0, vw: W, vh: H };
}
// Runs inside the page: lines of the WHOLE page text that contain the words (the brain sees only a cut of the text).
function findText(q) {
  const words = String(q).toLowerCase().split(/\s+/).filter(Boolean);
  const lines = (document.body ? document.body.innerText : '').split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const hit = lines.filter((l) => { const x = l.toLowerCase(); return words.every((w) => x.includes(w)); }).slice(0, 12).map((l) => l.replace(/\b(?:\d[ -]?){12,19}\b/g, '[number]').slice(0, 220));
  return hit.length ? 'found: ' + hit.join(' || ') : 'found nothing for ' + q;
}
function unmark() { document.querySelectorAll('.__vaxmark').forEach((e) => e.remove()); }
// Runs inside the page: brings element i on screen and says where its centre is (for a real mouse/keyboard action).
function locate(i) {
  const e = document.querySelector('[data-vax-i="' + i + '"]');
  if (!e) return null;
  e.scrollIntoView({ block: 'center', inline: 'center' });
  const r = e.getBoundingClientRect();
  const x = r.left + Math.min(r.width / 2, 40), y = r.top + r.height / 2;
  const top = document.elementFromPoint(x, y);
  return { x, y, ok: !!top && (top === e || e.contains(top) || top.contains(e)), secret: e.type === 'password' || /cc-|one-time-code/.test(e.autocomplete || '') };
}
// Runs inside the page: actions done with the DOM (fallback when the debugger is not available, typing, select).
function act(i, t, v) {
  if (t === 'scroll') { const box = i ? document.querySelector('[data-vax-i="' + i + '"]') : null; (box || window).scrollBy(0, (v === 'up' ? -1 : 1) * innerHeight * 0.8); return 'scrolled'; }
  const e = document.querySelector('[data-vax-i="' + i + '"]');
  if (!e) return 'not found';
  e.scrollIntoView({ block: 'center' });
  if (t === 'click') { if (e.focus) e.focus(); e.click(); return 'clicked'; }
  if (t === 'focus') { if (e.focus) e.focus(); return 'focused'; }
  if (t === 'hover') { for (const n of ['pointerover', 'mouseover', 'mouseenter', 'pointermove', 'mousemove']) e.dispatchEvent(new MouseEvent(n, { bubbles: n !== 'mouseenter' })); return 'hovered'; }
  if (e.type === 'password' || /cc-|one-time-code/.test(e.autocomplete || '')) return 'refused: secret field';
  if (t === 'type') {
    if (e.isContentEditable) { e.focus(); document.execCommand('selectAll'); document.execCommand('insertText', false, v); return 'typed'; }
    const proto = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    e.focus(); Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, v);
    e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true }));
    return 'typed';
  }
  if (t === 'clear') { e.focus(); if (e.select) e.select(); else document.execCommand('selectAll'); return 'selected'; }
  if (t === 'select') {
    if (e.tagName !== 'SELECT') { e.click(); return 'clicked'; }
    const o = [...(e.options || [])].find((o) => o.value === v || o.text.trim().toLowerCase().includes(String(v).toLowerCase()));
    if (!o) return 'no such option';
    e.value = o.value; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); return 'selected ' + o.text;
  }
  return 'unknown action';
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function settled(tabId) { for (let k = 0; k < 40; k++) { const t = await chrome.tabs.get(tabId).catch(() => null); if (!t || t.status === 'complete') break; await sleep(250); } await sleep(800); }
function setBusy(on) { $('#go').disabled = on; $('#stop').hidden = !on; }
const inPage = async (func, args = []) => (await chrome.scripting.executeScript({ target: { tabId: run.tab }, func, args }))[0].result;

// 14.12: real mouse and keyboard (like a person) through Chrome's debugger: trusted clicks, keys, hover and the
// screenshot the brain looks at. Chrome shows its «Vax is debugging this browser» bar while a task runs.
const DBG = { tab: null };
async function dbgOn(tabId) {
  if (DBG.tab === tabId) return true;
  await dbgOff();
  try { await chrome.debugger.attach({ tabId }, '1.3'); DBG.tab = tabId; DBG.dialog = null; await chrome.debugger.sendCommand({ tabId }, 'Page.enable').catch(() => {}); return true; } catch { return false; }
}
async function dbgOff() { if (DBG.tab != null) { const t = DBG.tab; DBG.tab = null; try { await chrome.debugger.detach({ tabId: t }); } catch {} } }
chrome.debugger.onDetach.addListener((src) => { if (src.tabId === DBG.tab) DBG.tab = null; });
// A site's pop-up (alert / OK-Cancel / a question with a field) blocks the page: Vax sees it and answers it.
chrome.debugger.onEvent.addListener((src, method, p) => {
  if (src.tabId !== DBG.tab) return;
  if (method === 'Page.javascriptDialogOpening') DBG.dialog = { type: p.type, message: String(p.message || '').slice(0, 500) };
  if (method === 'Page.javascriptDialogClosed') DBG.dialog = null;
});
const soon = (p, ms = 1500) => Promise.race([p, sleep(ms)]); // a click that opens a pop-up does not return until it is answered
const cdp = (m, p) => chrome.debugger.sendCommand({ tabId: DBG.tab }, m, p);
async function mouse(x, y, click) {
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  if (!click) return;
  await soon(cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 }));
  await soon(cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 }));
}
const KEYS = { Enter: [13, '\r'], Tab: [9], Escape: [27], Backspace: [8], Space: [32, ' '], ArrowUp: [38], ArrowDown: [40], ArrowLeft: [37], ArrowRight: [39], PageUp: [33], PageDown: [34], Home: [36], End: [35] };
async function key(k) {
  const [code, text] = KEYS[k] || [0];
  const base = { key: k === 'Space' ? ' ' : k, code: k === 'Space' ? 'Space' : k, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code };
  await soon(cdp('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base, ...(text ? { text } : {}) }));
  await soon(cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...base }));
}
async function screenshot(vw, vh) {
  if (DBG.tab == null) return '';
  try {
    const scale = Math.min(1, 1280 / Math.max(1, vw));
    const r = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 55, clip: { x: 0, y: 0, width: vw, height: vh, scale }, captureBeyondViewport: false });
    return r && r.data ? r.data : '';
  } catch { return ''; }
}
async function tabList() { return (await chrome.tabs.query({ currentWindow: true })).filter((t) => /^https?:/.test(t.url || '')).slice(0, 8).map((t) => ({ title: t.title, url: t.url, active: t.id === run.tab })); }
// A link that opens a new tab: Vax follows it (the new tab becomes the task's tab).
chrome.tabs.onCreated.addListener((t) => { if (run && !run.stopped && t.openerTabId === run.tab) { run.tab = t.id; run.followed = true; } });

async function loop() {
  setBusy(true);
  try {
    while (run && !run.stopped) {
      if (run.n >= 40) { const d = say(TX.many, 'ask'); buttons(d, [[TX.cont, 'pri', () => { run.n = 0; loop(); }]]); break; }
      const tab = await chrome.tabs.get(run.tab).catch(() => null);
      if (!tab || !originOf(tab.url)) { say(TX.noPage, 'bad'); run = null; break; }
      if (!(await chrome.permissions.contains({ origins: [originOf(tab.url)] }))) {
        const d = say(TX.denied, 'ask'); const o = originOf(tab.url);
        buttons(d, [[TX.allow, 'pri', async () => { if (await chrome.permissions.request({ origins: [o] })) loop(); }]]);
        break;
      }
      if (run.followed) { run.followed = false; await settled(run.tab); run.steps.push({ did: 'a new tab opened', result: 'now at ' + tab.url }); }
      const live = await dbgOn(run.tab);
      const dialog = DBG.dialog;
      // While a pop-up is open the page runs no scripts: Vax sends the pop-up itself instead of the page.
      const page = dialog ? { url: tab.url, title: tab.title, text: '', els: [], scroll: 0 } : await inPage(snap, [live]);
      const shot = live && !dialog ? await screenshot(page.vw, page.vh) : '';
      if (!dialog) await inPage(unmark).catch(() => {});
      $('#site').textContent = new URL(page.url).hostname;
      const r = await fetch(API + '/api/ws/agent', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', ...(await auth()) }, body: JSON.stringify({ goal: run.goal, steps: run.steps, lang: L, mode: MODE, tabs: await tabList(), shot, dialog, ...page }) });
      const d = await r.json().catch(() => ({}));
      if (!run || run.stopped) break;
      if (r.status === 401) { showSign(true); break; }
      if (r.status === 429) { say(TX.limit, 'bad'); run = null; break; }
      if (!d.ok) { say(TX.fail, 'bad'); run = null; break; }
      const a = d.act; run.n++;
      if (a.t === 'done') { say(d.say || '✓'); run = null; break; }
      if (a.t === 'ask') { const m = say(d.say || TX.answer, 'ask'); run.waiting = true; buttons(m, [[TX.cont, 'sec', () => { run.waiting = false; loop(); }]]); break; }
      if (d.confirm) {
        const m = say((d.say ? d.say + '\n' : '') + (d.why || ''), 'ask');
        const ok = await new Promise((res) => buttons(m, [[TX.yes, 'pri', () => res(true)], [TX.no, 'sec', () => res(false)]]));
        if (!ok) { run.steps.push({ did: 'proposed ' + a.t + ' #' + a.i, result: 'the person said NO, do not do this' }); say(TX.stopped, 'did'); run.waiting = true; break; }
      } else if (d.say) say(d.say);
      const lab = a.i ? ((page.els || []).find((e) => e.i === a.i) || {}).label || '' : '';
      const step = { did: `${a.t}${lab ? ' "' + lab.slice(0, 60) + '"' : a.i ? ' #' + a.i : ''}${a.v ? ' "' + String(a.v).slice(0, 60) + '"' : ''}${a.enter ? ' +Enter' : ''}${a.url ? ' ' + a.url : ''} on ${page.url}`, result: '' };
      let result;
      if (a.t === 'go') { await chrome.tabs.update(run.tab, { url: a.url }); result = 'opened ' + a.url; }
      else if (a.t === 'back') { await chrome.tabs.goBack(run.tab).catch(() => {}); result = 'went back'; }
      else if (a.t === 'wait') { await sleep(2500); result = 'waited'; }
      else if (a.t === 'find') result = await inPage(findText, [a.v]);
      else if (a.t === 'accept' || a.t === 'dismiss') {
        try { await cdp('Page.handleJavaScriptDialog', { accept: a.t === 'accept', ...(a.v != null ? { promptText: a.v } : {}) }); DBG.dialog = null; result = a.t === 'accept' ? 'answered OK' : 'answered Cancel'; } catch { result = 'no pop-up'; }
      }
      else if ((a.t === 'click' || a.t === 'hover') && live) {
        const at = DBG.dialog ? null : await inPage(locate, [a.i]);
        if (!at) result = 'not found';
        else if (at.ok) { await mouse(at.x, at.y, a.t === 'click'); result = a.t === 'click' ? 'clicked' : 'hovered'; }
        else result = await inPage(act, [a.i, a.t, '']);
      }
      else if (a.t === 'key') {
        if (a.i) await inPage(act, [a.i, 'focus', '']);
        if (live) { await key(a.v); result = 'pressed ' + a.v; } else result = 'cannot press keys here';
      }
      else {
        result = await inPage(act, [a.i ?? 0, a.t, a.v ?? '']);
        if (a.t === 'type' && a.enter && result === 'typed' && live) { await key('Enter'); result += ' + Enter'; }
      }
      step.result = String(result); run.steps.push(step);
      say('· ' + String(result).slice(0, 160).replace(/^(clicked|typed|scrolled|opened|selected|hovered|pressed|went back|waited|found nothing for|found|answered)\b/, (w) => TX.R[w] || w), 'did');
      await settled(run.tab);
      const now = await chrome.tabs.get(run.tab).catch(() => null);
      if (now && now.url && now.url !== page.url) step.result += ' → now at ' + now.url;
    }
  } catch (e) { say(TX.fail + ' (' + (e && e.message ? e.message : e) + ')', 'bad'); run = null; }
  if (!run || run.waiting || run.stopped) await dbgOff();
  setBusy(false);
}

$('#form').onsubmit = async (ev) => {
  ev.preventDefault();
  const text = $('#goal').value.trim(); if (!text) return;
  const tab = await activeTab();
  const o = tab && originOf(tab.url);
  if (!o) { say(TX.noPage, 'bad'); return; }
  // Permission is asked right on the click (Chrome requires a click for it), only for this one site.
  const granted = await chrome.permissions.request({ origins: [o] });
  showHist(false); say(text, 'me'); $('#goal').value = '';
  if (!granted) { say(TX.denied, 'bad'); return; }
  if (run && run.waiting && !run.stopped) { run.goal += '\nThe person answered: ' + text; run.waiting = false; run.tab = tab.id; run.n = 0; }
  else run = { goal: text, steps: [], tab: tab.id, n: 0, stopped: false };
  loop();
};
$('#stop').onclick = () => { if (run) run.stopped = true; say(TX.stopped, 'did'); setBusy(false); dbgOff(); };
