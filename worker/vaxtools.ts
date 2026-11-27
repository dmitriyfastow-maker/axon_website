// VAX Core-3 (27.11): real Claude tool use instead of text markers for actions that change things in the owner's
// business (reviews, partner reward, partner links, partner page, full trust). Claude calls a tool with checked
// arguments; the server turns each call into the same internal action line the old markers used, so ONE path
// (workspace.ts) does the work, checks it against the permission table (autonomy.ts) and writes the undo journal.
// Free models still write the markers by hand; both roads end in the same code.

export type ToolUse = { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> };

/** Tool definitions sent to Claude. `biz` = the chat belongs to a business project. */
export function vaxTools(biz: boolean): Record<string, unknown>[] {
  const t: Record<string, unknown>[] = [{
    name: 'set_full_trust',
    description: 'Turn on full trust: the owner said they trust Vax to build and improve everything in their project on its own («доверяю», «делай как лучше», «сам решай»). Call only when they said it themselves.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
  }];
  if (!biz) return t;
  t.push(
    {
      name: 'set_review',
      description: 'Show (approve), hide or delete reviews of this business. Use the review ids from REVIEWS in the project state, or "new" for all reviews still waiting. Delete only when the owner clearly says delete.',
      input_schema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' }, maxItems: 30, description: 'Review ids like "12", or "new"' }, action: { type: 'string', enum: ['show', 'hide', 'delete'] } }, required: ['ids', 'action'], additionalProperties: false },
    },
    {
      name: 'set_partner_reward',
      description: 'Set the partner programme reward as a percent of each deal (usually 10–20).',
      input_schema: { type: 'object', properties: { percent: { type: 'integer', minimum: 1, maximum: 50 } }, required: ['percent'], additionalProperties: false },
    },
    {
      name: 'add_partner_links',
      description: 'Create personal partner links, one per partner group that fits this niche (e.g. «Постоянные клиенты», «Блогеры»). Names in the owner\'s language.',
      input_schema: { type: 'object', properties: { names: { type: 'array', items: { type: 'string', maxLength: 60 }, minItems: 1, maxItems: 6 } }, required: ['names'], additionalProperties: false },
    },
    {
      name: 'set_partner_page',
      description: 'Show or hide the public partner page /s/<site>/partner, only when the owner asks.',
      input_schema: { type: 'object', properties: { visible: { type: 'boolean' } }, required: ['visible'], additionalProperties: false },
    },
  );
  return t;
}

/** The line for the system prompt when tools are on: actions go through tools, never as markers. */
export const TOOLS_NOTE = 'ACTIONS BY TOOL: to change reviews, the partner reward, partner links, the partner page or full trust, call the matching tool (set_review, set_partner_reward, add_partner_links, set_partner_page, set_full_trust) instead of writing [[REVIEW]], [[REFRATE]], [[PARTNER]], [[PUBLIC]] or [[TRUST]] markers. The server does the action after your reply and may hold it back by the owner\'s permission table; then say in one line what you did.';

const clean = (s: unknown, n: number) => String(s ?? '').replace(/[[\]\n\r]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

/** One tool call → the internal action lines (the same shape as the old markers). Bad arguments → nothing. */
export function toMarkers(u: Pick<ToolUse, 'name' | 'input'>): string[] {
  const i = u.input || {};
  switch (u.name) {
    case 'set_full_trust': return ['[[TRUST:on]]'];
    case 'set_review': {
      const a = String(i.action || '').toLowerCase();
      if (!['show', 'hide', 'delete'].includes(a) || !Array.isArray(i.ids)) return [];
      return [...new Set((i.ids as unknown[]).map((x) => String(x).trim().toLowerCase()).filter((x) => /^(\d{1,9}|new)$/.test(x)))].slice(0, 30).map((id) => `[[REVIEW:${id} ${a}]]`);
    }
    case 'set_partner_reward': {
      const p = Math.round(Number(i.percent));
      return p >= 1 && p <= 50 ? [`[[REFRATE:${p}]]`] : [];
    }
    case 'add_partner_links':
      return Array.isArray(i.names) ? [...new Set((i.names as unknown[]).map((x) => clean(x, 60)).filter(Boolean))].slice(0, 6).map((n) => `[[PARTNER:${n}]]`) : [];
    case 'set_partner_page':
      return typeof i.visible === 'boolean' ? [`[[PUBLIC:${i.visible ? 'on' : 'off'}]]`] : [];
    default: return [];
  }
}

/** What the server tells Claude back for each call, so it can finish the reply honestly. */
export function toolResult(u: Pick<ToolUse, 'name' | 'input'>): { ok: boolean; text: string } {
  const m = toMarkers(u);
  return m.length
    ? { ok: true, text: 'Accepted. The server does it right after this reply (the owner\'s permission table may hold it back; then the reply says so). Now finish your answer in one or two lines.' }
    : { ok: false, text: 'Not done: the arguments were not valid. Do not claim it was done.' };
}
