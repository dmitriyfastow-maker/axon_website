import { describe, it, expect } from 'vitest';
import { storageShim, withStorage } from '../../worker/appstore';

describe('app storage shim (05.12)', () => {
  it('goes first inside head, before the page scripts', () => {
    const h = withStorage('<html><head><script>localStorage.x=1</script></head></html>');
    expect(h.indexOf('vxAppLs')).toBeLessThan(h.indexOf('localStorage.x=1'));
  });
  it('cannot be broken out of by a saved value', () => {
    expect(storageShim({ a: '</script><script>alert(1)</script>' })).not.toMatch(/<\/script><script>alert/);
  });
  it('gives a working storage when the real one is denied', () => {
    const js = storageShim({ best: '7' }).replace(/^<script>|<\/script>$/g, '');
    const sent: string[] = [];
    const win: any = { parent: { postMessage: (m: any) => sent.push(m.vxAppLs) } };
    Object.defineProperty(win, 'localStorage', { get() { throw new Error('SecurityError'); }, configurable: true });
    new Function('window', 'parent', js)(win, win.parent);
    expect(win.localStorage.getItem('best')).toBe('7');
    win.localStorage.setItem('best', 9);
    expect(win.localStorage.best).toBe('9');
    win.localStorage.level = 3;
    expect(win.localStorage.getItem('level')).toBe('3');
    expect(win.localStorage.length).toBe(2);
    expect(JSON.parse(sent[sent.length - 1])).toEqual({ best: '9', level: '3' });
    expect(win.sessionStorage.getItem('x')).toBeNull();
  });
});
