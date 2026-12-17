// Omnichannel, step 2: clients write to hello@vaxogroup.com (Cloudflare Email Routing → this worker's email()).
// The letter lands in the client's project chat, Vax answers there, and — once the owner turns on
// "email_replies" in the HQ — every client-visible reply also goes back to the client by email (Resend).
import PostalMime from 'postal-mime';
import type { DB } from './partner.js';
import { logEvent, type Notify } from './deals.js';
import { addMessage, newRoom } from './rooms.js';
import { settings } from './autopilot.js';

export interface IncomingEmail {
  from: string;
  to: string;
  raw: ReadableStream;
  headers: Headers;
  setReject(reason: string): void;
  forward?(to: string): Promise<unknown>;
}

let resendKey = '';
let fromAddr = '';

export function configureMail(key?: string, from?: string) {
  resendKey = key?.trim() || '';
  fromAddr = from?.trim() || '';
}

/** Drop the quoted history and signatures-of-replies so only the new text reaches the chat. */
export function freshText(body: string): string {
  const out: string[] = [];
  for (const line of body.replace(/\r\n/g, '\n').split('\n')) {
    if (/^\s*>/.test(line)) continue;
    if (/^On .{4,200} wrote:\s*$/.test(line) || /^-{2,}\s*Original Message/i.test(line) || /^(From|От|Від):\s/.test(line)) break;
    if (/^\d{1,2}[./]\d{1,2}[./]\d{2,4}.{0,80}(wrote|пишет|написал|пише|написав):\s*$/i.test(line)) break;
    out.push(line);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

const AUTO = /^(mailer-daemon|postmaster|no-?reply|do-?not-?reply|bounce)/i;

/** 09.12 security audit (X6): before, any «spf=pass» or «dkim=pass» anywhere in the headers made a letter trusted — and
 *  a sender can write such a header into their own letter, or DKIM-sign it with their own domain. Now only the TOP
 *  result block counts (Headers.get joins repeated headers in order; our receiving server, Cloudflare, adds its block on
 *  top, so a block written by the sender is always below it), only when that block was written by Cloudflare, and only a
 *  pass that is tied to the sender's own domain: dmarc=pass with header.from, dkim=pass with header.d/header.i, or
 *  spf=pass with smtp.mailfrom of that domain (or its parent / sub-domain). */
export function senderVerified(from: string, ...results: string[]): boolean {
  const dom = (from.split('@')[1] || '').trim().toLowerCase();
  if (!dom) return false;
  const same = (v: string) => {
    const d = v.trim().toLowerCase().replace(/^.*@/, '').replace(/[>;,\s].*$/, '');
    return !!d && (d === dom || dom.endsWith('.' + d) || d.endsWith('.' + dom));
  };
  for (const all of results) {
    if (!all) continue;
    // Comments «(…)» may hold anything, the sender's words included — drop them first.
    const plain = all.replace(/\([^()]*\)/g, ' ');
    const top = plain.split(/,\s*(?=(?:i=\d+\s*;\s*)?[a-z0-9.-]+\.[a-z]{2,}\s*;)/i)[0] || '';
    const parts = top.split(';').map((x) => x.trim()).filter(Boolean);
    if (/^i=\d+$/i.test(parts[0] || '')) parts.shift();
    if (!/(^|\.)cloudflare\.(net|com)$/i.test(parts[0] || '')) continue;
    for (const r of parts.slice(1)) {
      const m = r.match(/^(dmarc|dkim|spf)\s*=\s*pass\b(.*)$/i);
      if (!m) continue;
      const props = Object.fromEntries([...m[2].matchAll(/([a-z]+\.[a-z]+)\s*=\s*(\S+)/gi)].map((x) => [x[1].toLowerCase(), x[2]]));
      const k = m[1].toLowerCase();
      if (k === 'dmarc' && props['header.from'] && same(props['header.from'])) return true;
      if (k === 'dkim' && ((props['header.d'] && same(props['header.d'])) || (props['header.i'] && same(props['header.i'])))) return true;
      if (k === 'spf' && props['smtp.mailfrom'] && same(props['smtp.mailfrom'])) return true;
    }
    return false; // the top Cloudflare block decided: nothing tied to the sender's domain passed
  }
  return false;
}

/** 14.12: cold vendor pitches («I came across your extension…», «get more users/reviews», SEO/backlinks offers)
 *  arrived daily after the Chrome Web Store listing; Vax answered them and even promised a manager. A new letter that
 *  reads like a sales pitch TO us is kept in the HQ (archived, AI off) and never answered automatically. */
const PITCH = [
  /came across (your|the) (chrome )?(extension|app|website|site|listing|plugin)/i,
  /(promot|market|grow|boost|scal)\w* (your|the) (chrome )?(extension|app|plugin)/i,
  /chrome (web store|extension) (promotion|visibility|ranking|growth|marketing|reviews?|users?)/i,
  /(more|real|active|organic) (users|installs|downloads|reviews|ratings) (for|to) (your|vax)/i,
  /(first|more|positive) (reviews|ratings) for (your|vax)/i,
  /\b(backlinks?|guest posts?|link building|seo services?|white[- ]label|outsourc\w+ (team|agency))\b/i,
  /proven track record of \d+\+? (promoted|successful)/i,
];
export const isColdPitch = (t: string) => PITCH.filter((r) => r.test(t)).length >= 1 && !/\b(my (site|website|shop|business|project)|I need|we need|can you (make|build|create)|order|invoice|refund|password|sign in|log in)\b/i.test(t.slice(0, 600));

/** 16.12: letters the HQ does not keep (no-reply senders, auto-generated, lists) were dropped without a trace: an answer
 *  of a payment provider or a Google notice sent from noreply@ would be lost. A copy now goes to the team's Gmail (an
 *  address verified in Cloudflare Email Routing). Bounces stay out. */
export const TEAM_INBOX = 'groupvaxo@gmail.com';
/** Companies we write to ourselves (payments, stores, banks): their answer is for the team, never a client request. */
const PARTNERS = /(^|[.@])(payproglobal\.com|freemius\.com|whop\.com|digistore24\.com|clickbank\.com|hotmart\.com|copecart\.com|affonso\.io|creem\.io|fastspring\.com|2checkout\.com|verifone\.com|payoneer\.com|monobank\.ua|google\.com|anthropic\.com|cloudflare\.com|resend\.com|vodafone\.ua)$/i;
export const SELF_TEST = 'VAXO mail self-check';
const visibleFrom = (h: string) => (h.match(/<([^<>]+)>\s*$/)?.[1] || h).trim().toLowerCase();
export const logMail = (db: DB, sender: string, subject: string, result: string) =>
  Promise.resolve().then(() => db.prepare('INSERT INTO mail_log (sender, subject, result) VALUES (?, ?, ?)').bind(sender.slice(0, 200), subject.slice(0, 200), result).run()).catch(() => null);

/** Weekly: a letter from noreply@ goes to hello@; its copy must reach the team inbox. checkMail() raises an alarm if not. */
export async function mailSelfTest(db: DB, notify: Notify): Promise<string> {
  const get = async (k: string) => (await db.prepare('SELECT value FROM settings WHERE key = ?').bind(k).first<{ value: string }>().catch(() => null))?.value || '';
  const put = (k: string, v: string) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').bind(k, v).run();
  const [state, id, at] = (await get('mail_selftest')).split('|');
  const age = at ? Date.now() - Date.parse(at) : Infinity;
  if (state === 'sent' && age > 30 * 60_000) {
    const ok = await db.prepare(`SELECT id FROM mail_log WHERE subject = ? AND result = 'copied'`).bind(`${SELF_TEST} ${id}`).first().catch(() => null);
    await put('mail_selftest', `${ok ? 'ok' : 'failed'}|${id}|${at}`);
    if (!ok) await notify('⚠️ Проверка почты hello@: контрольное письмо не дошло до groupvaxo@gmail.com. Claude, проверь Email Routing и Resend.');
    return ok ? 'ok' : 'failed';
  }
  if (age < (state === 'failed' ? 1 : 7) * 86_400_000) return 'idle';
  const n = String(Date.now());
  const sent = await sendMail('hello@vaxogroup.com', `${SELF_TEST} ${n}`, 'Automatic check: a copy of this letter must reach the team inbox. No answer needed.', undefined, 'Vaxo <noreply@vaxogroup.com>');
  await put('mail_selftest', `${sent ? 'sent' : 'failed'}|${n}|${new Date().toISOString()}`);
  if (!sent) await notify('⚠️ Проверка почты hello@: контрольное письмо не отправилось (Resend).');
  return sent ? 'sent' : 'failed';
}
export async function keepCopy(message: IncomingEmail): Promise<boolean> {
  const from = message.from.trim().toLowerCase();
  if (!message.forward || !from || /^(mailer-daemon|postmaster|bounce)/i.test(from) || from === TEAM_INBOX) return false;
  return message.forward(TEAM_INBOX).then(() => true, (e) => { console.error('[mail copy]', e); return false; });
}

/** email() handler: one incoming letter → the client's project chat. onClient(leadId, greet) asks Vax to answer. */
export async function handleEmail(db: DB, message: IncomingEmail, notify: Notify, onClient: (leadId: number, greet: boolean) => void) {
  const h = (k: string) => message.headers.get(k) || '';
  const from = message.from.trim().toLowerCase();
  // Bounces, auto-replies and mailing lists never become leads (no reply loops).
  // 17.12: services send with a technical envelope address, so the visible From decides too.
  const shown = visibleFrom(h('From'));
  const subj = h('Subject').slice(0, 200);
  const partner = PARTNERS.test(shown.split('@')[1] || '') || PARTNERS.test(from.split('@')[1] || '');
  if (!from || AUTO.test(from) || AUTO.test(shown) || partner || /auto-(replied|generated)/i.test(h('Auto-Submitted')) || h('List-Id') || /bulk|junk|list/i.test(h('Precedence'))) {
    const ok = await keepCopy(message);
    await logMail(db, shown || from, subj, ok ? 'copied' : 'not copied');
    if (partner) await notify(`📨 Письмо от ${shown || from}: «${subj}». ${ok ? 'Копия в groupvaxo@gmail.com.' : '⚠️ Копия НЕ дошла до Gmail.'}`);
    else if (!ok && message.forward && from && !/^(mailer-daemon|postmaster|bounce)/i.test(from)) await notify(`⚠️ Письмо от ${shown || from} («${subj}») не удалось переслать в Gmail.`);
    return;
  }
  await logMail(db, shown || from, subj, 'hq');
  const mail = await PostalMime.parse(message.raw);
  const text = freshText(mail.text || (mail.html || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ')).slice(0, 4000);
  const subject = (mail.subject || '').trim().slice(0, 200);
  const body = [subject && !/^(re|fwd?|aw):/i.test(subject) ? subject : '', text].filter(Boolean).join('\n\n');
  // A letter is attached to an existing project only when the sender's domain vouched for it (SPF/DKIM/DMARC pass),
  // as seen by our own receiving server — see senderVerified (09.12 security audit X6).
  // 10.12: the visible From must be the same address as the envelope sender (Return-Path) that SPF/DKIM vouched for;
  // a letter «from» one person but sent by another is never trusted (Reply-To is ignored everywhere: replies go only
  // to the address stored on the project).
  const hdrFrom = String(mail.from?.address || '').trim().toLowerCase();
  const aligned = !hdrFrom || hdrFrom === from;
  const trusted = aligned && senderVerified(from, h('Authentication-Results'), h('ARC-Authentication-Results'));

  type Lead = { id: number; name: string; ai: string };
  let lead = trusted
    ? await db
        // 10.12: only a project whose address was CONFIRMED before — it was opened by a verified letter from it, or it
        // belongs to an account whose e-mail is verified and equal. An address merely typed into a form (contact, or
        // email_addr of a form/shop/gift request) never pulls a letter into that project: whoever typed someone else's
        // address must not get to read that person's letters.
        .prepare(`SELECT l.id, l.name, l.ai FROM leads l LEFT JOIN clients c ON c.id = l.client_id
          WHERE lower(l.email_addr) = ?1 AND (l.mode = 'email' OR (c.email_verified_at IS NOT NULL AND lower(c.email) = ?1))
          ORDER BY l.id DESC LIMIT 1`)
        .bind(from)
        .first<Lead>()
        .catch(() => null)
    : null;
  const pitch = !lead && isColdPitch(body);
  if (lead) {
    await db.prepare(`UPDATE leads SET updated_at = datetime('now') WHERE id = ?`).bind(lead.id).run();
  } else {
    const name = (mail.from?.name || from.split('@')[0]).slice(0, 100);
    const res = (await db
      .prepare('INSERT INTO leads (mode, name, contact, interest, message, lang, room, email_addr) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind('email', name, from, null, body.slice(0, 2000) || null, null, newRoom(), trusted ? from : null)
      .run()) as { meta?: { last_row_id?: number } };
    const id = res?.meta?.last_row_id;
    if (!id) return;
    lead = { id, name, ai: pitch ? 'off' : 'on' };
    if (pitch) {
      await db.prepare(`UPDATE leads SET ai = 'off', status = 'archived' WHERE id = ?`).bind(id).run().catch(() => null);
      await logEvent(db, id, 'system', 'note', 'Cold sales pitch to Vaxo (vendor offer) — archived, Vax does not answer');
    } else await logEvent(db, id, 'system', 'note', `Request received by email${trusted ? '' : aligned ? ' (sender not verified — replies stay in the HQ)' : ' (From differs from the real sender — not verified, replies stay in the HQ)'}`);
    if (!pitch) await notify(`🆕 #${id} ${name} (${from}) написал на почту: ${body.slice(0, 300)}`);
  }
  if (!body) return;
  const recent = await db
    .prepare(`SELECT COUNT(*) AS n FROM messages WHERE lead_id = ? AND sender = 'client' AND at > datetime('now', '-1 hour')`)
    .bind(lead.id)
    .first<{ n: number }>();
  if ((recent?.n ?? 0) >= 40) return;
  const att = mail.attachments?.length ? `\n\n[${mail.attachments.length} attachment(s) in the email — ask the client to send a link]` : '';
  await addMessage(db, lead.id, 'client', 'text', body + att);
  if (lead.ai === 'on') onClient(lead.id, false);
  else if (!pitch) await notify(`💬 #${lead.id} ${lead.name} (почта): ${body.slice(0, 300)}`);
}

/** Called for every new message in a project chat: client-visible replies go to the client's email (when enabled). */
export async function relayEmail(db: DB, leadId: number, sender: string, text: string) {
  if (!resendKey || !fromAddr || sender === 'client' || sender === 'system') return;
  const l = await db.prepare('SELECT email_addr, room FROM leads WHERE id = ?').bind(leadId).first<{ email_addr: string | null; room: string | null }>();
  if (!l?.email_addr) return;
  if ((await settings(db)).email_replies !== '1') return;
  const link = l.room ? `\n\n—\nYour project chat: https://vaxogroup.com/room/?t=${l.room}` : '';
  await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${resendKey}` },
    body: JSON.stringify({ from: fromAddr, to: [l.email_addr], subject: `Your Vaxo project #${leadId}`, text: text.slice(0, 8000) + link, html: brandHtml(text.slice(0, 8000) + link) }),
  }).catch(() => null);
}

/** Any letter from hello@vaxogroup.com (sign-in codes, notices). False when Resend is not connected yet. */
const escHtml = (t: string) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
/** Letters get the Vax avatar header and the brand look; the plain text is always sent along. */
export function brandHtml(text: string): string {
  return `<div style="background:#f6f2ea;padding:24px 12px;font-family:Arial,Helvetica,sans-serif"><div style="max-width:520px;margin:0 auto;background:#fff;border-radius:16px;overflow:hidden;border:1px solid #e8e1d3">` +
    `<div style="background:#e4a93f;padding:20px;text-align:center"><img src="https://vaxogroup.com/mascot/vax-avatar.png" width="88" height="88" alt="Vax" style="border-radius:50%;display:block;margin:0 auto 8px;border:4px solid #fff"><div style="font-size:24px;font-weight:800;letter-spacing:-0.5px;color:#17150f;font-family:Onest,Arial,Helvetica,sans-serif">VAXO<span style="color:#fff">.</span></div></div>` +
    `<div style="padding:24px;font-size:16px;line-height:1.6;color:#17150f">${escHtml(text).replace(/\n/g, '<br>')}</div>` +
    `<div style="padding:14px 24px;background:#faf7f1;color:#8a8372;font-size:12px;text-align:center">Vaxo · <a href="https://vaxogroup.com" style="color:#8a8372">vaxogroup.com</a></div></div></div>`;
}

export async function sendMail(to: string, subject: string, text: string, html?: string, sender = fromAddr): Promise<boolean> {
  if (!resendKey || !fromAddr) return false;
  html = html ?? brandHtml(text);
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${resendKey}` },
    body: JSON.stringify({ from: sender, to: [to], subject, text, html }),
  }).catch(() => null);
  return !!r?.ok;
}

export const mailReady = () => !!resendKey && !!fromAddr;
