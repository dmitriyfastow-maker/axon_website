// 27.11 (background test): a game whose page was «closed» still crashed on start with a syntax error. Every inline
// script of a made app is now parsed on the server (acorn, no code is run): a page that does not parse is not «done».
import { parse } from 'acorn';

/** The first syntax error in the page's inline scripts, or null when all of them parse. */
export function scriptError(html: string): string | null {
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const attrs = m[1], code = m[2];
    if (/\bsrc\s*=/.test(attrs) || /type\s*=\s*["']?(application\/(ld\+)?json|text\/(template|x-|plain))/i.test(attrs) || !code.trim()) continue;
    const module = /type\s*=\s*["']?module/i.test(attrs);
    try { parse(code, { ecmaVersion: 'latest', sourceType: module ? 'module' : 'script', allowReturnOutsideFunction: false }); }
    catch (e) { return String((e as Error).message || e).slice(0, 160); }
  }
  return null;
}
