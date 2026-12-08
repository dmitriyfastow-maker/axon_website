// VAXO dictation effect (30.11): recognised words appear right inside the text field, rising softly out of a champagne-gold
// glow and settling into the normal text colour. A mirror layer is laid exactly over the field (same font, padding,
// wrapping and scroll), while the field itself keeps the real value, the caret and editing. Only NEW words animate, so
// nothing flickers when the recogniser repeats what it already said; words still being guessed (interim) stay paler
// until they are confirmed. prefers-reduced-motion: no movement or blur, only a short colour fade.

type Field = HTMLInputElement | HTMLTextAreaElement;

const CSS = `
.vx-dict{position:absolute;pointer-events:none;overflow:hidden;white-space:pre-wrap;overflow-wrap:break-word;word-break:normal;color:var(--ink,#111827);z-index:1;box-sizing:border-box;border-color:transparent!important;background:transparent!important;margin:0}
.vx-dict.one{white-space:pre;overflow-wrap:normal}
.vx-dict .w{display:inline;transition:color 1.4s ease,text-shadow 1.4s ease,opacity .4s ease}
.vx-dict .w.new{animation:vxrise .55s cubic-bezier(.2,.7,.2,1) both;color:var(--accText,#8a5a00);text-shadow:0 0 .6em color-mix(in srgb,var(--acc,#e4a93f) 55%,transparent)}
.vx-dict .w.int{opacity:.62;color:var(--accText,#8a5a00)}
.vx-dicting{color:transparent!important;-webkit-text-fill-color:transparent!important;caret-color:var(--acc,#e4a93f)!important}
.vx-dicting::placeholder{color:transparent!important}
@keyframes vxrise{from{opacity:0;filter:blur(4px);transform:translateY(.35em)}60%{opacity:1;filter:blur(0)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.vx-dict .w.new{animation:none}.vx-dict .w{transition:color .3s linear,text-shadow .3s linear}}
`;

const COPY = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight', 'textAlign', 'textIndent', 'textTransform',
  'wordSpacing', 'direction', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth',
  'borderBottomWidth', 'borderLeftWidth', 'borderStyle', 'boxSizing', 'tabSize'] as const;

export type DictFx = { show: (base: string, final: string, interim?: string) => void; done: () => void };

/** Words of `s` with their trailing spaces kept, so the mirror wraps exactly like the field. */
const tokens = (s: string) => s.match(/\S+\s*|\s+/g) || [];

export function dictFx(field: Field): DictFx {
  if (!document.getElementById('vx-dict-css')) {
    const st = document.createElement('style'); st.id = 'vx-dict-css'; st.textContent = CSS; document.head.append(st);
  }
  const host = field.parentElement as HTMLElement;
  if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
  const layer = document.createElement('div');
  layer.className = 'vx-dict' + (field instanceof HTMLInputElement ? ' one' : '');
  layer.setAttribute('aria-hidden', 'true'); // the field itself carries the text for screen readers
  host.append(layer);
  layer.style.color = getComputedStyle(field).color; // the field's own text colour, read before it turns transparent
  let alive = true;

  const place = () => {
    if (!alive) return;
    const cs = getComputedStyle(field);
    for (const k of COPY) (layer.style as any)[k] = (cs as any)[k];
    layer.style.left = field.offsetLeft + 'px'; layer.style.top = field.offsetTop + 'px';
    layer.style.boxSizing = 'border-box'; // padding and border are copied, so the outer box must match exactly
    layer.style.width = field.offsetWidth + 'px'; layer.style.height = field.offsetHeight + 'px';
    layer.scrollTop = field.scrollTop; layer.scrollLeft = field.scrollLeft;
  };
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(place) : null;
  ro?.observe(field);
  const onScroll = () => { layer.scrollTop = field.scrollTop; layer.scrollLeft = field.scrollLeft; };
  field.addEventListener('scroll', onScroll);
  // The person starts typing: hand the field straight back (no mirror over real editing).
  const onKey = () => api.done();
  field.addEventListener('keydown', onKey);

  const word = (text: string, cls: string) => { const s = document.createElement('span'); s.className = 'w' + (cls ? ' ' + cls : ''); s.textContent = text; return s; };
  // After the rise, a word drops the animation (so it can never replay) and fades from gold to the text colour.
  const cool = (els: HTMLElement[]) => setTimeout(() => els.forEach((e) => { e.classList.remove('new'); }), 900);
  // Nodes stay in place once shown: re-inserting a node would restart its animation (a flicker).
  const baseNode = document.createTextNode('');
  layer.append(baseNode);
  let parts: { node: Node; text: string }[] = []; // confirmed words and the spaces between them
  let intNodes: Node[] = [];

  const api: DictFx = {
    show(base, final, interim = '') {
      if (!alive) return;
      field.classList.add('vx-dicting');
      const pre = base ? base.replace(/\s*$/, ' ') : '';
      if (baseNode.data !== pre) baseNode.data = pre;
      intNodes.forEach((n) => n.parentNode?.removeChild(n)); intNodes = [];
      const fin = tokens(final.replace(/^\s+/, ''));
      let k = 0; // keep the longest prefix that is already on screen
      while (k < parts.length && k < fin.length && parts[k].text.trim() === fin[k].trim() && !!parts[k].text.trim() === !!fin[k].trim()) {
        if (parts[k].text !== fin[k]) { parts[k].node.textContent = fin[k]; parts[k].text = fin[k]; }
        k++;
      }
      parts.slice(k).forEach((p) => p.node.parentNode?.removeChild(p.node)); parts = parts.slice(0, k);
      const fresh: HTMLElement[] = [];
      for (const tk of fin.slice(k)) {
        const node = tk.trim() ? word(tk, 'new') : document.createTextNode(tk);
        if (node instanceof HTMLElement) fresh.push(node);
        layer.append(node); parts.push({ node, text: tk });
      }
      for (const tk of tokens(interim)) { const n = tk.trim() ? word(tk, 'int') : document.createTextNode(tk); layer.append(n); intNodes.push(n); }
      if (interim && fin.length && !/\s$/.test(final)) { const sp = document.createTextNode(' '); layer.insertBefore(sp, intNodes[0]); intNodes.unshift(sp); }
      cool(fresh);
      // the newest words are always in view (a one-line field scrolls sideways, a box to its last line)
      requestAnimationFrame(() => { place(); layer.scrollTop = layer.scrollHeight; layer.scrollLeft = layer.scrollWidth; });
    },
    done() {
      if (!alive) return;
      alive = false;
      layer.querySelectorAll<HTMLElement>('.w').forEach((e) => e.classList.remove('int', 'new'));
      ro?.disconnect(); field.removeEventListener('scroll', onScroll); field.removeEventListener('keydown', onKey);
      // Let the last words settle, then reveal the real field text underneath (same position: no jump).
      setTimeout(() => { field.classList.remove('vx-dicting'); layer.remove(); }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 150 : 1100);
    },
  };
  place();
  return api;
}
