// Cloudflare Worker: serves the static site from ./dist and handles the lead form.
import { handleWorkspace } from './workspace.js';
import { pageFacts, servePage, servePartner, servePartnerJoin } from './modules.js';
import { serveReviews, serveServices } from './reviews.js';
import { handleBookGet, handleFeed, morningBookings } from './booking.js';
import { serveDoc } from './workspace.js';
import { serveImage } from './images.js';
import { checkDomains, serveOwnDomain, TARGET } from './domains.js';
import { handleLead, type LeadEnv, type LeadInput } from '../src/lib/lead.js';
import { handlePartnerApi, handleRedirect, type DB } from './partner.js';
import { handleAdminApi, handleFactorySync } from './admin.js';
import { keyEnv } from './keys.js';
import { handleChat, type AiBinding } from './chat.js';
import { draftBrief, logEvent, sweep, type Notify } from './deals.js';
import { bindReturningClient, handleRoomApi, newRoom } from './rooms.js';
import { aiFollowups, aiReply, decideOffer, learnFromChats, rescueUnanswered } from './aimanager.js';
import { configureTelegram, ensureWebhook, handleTelegram } from './telegram.js';
import { handleCollab } from './collab.js';
import { claudeHealth, configureRouter } from './router.js';
import { autopaySweep, autopayToggle } from './autopay.js';
import { hasSealKey, open as openSealed, resealAll, sealLeft, setSealKey } from './sitepay.js';
import { meteredAI } from './meter.js';
// The Claude key: a Worker secret, or the one the FOP holder pasted in /fin/ (stored encrypted), read once per isolate.
let pastedKey: string | null | undefined;
async function routerKey(env: { ANTHROPIC_API_KEY?: string; ADMIN_TOKEN?: string; LEADS?: unknown }) {
  if (env.ANTHROPIC_API_KEY) { configureRouter(env.ANTHROPIC_API_KEY); return; }
  if (!pastedKey) {
    pastedKey = null;
    try {
      const db = env.LEADS as { prepare: (q: string) => { bind: (...a: unknown[]) => { first: <T>() => Promise<T | null> } } } | undefined;
      const v = db ? await db.prepare('SELECT value FROM settings WHERE key = ?').bind('anthropic_key').first<{ value: string }>() : null;
      if (v?.value && env.ADMIN_TOKEN) pastedKey = await openSealed(env.ADMIN_TOKEN, v.value);
    } catch { pastedKey = null; }
  }
  // the test key and the owner's internal accounts (settings) — tests never use the production key
  let test: { key?: string | null; clients?: number[] } = {};
  try {
    const db = env.LEADS as { prepare: (q: string) => { bind: (...a: unknown[]) => { first: <T>() => Promise<T | null> } } } | undefined;
    const tv = db ? await db.prepare('SELECT value FROM settings WHERE key = ?').bind('anthropic_key_test').first<{ value: string }>() : null;
    const ic = db ? await db.prepare('SELECT value FROM settings WHERE key = ?').bind('internal_client_ids').first<{ value: string }>() : null;
    test = { key: (tv?.value && env.ADMIN_TOKEN ? await openSealed(env.ADMIN_TOKEN, tv.value).catch(() => null) : null) || (env as { ANTHROPIC_KEY_TEST?: string }).ANTHROPIC_KEY_TEST, clients: String(ic?.value || '').split(',').map((x) => Number(x.trim())).filter((n) => n > 0) };
  } catch { /* no test key */ }
  configureRouter(pastedKey || undefined, test);
}
import { configureMail, handleEmail, sendMail, type IncomingEmail } from './mail.js';
import { handleStt } from './stt.js';
import { geoLimits, ipTag, overAny, overLimit, tooMany } from './ratelimit.js';
import { handleFileUpload, servePreview, serveFile, type KV } from './files.js';
import { handleCabinet, type CabinetEnv } from './cabinet.js';
import { handleInvoicePublic } from './invoices.js';
import { handleStaffLogin } from './staff.js';
import { handleLevel } from './level.js';
import { handleBiz, handleCollect, snippet, tellOwner, bizReminders } from './biz.js';
import { checkout, refBiz, settle } from './sitepay.js';
import { handleDemoAi } from './demoai.js';
import { monoCheck, monoPay, monoReceiptSweep, monoWebhook } from './mono.js';
import { handleFinancePublic } from './finance.js';
import { handleIntake } from './intake.js';
import { attributeLead, clientRedirect, friendPromo, matureReferrals, SLUG_C } from './referrals.js';
import { monthlyBilling } from './billing.js';
import { handleLab, handleLabManage, labSweep } from './lab.js';
import { handleShopBuy, handleShopDownload } from './shop.js';
import { buyerRef } from './buyers.js';
import { notifyOwnerChat } from './ownerchat.js';
import { tgSafe } from './tgsafe.js';
import { gradePending, pruneBots, maybeDigest, qcSweep, summarizeClients, trackEvent, trackUx, trackView, triageLead } from './autopilot.js';

interface Env extends LeadEnv, CabinetEnv {
  CREEM_WEBHOOK_SECRET?: string;
  PADDLE_WEBHOOK_SECRET?: string;
  CREEM_API_KEY?: string;
  VAX_TASKS?: { create(o: { id?: string; params: unknown }): Promise<unknown> };
  VAX_VIDEO?: { create(o: { id?: string; params: unknown }): Promise<unknown> };
  BROWSER?: unknown;
  ASSETS: { fetch(request: Request): Promise<Response> };
  LEADS?: DB;
  ADMIN_TOKEN?: string;
  SEAL_KEY?: string;
  AI?: AiBinding;
  FILES?: KV;
  MONO_ACQ_TOKEN?: string;
  ANTHROPIC_API_KEY?: string;
  CF_SAAS_TOKEN?: string;
}

const ENV_KEYS = ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID', 'RESEND_API_KEY', 'LEAD_EMAIL_TO', 'LEAD_EMAIL_FROM'] as const;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const JOB_NAME = /=>\s*([a-zA-Z]+)\(/;
export default {
  async fetch(request: Request, env: Env, ctx?: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
    setSealKey(env.SEAL_KEY, (env as { SEAL_KEY_PREV?: string }).SEAL_KEY_PREV);
    env.AI = meteredAI(env.AI, env.LEADS); // 10.12: Workers AI under the platform day cap + ledger
    const url = new URL(request.url);
    // Decision 42: the zone-wide route also brings clients' own domains and any other name on the zone. Our two names
    // go on as usual; a client's domain gets its page; anything else passes straight through to where it pointed before.
    const own = url.hostname === 'vaxogroup.com' || url.hostname === 'www.vaxogroup.com' || url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname.endsWith('.workers.dev');
    if (!own) {
      if (url.hostname === TARGET) return new Response('Vaxo sites. Point a CNAME here from your domain: https://vaxogroup.com/app/#site\n', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      const page = env.LEADS && !url.hostname.endsWith('.vaxogroup.com') ? await serveOwnDomain(env.LEADS, url) : null;
      if (page === null) return fetch(request);
      if (page !== 'pass') return page;
    }
    // 09.12 audit: plain http:// on our own names answered 200 (no redirect) — always move to https.
    if (url.protocol === 'http:' && (url.hostname === 'vaxogroup.com' || url.hostname === 'www.vaxogroup.com')) {
      url.protocol = 'https:';
      return Response.redirect(url.toString(), 301);
    }
    if (url.hostname === 'www.vaxogroup.com') {
      url.hostname = 'vaxogroup.com';
      return Response.redirect(url.toString(), 301);
    }
    // Language codes people type by habit: /uk/… is the standard code for Ukrainian (ours is /ua/), /en/… is the English home at /.
    const lang = url.pathname.match(/^\/(uk|en)(\/.*)?$/);
    if (lang && request.method === 'GET') return Response.redirect(`${url.origin}${lang[1] === 'uk' ? '/ua' : ''}${lang[2] || '/'}${url.search}`, 301);
    // Decision 43: one place to work. The old cabinet address opens the workspace, keeping ?t= and the #part.
    const cab = url.pathname.match(/^\/(ru\/|ua\/)?me\/?$/);
    if (cab && request.method === 'GET') return Response.redirect(`${url.origin}/${cab[1] ?? ''}app/${url.search}`, 302);
    // Addresses people type by habit: /pricing opens the plans on the home page, /login and /cabinet open the workspace.
    const habit = url.pathname.match(/^\/(ru\/|ua\/)?(pricing|prices|plans|price|login|signin|sign-in|signup|register|cabinet|account|dashboard)\/?$/);
    if (habit && request.method === 'GET') {
      const to = /^pric|^plan/.test(habit[2]) ? `/${habit[1] ?? ''}${url.search}#pricing` : `/${habit[1] ?? ''}app/${url.search}${/^(login|sign|register)/.test(habit[2]) ? '#signin' : ''}`; // 04.12: «sign in» addresses open the sign-in form
      return Response.redirect(url.origin + to, 301);
    }
    // 07.12.2026: /gifts/ and /gift/ were removed — clips are made in the workspace inside the plans.
    const gifts = url.pathname.match(/^\/(ru\/|ua\/)?gifts?\/?$/);
    if (gifts && request.method === 'GET') return Response.redirect(`${url.origin}/${gifts[1] ?? ''}app/`, 301);
    // 09.12 audit: /start/ still showed the old Pro/Max/Ultra packages and a contact form (Decision 50 / workspace-first
    // replaced both). «Start free» now opens the workspace itself, where the Free plan begins at once.
    const start = url.pathname.match(/^\/(ru\/|ua\/)?start\/?$/);
    if (start && request.method === 'GET') return Response.redirect(`${url.origin}/${start[1] ?? ''}app/${url.search}`, 301);
    // More habit addresses: /faq, /contact, /help open the matching part of the home page; /sitemap.xml and /manifest.json point to the real files.
    const part = url.pathname.match(/^\/(ru\/|ua\/)?(faq|contact|contacts|help)\/?$/);
    if (part && request.method === 'GET') return Response.redirect(`${url.origin}/${part[1] ?? ''}${url.search}#${part[2] === 'faq' ? 'faq' : 'contact'}`, 301);
    if (url.pathname === '/sitemap.xml') return Response.redirect(`${url.origin}/sitemap-index.xml`, 301);
    if (url.pathname === '/manifest.json' || url.pathname === '/site.webmanifest') return Response.redirect(`${url.origin}/manifest.webmanifest`, 301);
    // Ukrainian language law (art. 27): visitors from Ukraine get the Ukrainian version by default, unless they picked a language.
    const country = (request as Request & { cf?: { country?: string } }).cf?.country;
    if (url.pathname === '/' && request.method === 'GET' && country === 'UA' && !/(?:^|;\s*)vaxo_lang=/.test(request.headers.get('Cookie') || '')) {
      return Response.redirect(new URL('/ua/' + url.search, url).toString(), 302);
    }
    const waitUntil = (p: Promise<unknown>) => (ctx ? ctx.waitUntil(p) : void p);
    configureTelegram(env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_CHAT_ID);
    configureMail(env.RESEND_API_KEY, env.LEAD_EMAIL_FROM);
    await routerKey(env);
    if (env.LEADS && url.hostname === 'vaxogroup.com') waitUntil(ensureWebhook(env.LEADS, url.origin).catch(() => {}));
    const notify: Notify = async (text) => {
      const tok = env.TELEGRAM_BOT_TOKEN?.trim();
      const chat = env.TELEGRAM_CHAT_ID?.trim();
      if (!tok || !chat) return;
      await fetch(`https://api.telegram.org/bot${tok}/sendMessage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chat, text: tgSafe(text), disable_web_page_preview: true }),
      }).catch(() => {});
    };
    const pj = url.pathname.match(/^\/s\/([a-z0-9-]{3,80})\/partner\/?$/);
    if (pj) return env.LEADS ? servePartnerJoin(env.LEADS, pj[1], request, url.origin) : json(503, { ok: false });
    const svcm = url.pathname.match(/^\/s\/([a-z0-9-]{3,80})\/services\/?$/);
    if (svcm) return env.LEADS ? serveServices(env.LEADS, svcm[1], url.origin) : json(503, { ok: false });
    const rvw = url.pathname.match(/^\/s\/([a-z0-9-]{3,80})\/reviews\/?$/);
    if (rvw) return env.LEADS ? serveReviews(env.LEADS, rvw[1], request, url.origin) : json(503, { ok: false });
    // A shared chat (20.11, like Gemini's public links): a card with the chat's title in any messenger, then the chat.
    const shc = url.pathname.match(/^\/c\/([a-f0-9]{24})\/?$/);
    if (shc && env.LEADS) {
      const row = await env.LEADS.prepare('SELECT c.title FROM ws_share s JOIN ws_chats c ON c.id = s.chat_id WHERE s.token = ? AND s.revoked = 0').bind(shc[1]).first<{ title: string }>().catch(() => null);
      const lg = /\bua\b|uk/.test(request.headers.get('Accept-Language') || '') ? 'ua' : /ru/.test(request.headers.get('Accept-Language') || '') ? 'ru' : 'en';
      const esc = (x: string) => x.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as Record<string, string>)[ch]);
      const title = esc(`Vaxo – ${row?.title || 'Vax'}`.slice(0, 110));
      const desc = esc(({ ru: 'Общедоступная ссылка на разговор с Vax. Vax делает работу за вас — попробуйте бесплатно.', ua: 'Загальнодоступне посилання на розмову з Vax. Vax робить роботу за вас — спробуйте безкоштовно.', en: 'A public link to a chat with Vax. Vax does the work for you — try it free.' } as Record<string, string>)[lg]);
      const to = `${lg === 'en' ? '' : '/' + lg}/app/#view=${shc[1]}`;
      return new Response(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><meta name="description" content="${desc}"><meta property="og:site_name" content="Vaxo"><meta property="og:title" content="${title}"><meta property="og:description" content="${desc}"><meta property="og:image" content="${url.origin}/og-${lg}.png"><meta property="og:url" content="${url.origin}/c/${shc[1]}"><meta name="twitter:card" content="summary_large_image"><meta http-equiv="refresh" content="0;url=${to}"></head><body><a href="${to}">${title}</a><script>location.replace(${JSON.stringify(to)})</script></body></html>`, { status: row ? 200 : 404, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300' } });
    }
    const pref = url.pathname.match(/^\/rp\/([0-9a-f]{8})\/?$/);
    if (pref) return env.LEADS ? servePartner(env.LEADS, pref[1], url.origin) : json(503, { ok: false });
    const r = url.pathname.match(/^\/r\/([^/]+)\/?$/);
    if (r && env.LEADS && SLUG_C.test(r[1].toLowerCase())) return clientRedirect(env.LEADS, request, r[1].toLowerCase());
    if (r) return env.LEADS ? handleRedirect(env.LEADS, request, r[1].toLowerCase()) : Response.redirect(new URL('/', url).toString(), 302);
    if (url.pathname.startsWith('/api/partner/')) {
      if (!env.LEADS) return json(503, { ok: false });
      const ppath = url.pathname.slice('/api/partner/'.length);
      const res = await handlePartnerApi(env.LEADS, request, ppath, notify, env.AI);
      // A new manager application is graded by AI right away.
      if (ppath === 'deals/apply' && res.ok) waitUntil(gradePending(env.LEADS, env.AI, notify));
      return res;
    }
    if (url.pathname === '/api/ux' && request.method === 'POST') {
      if (env.LEADS) await trackUx(env.LEADS, request).catch(() => {});
      return new Response(null, { status: 204 });
    }
    if (url.pathname === '/api/ev' && request.method === 'POST') {
      if (env.LEADS) await trackEvent(env.LEADS, request).catch(() => {});
      return new Response(null, { status: 204 });
    }
    if (url.pathname === '/api/admin' || url.pathname.startsWith('/api/admin/')) {
      if (!env.LEADS) return json(503, { ok: false });
      return handleAdminApi(env.LEADS, request, env.ADMIN_TOKEN, url.pathname.slice('/api/admin'.length).replace(/^\//, ''), notify, env.AI, !!env.MONO_ACQ_TOKEN, keyEnv(env as unknown as Record<string, unknown>));
    }
    if (url.pathname === '/api/collab') {
      if (!env.LEADS) return json(503, { ok: false });
      return handleCollab(env.LEADS, request, notify, (id) => waitUntil(aiReply(env.LEADS!, env.AI, id, notify, { greet: true }).catch((e) => console.error('[ai collab]', e))));
    }
    if (url.pathname === '/api/tg') {
      if (!env.LEADS) return json(503, { ok: false });
      return handleTelegram(env.LEADS, request, notify, (id, greet) => waitUntil(aiReply(env.LEADS!, env.AI, id, notify, { greet }).catch((e) => console.error('[ai tg]', e))), (id, choice) => decideOffer(env.LEADS!, env.AI, id, choice, notify));
    }
    const room = url.pathname.match(/^\/api\/room\/([a-f0-9]{24})$/);
    if (room) return env.LEADS ? handleRoomApi(env.LEADS, request, room[1], notify, (id) => waitUntil(aiReply(env.LEADS!, env.AI, id, notify).catch((e) => console.error('[ai reply]', e)))) : json(503, { ok: false });
    if (url.pathname === '/api/intake') return env.LEADS ? handleIntake(env.LEADS, request, notify, (id) => waitUntil(aiReply(env.LEADS!, env.AI, id, notify).catch((e) => console.error('[ai intake]', e)))) : json(503, { ok: false });
    if (url.pathname === '/api/fin') return env.LEADS ? handleFinancePublic(env.LEADS, request, env.AI, notify, env.ADMIN_TOKEN) : json(503, { ok: false });
    if (url.pathname === '/api/demo/ai') return handleDemoAi(env.AI, request, env.LEADS);
    if (/^\/api\/staff\/(code|login|key|f2|recover)$/.test(url.pathname)) return env.LEADS ? handleStaffLogin(env.LEADS, request, url.pathname.slice('/api/staff/'.length), notify, env.ADMIN_TOKEN) : json(503, { ok: false });
    // Owner app (Decision 29): one line of code on the client's site + their business in /me/.
    if (url.pathname === '/w.js') {
      const k = url.searchParams.get('k') || '';
      if (!/^[a-f0-9]{24}$/.test(k)) return new Response('', { status: 400 });
      // The AI chat bubble is added only when the owner filled in "About the business" — it needs facts to answer.
      // 04.12: a page Vax built carries its own facts (services, menu, hours, booking), so its chat works with no extra setup —
      // the home page promises an AI consultant with every business site.
      const on = env.LEADS ? await env.LEADS.prepare('SELECT id, name, about FROM biz WHERE key = ?').bind(k).first<{ id: number; name: string; about: string | null }>().catch(() => null) : null;
      // The chat bubble carries the name of the page it sits on, not the owner's first business.
      const pg = on && env.LEADS ? await pageFacts(env.LEADS, on.id, '/s/' + (url.searchParams.get('p') || '')).catch(() => null) : null;
      const chatName = on && (pg || (on.about || '').trim()) ? pg?.name || on.name : '';
      return new Response(snippet(k, url.origin, chatName), { headers: { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=600', 'Access-Control-Allow-Origin': '*' } });
    }
    if (url.pathname === '/api/factory-sync') return env.LEADS ? handleFactorySync(env.LEADS, request) : json(503, { ok: false });
    if (url.pathname.startsWith('/api/book/feed/')) return env.LEADS ? handleFeed(env.LEADS, env.ADMIN_TOKEN, url.pathname) : json(503, { ok: false });
    if (url.pathname === '/api/book') return env.LEADS ? handleBookGet(env.LEADS, url) : json(503, { ok: false });
    if (url.pathname === '/api/w') return env.LEADS ? handleCollect(env.LEADS, request, env.AI, waitUntil, env.ADMIN_TOKEN) : json(503, { ok: false });
    const spm = url.pathname.match(/^\/api\/sitepay\/(hook|go)\/(\d+_[a-f0-9]{16})$/);
    if (spm && env.LEADS) {
      const db = env.LEADS, ref = spm[2];
      if (spm[1] === 'go') {
        // A payment link the owner sent: a fresh checkout at the owner's own provider every time it is opened.
        const back = `${url.origin}/paid/?sp=${ref}`;
        const to = await checkout(db, env.ADMIN_TOKEN, ref, back, url.origin);
        return to ? Response.redirect(to, 302) : Response.redirect(back, 302);
      }
      // The provider says "something happened": we never trust the body, we ask the provider ourselves.
      const r = await settle(db, env.ADMIN_TOKEN, ref);
      if (r.fresh && r.rec) waitUntil(tellOwner(db, refBiz(ref), { name: '', contact: r.rec.who || '', message: `💳 ${r.rec.amt} ${r.rec.cur} — ${r.rec.desc}`, source: `payment · ${r.rec.prov}` }));
      if (url.searchParams.has('check')) return json(200, { ok: true, paid: r.paid, amt: r.rec?.amt, cur: r.rec?.cur, desc: r.rec?.desc });
      return json(200, { ok: true });
    }
    if (url.pathname === '/api/biz' || url.pathname.startsWith('/api/biz/')) return env.LEADS ? handleBiz(env.LEADS, request, url.pathname.slice('/api/biz'.length).replace(/^\//, ''), env.AI, notify, url.origin) : json(503, { ok: false });
    // Live voices for «Привет, VAXO» (worker/tts.ts).
    // Voice mode brain (03.12): a fast streamed spoken answer (worker/voice.ts).
    // Live mode (07.12): real-time voice + camera through Gemini Live, proxied so the key stays here (worker/live.ts).
    // Maps (08.12): addresses for map pages — cached in geo_cache, Photon → Nominatim on the server; open to the sandboxed
    // map frames (origin «null»), at most 40 addresses a call.
    if (url.pathname === '/api/csp' && env.LEADS) return (await import('./csp.js')).handleCsp(env.LEADS, request);
    if (url.pathname === '/api/geo' && env.LEADS) {
      const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
      if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
      // 09.12 security audit (X4): every call may reach Photon/Nominatim 40 times and write the cache — 30 calls a minute
      // and 600 a day per network (a map page asks once when it opens).
      if (await overAny(env.LEADS, geoLimits(await ipTag(request), 'geo'))) return tooMany(cors);
      const b = (await request.json().catch(() => null)) as { qs?: unknown } | null;
      const qs = Array.isArray(b?.qs) ? (b!.qs as unknown[]).filter((x): x is string => typeof x === 'string' && x.length < 300).slice(0, 40) : [];
      const got = qs.length ? await (await import('./mapgeo.js')).geocodeAll(env.LEADS as never, qs) : new Map();
      return new Response(JSON.stringify({ ok: true, res: Object.fromEntries(got) }), { headers: { ...cors, 'Content-Type': 'application/json' } });
    }
    if (url.pathname === '/api/geo/info' && env.LEADS) {
      const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
      if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
      if (await overAny(env.LEADS, geoLimits(await ipTag(request), 'geoinfo'))) return tooMany(cors); // X4, as above
      const b = (await request.json().catch(() => null)) as { items?: unknown; lang?: unknown } | null;
      const items = Array.isArray(b?.items) ? (b!.items as { name: string; lat: number; lng: number }[]).slice(0, 40) : [];
      const info = items.length ? await (await import('./mapgeo.js')).placeInfo(env.LEADS as never, items, typeof b?.lang === 'string' ? b.lang : 'en') : [];
      return new Response(JSON.stringify({ ok: true, info }), { headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
    }
    if (url.pathname === '/api/live' && env.LEADS) return (await import('./live.js')).handleLive(env as never, request, waitUntil);
    if (url.pathname === '/api/voice' && env.LEADS) return (await import('./voice.js')).handleVoice(env.LEADS, env.AI, request, waitUntil);
    if (url.pathname === '/api/tts' && env.LEADS) {
      const { handleTts } = await import('./tts.js');
      const { sessionClient } = await import('./cabinet.js');
      return handleTts(env.LEADS, request, env.ADMIN_TOKEN, !!(await sessionClient(env.LEADS, request).catch(() => null)), (env as { GEMINI_API_KEY?: string }).GEMINI_API_KEY, env.FILES as never, waitUntil);
    }
    if (url.pathname === '/api/ws' || url.pathname.startsWith('/api/ws/')) return env.LEADS ? handleWorkspace(env.LEADS, env.AI, request, url.pathname.slice('/api/ws'.length).replace(/^\//, ''), notify, waitUntil, { token: env.CF_SAAS_TOKEN, feed: env.ADMIN_TOKEN, wf: env.VAX_TASKS, vid: env.VAX_VIDEO }) : json(503, { ok: false });
    const pic = url.pathname.match(/^\/i\/([a-f0-9]{24})\.jpg$/);
    if (pic) return env.LEADS ? serveImage(env.LEADS, pic[1]) : json(503, { ok: false });
    const pub = url.pathname.match(/^\/p\/([0-9a-f]{12})\/?$/);
    if (pub) return env.LEADS ? serveDoc(env.LEADS, pub[1]) : json(503, { ok: false });
    const hosted = url.pathname.match(/^\/s\/([a-z0-9-]{3,60})(\/manifest\.webmanifest)?\/?$/);
    if (hosted) return env.LEADS ? servePage(env.LEADS, hosted[1], !!hosted[2]) : json(503, { ok: false });
    if (url.pathname === '/api/me' || url.pathname.startsWith('/api/me/')) return env.LEADS ? handleCabinet(env.LEADS, env, request, url.pathname.slice('/api/me'.length).replace(/^\//, ''), notify, env.AI) : json(503, { ok: false });
    const invm = url.pathname.match(/^\/api\/invoice\/([a-f0-9]{32})$/);
    if (invm) return env.LEADS ? handleInvoicePublic(env.LEADS, invm[1], !!env.MONO_ACQ_TOKEN) : json(503, { ok: false });
    const invp = url.pathname.match(/^\/api\/invoice\/([a-f0-9]{32})\/(pay|check|autopay)$/);
    if (invp && env.LEADS) {
      if (invp[2] === 'pay' && request.method === 'POST') { const pb = (await request.clone().json().catch(() => ({}))) as { auto?: boolean; start?: boolean; tz?: string; country?: string; lang?: string };
        // 28.11: no sales to Russia and sanctioned territories — several signals, never the IP alone
        { const g = await import('./geo.js'); const li = await env.LEADS.prepare('SELECT i.lead_id, l.country FROM invoices i LEFT JOIN leads l ON l.id = i.lead_id WHERE i.token = ?').bind(invp[1]).first<{ lead_id: number | null; country: string | null }>().catch(() => null);
          const v = g.saleVerdict({ ...g.signalsOf(request), past: li?.country ?? null, tz: typeof pb.tz === 'string' ? pb.tz.slice(0, 60) : null, declared: typeof pb.country === 'string' ? pb.country.slice(0, 2) : null });
          await g.recordVerdict(env.LEADS, li?.lead_id ?? null, v, 'pay');
          const L = pb.lang === 'ru' ? 0 : pb.lang === 'ua' ? 1 : 2;
          if (!v.ok) return json(451, { ok: false, error: 'region', msg: ['Оплата из этого региона недоступна: Vaxo не продаёт услуги в Россию, Беларусь и на территории под санкциями.', 'Оплата з цього регіону недоступна: Vaxo не продає послуги в Росію, Білорусь і на території під санкціями.', 'Payment from this region is not available: Vaxo does not sell to Russia, Belarus or sanctioned territories.'][L] });
          // a market whose VAT/consumer conditions are not checked yet: no sale (the free plan keeps working)
          const mk = g.marketVerdict((typeof pb.country === 'string' && pb.country) || g.signalsOf(request).ip, await g.salesOpen(env.LEADS));
          if (!mk.ok) { await g.recordVerdict(env.LEADS, li?.lead_id ?? null, mk, 'pay'); return json(451, { ok: false, error: 'market', msg: ['Оплата из вашей страны пока не открыта: мы оформляем налоговые условия. Бесплатный тариф работает полностью — напишите нам, и мы сообщим, когда откроем оплату.', 'Оплата з вашої країни поки не відкрита: ми оформлюємо податкові умови. Безкоштовний тариф працює повністю — напишіть нам, і ми повідомимо, коли відкриємо оплату.', 'Payments from your country are not open yet: we are completing the tax setup. The free plan works fully — write to us and we will tell you when payments open.'][L] }); }
          // the terms version and the autorenewal choice the person paid under (kept as evidence of consent)
          await env.LEADS.prepare(`INSERT INTO events (kind, path, country) VALUES ('consent', ?, ?)`).bind(`inv:${invp[1].slice(0, 8)}:terms:2026-11-30:auto:${pb.auto === true}:start:${pb.start === true ? 1 : 0}:lang:${String(pb.lang || '').slice(0, 2)}`, g.signalsOf(request).ip ?? null).run().catch(() => {}); }
        return monoPay(env.LEADS, env.MONO_ACQ_TOKEN, invp[1], url.origin, {}, pb.auto === true); }
      if (invp[2] === 'autopay') return autopayToggle(env.LEADS, request, invp[1], notify);
      if (invp[2] === 'check') return monoCheck(env.LEADS, env.MONO_ACQ_TOKEN, env.AI, notify, invp[1], request.url);
    }
    // 06.12: AI video clips (worker/video.ts) and paid gift video cards (/gifts/).
    { const vm = url.pathname.match(/^\/v\/([a-f0-9]{24})\.mp4$/); if (vm && env.LEADS) { const { serveVideo } = await import('./video.js'); return serveVideo(env.FILES as never, env.LEADS, vm[1], request); } }
    // Owner check of the video engine without a person's account (secret VIDEO_TEST_KEY; absent = 404). Platform pays.
    if (url.pathname === '/api/video/selftest' && env.LEADS) {
      const k = (env as { VIDEO_TEST_KEY?: string }).VIDEO_TEST_KEY;
      if (!k || request.headers.get('X-Test-Key') !== k) return new Response('Not found', { status: 404 });
      const vm = await import('./video.js');
      if (request.method === 'POST') {
        const b = (await request.json().catch(() => ({}))) as { prompt?: string; seconds?: number };
        // 10.12: the self-test clip is paid too — counted in full under the one day cap before it starts
        const g = await import('./gate.js'), est = (b.seconds === 8 ? 8 : 4) * (await vm.usdPerSec(env.LEADS));
        const vh = await g.dayHold(env.LEADS, 'gemini', 'veo selftest', est);
        if (!vh) return json(429, { ok: false, error: 'day_cap' });
        await g.settle(env.LEADS, vh, est);
        const id = await vm.newVideo(env.LEADS, { kind: 'ws', title: 'selftest', prompt: String(b.prompt || 'A cute raccoon in a green apron waves at the camera in a cozy bakery, warm light, soft music'), aspect: '9:16', seconds: b.seconds === 8 ? 8 : 4 });
        await env.VAX_VIDEO?.create({ id: 'vid-' + id, params: { id, lang: 'en' } });
        return json(200, { ok: true, id });
      }
      const v = await vm.getVideo(env.LEADS, url.searchParams.get('id') || '');
      return json(200, { ok: !!v, v: v && { status: v.status, err: v.err, op: v.op, model: v.model, usd: v.usd } });
    }
    // 07.12.2026 (Dmitry): the separate gift-cartoon page is gone; clips live only inside the plans in /app/.
    if (url.pathname.startsWith('/api/gift/')) return json(410, { ok: false, error: 'gone' });
    if (url.pathname === '/api/shop/buy') return env.LEADS ? handleShopBuy(env.LEADS, request, env.MONO_ACQ_TOKEN, notify, url.origin) : json(503, { ok: false });
    if (url.pathname === '/api/shop/dl') return env.LEADS ? handleShopDownload(env.LEADS, env.FILES, request) : json(503, { ok: false });
    if (url.pathname === '/api/level') return env.LEADS ? handleLevel(env.LEADS, request, env.AI).catch(() => json(503, { ok: false, error: 'soon' })) : json(503, { ok: false });
    if (url.pathname === '/api/lab/manage') return env.LEADS ? handleLabManage(env.LEADS, request, env.MONO_ACQ_TOKEN, notify, url.origin) : json(503, { ok: false });
    if (url.pathname === '/api/lab') return env.LEADS ? handleLab(env.LEADS, request, env.MONO_ACQ_TOKEN, notify, url.origin) : json(503, { ok: false });
    // Creem (merchant of record): signed webhooks; 503 until the secret is set (after KYB and the test key).
    if (url.pathname === '/api/creem/webhook') {
      if (!env.LEADS) return json(503, { ok: false });
      const db = env.LEADS; const { creemWebhook } = await import('./creem.js');
      const { settleInvoice } = await import('./admin.js'); const { addRenewal, clawback } = await import('./payouts.js');
      return creemWebhook(db, env.CREEM_WEBHOOK_SECRET, request, {
        settle: async (id) => { await settleInvoice(db, env.AI, notify, id, 'creem', url.origin); },
        renewal: async (leadId, usd) => { await addRenewal(db, leadId, usd); },
        clawback: async (leadId, reason, refundUsd) => { await clawback(db, leadId, reason, refundUsd); },
        notify,
      });
    }
    // Back-up MoR (owner 02.12): Paddle webhooks through the same ledger actions; 503 until PADDLE_WEBHOOK_SECRET is set.
    if (url.pathname === '/api/paddle/webhook') {
      if (!env.LEADS) return json(503, { ok: false });
      const db = env.LEADS; const { paddleWebhook } = await import('./paddle.js');
      const { settleInvoice } = await import('./admin.js'); const { addRenewal, clawback } = await import('./payouts.js');
      return paddleWebhook(db, env.PADDLE_WEBHOOK_SECRET, request, {
        settle: async (id) => { await settleInvoice(db, env.AI, notify, id, 'paddle', url.origin); },
        renewal: async (leadId, usd) => { await addRenewal(db, leadId, usd); },
        clawback: async (leadId, reason, refundUsd) => { await clawback(db, leadId, reason, refundUsd); },
        notify,
      });
    }
    if (url.pathname === '/api/mono/webhook') {
      if (!env.LEADS) return json(503, { ok: false });
      const res = await monoWebhook(env.LEADS, env.MONO_ACQ_TOKEN, env.AI, notify, request);
      waitUntil(import('./videoflow.js').then((m) => m.startPaidGifts(env.LEADS!, env.VAX_VIDEO)).catch(() => {})); // a paid gift card starts at once
      return res;
    }
    if (url.pathname === '/api/file') return env.LEADS ? handleFileUpload(env.FILES, env.LEADS, request, env.AI, waitUntil) : json(503, { ok: false });
    // Short tracked links for bios (vaxogroup.com/go/<name>): count the click, then send the person on.
    const go = url.pathname.match(/^\/go\/([a-z0-9-]{2,30})(?:\/([A-Za-z0-9_-]{1,40}))?\/?$/);
    if (go) {
      const GO: Record<string, string> = {
        vaxo: '/?utm_source=instagram_dmitriy&utm_content=linktree',
        insiders: 'https://discord.com/invite/aUgWVKhzSM',
        lab: '/lab/?utm_source=discord',
        'vaxo-yt': '/?utm_source=youtube_dmitriy',
        'vaxo-tt': '/?utm_source=tiktok_dmitriy',
        'vaxo-discord': '/?utm_source=discord&utm_content=insiders',
      };
      // Vaxo brand accounts: /go/<network>[/<video>] -> every click is tagged source_vaxo / social / network / content.
      const NET = ['ig', 'tt', 'yt', 'th', 'x', 'li', 'fb', 'dc', 'tg', 'pin'];
      if (NET.includes(go[1])) GO[go[1]] = '/?utm_source=' + go[1] + '_vaxo&utm_medium=social&utm_campaign=' + go[1] + '&utm_content=' + (go[2] || 'bio');
      const to = GO[go[1]];
      if (!to) return Response.redirect(url.origin + '/', 302);
      if (env.LEADS && !/bot|crawl|spider|preview|facebookexternalhit|curl|wget/i.test(request.headers.get('User-Agent') || ''))
        waitUntil(env.LEADS.prepare('INSERT INTO events (kind, path, country) VALUES (?, ?, ?)').bind('go', '/go/' + go[1] + (go[2] ? '/' + go[2] : ''), (request as { cf?: { country?: string } }).cf?.country ?? null).run().catch(() => {}));
      return Response.redirect(to.startsWith('http') ? to : url.origin + to, 302);
    }
    const file = url.pathname.match(/^\/f\/([a-f0-9]{20})(?:\/|$)/);
    if (file) return serveFile(env.FILES, file[1]);
    const prev = url.pathname.match(/^\/p\/([a-f0-9]{20})\/?$/);
    if (prev) return servePreview(env.FILES, prev[1]);
    if (url.pathname === '/api/stt') {
      // 09.12 security audit (X5): Whisper runs (up to two per call) were open without any limit. Now per account when
      // signed in, else per network: final clips 300/h (account) or 60/h (guest); live partial previews (every 1.5 s while
      // speaking) 2400/h or 600/h — over it a partial just returns no text, and the final pass still works.
      const partial = url.searchParams.get('partial') === '1';
      if (env.LEADS && request.method === 'POST') {
        const { sessionClient } = await import('./cabinet.js');
        const who = await sessionClient(env.LEADS, request).catch(() => null);
        const key = `stt${partial ? 'p' : ''}:${who ? 'c' + who.id : await ipTag(request)}`;
        if (await overLimit(env.LEADS, key, partial ? (who ? 2400 : 600) : (who ? 300 : 60), 60)) return partial ? json(200, { ok: true, text: '' }) : json(429, { ok: false, error: 'limit' });
      }
      return handleStt(env.AI, request, url.searchParams.get('lang') || '', url.searchParams.get('hint') || '', partial);
    }
    if (url.pathname === '/api/chat') return handleChat(env, request, ctx ? (p) => ctx.waitUntil(p) : undefined);
    if (url.pathname === '/api/lead') {
      if (request.method !== 'POST') return json(405, { ok: false });
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return json(400, { ok: false });
      }
      const leadEnv: LeadEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, env[k]?.trim() || undefined]));
      const db = env.LEADS;
      // 09.12 security audit (X3): each request sends a Telegram ping, an e-mail and starts AI replies — 10 an hour and
      // 30 a day per network.
      if (db && await overAny(db, [[`lead:h:${await ipTag(request)}`, 10, 60], [`lead:d:${await ipTag(request)}`, 30, 24 * 60]])) return json(429, { ok: false, error: 'wait' });
      const country = (request as { cf?: { country?: string } }).cf?.country ?? null;
      const page = request.headers.get('Referer');
      const roomToken = newRoom();
      const save = db
        ? async (l: LeadInput) => {
            // 09.12 security audit (X9): «promo» comes from the browser. Only a real friend code is kept; the «FRIEND»
            // mode itself is set below by the server, from a friend link, and can no longer be sent by hand.
            if (l.promo) l.promo = (await friendPromo(db, l.promo)) ?? undefined;
            const res = (await db
              .prepare('INSERT INTO leads (mode, name, contact, interest, message, lang, ref, country, page, room, promo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
              .bind(l.mode, l.name, l.contact, l.interest, l.message, l.lang, l.ref ?? null, country, page, roomToken, l.promo ?? null)
              .run()) as { meta?: { last_row_id?: number } };
            const id = res?.meta?.last_row_id;
            // A plan button on the site writes "[PLAN care 6] ...": the chosen plan and period (1, 3, 6 or 12 months); the invoice goes out at once.
            const pm = /^\[PLAN (lite|personal|care|growth|pro)(?: (1|3|6|12))?\]/.exec(l.message || '');
            if (id && pm) await db.prepare('UPDATE leads SET plan = ? WHERE id = ?').bind(pm[1], id).run().catch(() => {});
            if (id && pm?.[2] && pm[2] !== '1') await db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(`period_${id}`, pm[2]).run().catch(() => {});
            // Lifetime partner attribution by e-mail: a returning buyer keeps the partner they first came by.
            if (id) {
              const lr = await buyerRef(db, l.contact, l.ref ?? null);
              if (lr && lr !== (l.ref ?? null)) { l.ref = lr; await db.prepare('UPDATE leads SET ref = ? WHERE id = ?').bind(lr, id).run(); }
            }
            // Where the visitor first came from (scripts/track.ts sends it in a header).
            const src = (request.headers.get('X-Vx-Src') || '').slice(0, 80);
            if (id && src) await db.prepare('UPDATE leads SET source = ? WHERE id = ?').bind(src, id).run();
            // A client from a partner's "for friends" link gets the friends mode.
            // Who invited them (client or partner link): first link wins, the friend gets 2 free months.
            if (id && l.ref) await attributeLead(db, id, l.ref, request.headers.get('CF-Connecting-IP'), notify);
            if (id && l.ref && !l.promo) {
              const fl = await db.prepare('SELECT friend FROM links WHERE slug = ?').bind(l.ref).first<{ friend: number }>();
              if (fl?.friend) await db.prepare(`UPDATE leads SET promo = 'FRIEND' WHERE id = ?`).bind(id).run();
            }
            // Background: an AI client profile for the closer and the first line of the lead's history.
            if (id) waitUntil((async () => {
              await logEvent(db, id, 'system', 'note', 'Request received from the site');
              await bindReturningClient(db, id, l.contact, notify);
              // Vax greets first (the client is looking at the chat right now), then the brief and triage.
              // Gift waitlist: Vax talks to them, but it is not a sales lead for managers.
              if (l.interest?.startsWith('gift-') && l.interest !== 'gift-business') {
                await db.prepare(`UPDATE leads SET status = 'gift' WHERE id = ?`).bind(id).run();
                await aiReply(db, env.AI, id, notify, { greet: true });
                return;
              }
              await aiReply(db, env.AI, id, notify, { greet: true });
              await draftBrief(db, env.AI, id);
              await triageLead(db, env.AI, id, notify);
            })().catch((e) => console.error('[lead bg]', e)));
          }
        : undefined;
      const { status, body: out } = await handleLead(body, leadEnv, fetch, Date.now(), save);
      // The client gets a link to their private project chat right away.
      return json(status, status === 200 && db ? { ...(out as object), room: roomToken } : out);
    }
    // Anonymous page-view analytics for public pages (no cookies, no IP).
    // Only pages that exist count: scanners probing /wordpress/, /cms/ and the like got 404 and inflated the numbers (01.11).
    // Language by browser (Accept-Language) on a first visit to an unprefixed page; any other language gets clean EN.
    // Skipped when the person came from our own site (they chose a language) or when it is not a plain page request.
    if (request.method === 'GET' && ['/', '/app/', '/examples/', '/how/', '/partners/', '/shop/', '/start/', '/about/'].includes(url.pathname)) {
      const al = (request.headers.get('Accept-Language') || '').toLowerCase();
      const first = al.split(',')[0].trim().slice(0, 2);
      const ours = (request.headers.get('Referer') || '').includes(url.host);
      const target = first === 'uk' ? '/ua' : first === 'ru' ? '/ru' : '';
      // 06.12 audit: a language picked by hand (vaxo_lang cookie) wins over the browser language — an English choice no longer bounces back to /ru/ from a bookmark.
      const picked = (request.headers.get('Cookie') || '').match(/(?:^|;\s*)vaxo_lang=(en|ru|ua)/)?.[1];
      if (target && !picked && !ours && !/bot|crawl|spider|preview/i.test(request.headers.get('User-Agent') || ''))
        return Response.redirect(url.origin + target + url.pathname + url.search, 302);
    }
    const page = await env.ASSETS.fetch(request);
    // Only real page opens count: the service worker precaches /offline and browsers prefetch links (10.11: 7 fake "/offline" views in 3 days).
    const mode = request.headers.get('Sec-Fetch-Mode');
    const prefetch = /prefetch|prerender/i.test(request.headers.get('Sec-Purpose') || request.headers.get('Purpose') || '');
    if (page.status === 200 && env.LEADS && request.method === 'GET' && (!mode || mode === 'navigate') && !prefetch && url.pathname !== '/offline' && !/^\/(admin|room|partner|ua\/partner|ru\/partner|demo)\b/.test(url.pathname) && (url.pathname.endsWith('/') || !url.pathname.includes('.'))) {
      waitUntil(trackView(env.LEADS, request, url).catch(() => {}));
    }
    // 20.11 (found live): a missing /_astro file got the «keep for a year» header too, so a browser that asked for a new
    // file in the seconds of a deploy kept the error for a year and the workspace never started. Errors are never cached.
    if (page.status >= 400) {
      const h = new Headers(page.headers); h.set('Cache-Control', 'no-store');
      return new Response(page.body, { status: page.status, statusText: page.statusText, headers: h });
    }
    return page;
  },
  // Hourly: overdue leads go back to the pool even when nobody opens the cabinet.
  async scheduled(_event: unknown, env: Env): Promise<void> {
    setSealKey(env.SEAL_KEY, (env as { SEAL_KEY_PREV?: string }).SEAL_KEY_PREV);
    env.AI = meteredAI(env.AI, env.LEADS);
    if (env.LEADS) {
      // 10.12: move stored provider keys to SEAL_KEY; report the state hourly (settings seal_status) and alarm if the secret is gone
      const moved = await resealAll(env.LEADS, env.ADMIN_TOKEN).catch(() => -1);
      const left = await sealLeft(env.LEADS, env.ADMIN_TOKEN).catch(() => -1);
      await env.LEADS.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').bind('seal_status', JSON.stringify({ at: new Date().toISOString(), key: hasSealKey(), kid: await (await import('./sitepay.js')).sealKid(), prev: !!(env as { SEAL_KEY_PREV?: string }).SEAL_KEY_PREV, moved, oldLeft: left })).run().catch(() => {});
      // 10.12: legacy raw session tokens → hashed (sesstok.ts)
      await (await import('./sesstok.js')).hashSessions(env.LEADS).catch(() => 0);
      const mon = await import('./monitor.js');
      if (!hasSealKey()) await mon.raise(env.LEADS, 'seal_key_missing', 'critical', 'Секрет SEAL_KEY отсутствует в Cloudflare: сохранённые ключи провайдеров не расшифровать.', 'Не создавать новый SEAL_KEY вслепую: см. audit/SECURITY_FINAL_STATUS — процедура восстановления.', 'platform').catch(() => {});
      else await mon.resolve(env.LEADS, 'seal_key_missing').catch(() => {});
    }
    if (!env.LEADS) return;
    const tok = env.TELEGRAM_BOT_TOKEN?.trim();
    const chat = env.TELEGRAM_CHAT_ID?.trim();
    configureTelegram(tok, chat);
    configureMail(env.RESEND_API_KEY, env.LEAD_EMAIL_FROM);
    await routerKey(env);
    const notify: Notify = async (text) => {
      if (!tok || !chat) return;
      await fetch(`https://api.telegram.org/bot${tok}/sendMessage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text: tgSafe(text) }),
      }).catch(() => {});
    };
    // VAXO self-monitoring (01.12.2026): every job leaves a heartbeat in job_runs; the monitor checks spending, balances,
    // expiry, reconciliation, duplicates and the jobs themselves, repairs what is safe and tells the owner the rest.
    const M = await import('./monitor.js');
    let jobNo = 0;
    await M.runJob(env.LEADS!, 'cron', async () => 'tick');
    // Creem Affiliate Hub has no webhooks: hourly poll of the documented API (off until CREEM_API_KEY is set)
    if (env.CREEM_API_KEY) await M.runJob(env.LEADS!, 'creem_aff', async () => (await import('./creemaff.js')).syncCreemAffiliates(env.LEADS!, env.CREEM_API_KEY!));
    const anthropicKey = async () => { const v = (await env.LEADS!.prepare("SELECT value FROM settings WHERE key = 'anthropic_key'").first<{ value: string }>().catch(() => null))?.value; return v && env.ADMIN_TOKEN ? await (await import('./sitepay.js')).open(env.ADMIN_TOKEN, v).catch(() => null) : null; };
    await M.runJob(env.LEADS!, 'monitor', () => M.monitor(env.LEADS!, notify, new Date(), { anthropic: anthropicKey, cfToken: env.CF_SAAS_TOKEN }));
    await M.runJob(env.LEADS!, 'mail_selftest', async () => (await import('./mail.js')).mailSelfTest(env.LEADS!, notify));
    // The autopilot's hourly round: deadlines, AI grading, quality control, client summaries, the morning digest.
    for (const job of [() => import('./videoflow.js').then((m) => m.startPaidGifts(env.LEADS!, env.VAX_VIDEO)), async () => { const { geminiKey } = await import('./tts.js'); const { veoCheck } = await import('./video.js'); return veoCheck(env.LEADS!, await geminiKey(env.LEADS!, env.ADMIN_TOKEN, (env as { GEMINI_API_KEY?: string }).GEMINI_API_KEY)); }, () => checkDomains(env.LEADS!, { token: env.CF_SAAS_TOKEN }, notify), () => sweep(env.LEADS!, notify), () => gradePending(env.LEADS!, env.AI, notify), () => qcSweep(env.LEADS!, env.AI, notify), () => summarizeClients(env.LEADS!, env.AI), () => maybeDigest(env.LEADS!, env.AI, notify), () => aiFollowups(env.LEADS!, env.AI, notify), () => learnFromChats(env.LEADS!, env.AI), () => notifyOwnerChat(env.LEADS!, notify), () => monoReceiptSweep(env.LEADS!, env.MONO_ACQ_TOKEN, notify), () => labSweep(env.LEADS!, env.MONO_ACQ_TOKEN, notify), () => matureReferrals(env.LEADS!, notify), () => claudeHealth(env.LEADS!, notify), () => rescueUnanswered(env.LEADS!, env.AI, notify), () => monthlyBilling(env.LEADS!, notify), () => autopaySweep(env.LEADS!, env.MONO_ACQ_TOKEN, notify), () => morningBookings(env.LEADS!, sendMail), () => bizReminders(env.LEADS!, sendMail), () => pruneBots(env.LEADS!), () => import("./admin.js").then((m) => m.archiveOldWork(env.LEADS!)), () => import("./bgtask.js").then((m) => m.sweepBgKeys(env.LEADS!)), () => import("./gate.js").then((m) => m.sweepHolds(env.LEADS!)), () => import("./usage.js").then((m) => m.usageAlerts(env.LEADS!, notify)), () => import("./executor.js").then((m) => m.resumeQueued(env.LEADS!, m.cloudflareWorkflow(env.VAX_TASKS))), () => import("./partnerguard.js").then((m) => m.guardSweep(env.LEADS!, notify))]) {
      await M.runJob(env.LEADS!, 'job_' + (JOB_NAME.exec(String(job))?.[1] || 'n' + jobNo), job as () => Promise<unknown>); jobNo++;
    }
  },  // Letters to hello@vaxogroup.com (Cloudflare Email Routing → this worker) go into the client's project chat.
  async email(message: IncomingEmail, env: Env, ctx?: { waitUntil(p: Promise<unknown>): void }): Promise<void> {
    setSealKey(env.SEAL_KEY, (env as { SEAL_KEY_PREV?: string }).SEAL_KEY_PREV);
    env.AI = meteredAI(env.AI, env.LEADS);
    if (!env.LEADS) return;
    const tok = env.TELEGRAM_BOT_TOKEN?.trim();
    const chat = env.TELEGRAM_CHAT_ID?.trim();
    configureTelegram(tok, chat);
    configureMail(env.RESEND_API_KEY, env.LEAD_EMAIL_FROM);
    await routerKey(env);
    const notify: Notify = async (text) => {
      if (!tok || !chat) return;
      await fetch(`https://api.telegram.org/bot${tok}/sendMessage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text: tgSafe(text) }),
      }).catch(() => {});
    };
    const jobs: Promise<unknown>[] = [];
    await handleEmail(env.LEADS, message, notify, (id, greet) => jobs.push(aiReply(env.LEADS!, env.AI, id, notify, { greet }).catch((e) => console.error('[ai mail]', e))));
    if (ctx) ctx.waitUntil(Promise.all(jobs)); else await Promise.all(jobs);
  },
};

// VAX Core-4: the background Workflow (long tasks survive a closed tab).
export { VaxTask } from './bgtask.js';
export { VaxVideo } from './videowf.js';
/** One background run: the same ask() as a request, signed in with the run's one-off session. */
export async function runBackground(env: Env, p: import('./bgtask.js').BgParams): Promise<{ status: number }> {
  env.AI = meteredAI(env.AI, env.LEADS); // 10.12: background runs were the one place Workers AI went around the day cap
  await routerKey(env);
  const req = new Request(p.url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-VX-BG': p.token, 'CF-Connecting-IP': p.ip, Origin: new URL(p.url).origin }, body: JSON.stringify(p.body) });
  const pending: Promise<unknown>[] = [];
  const res = await handleWorkspace(env.LEADS!, env.AI, req, 'ask', async () => {}, (x) => { pending.push(x); }, { token: env.CF_SAAS_TOKEN, feed: env.ADMIN_TOKEN });
  await Promise.allSettled(pending);
  return { status: res.status };
}
