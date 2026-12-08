import { describe, it, expect } from 'vitest';
import { variants } from '../../worker/mapgeo';
import { upgradeMap, mapShell, MAP_V } from '../../src/scripts/mapshell';

describe('map addresses', () => {
  it('tries shorter forms of a long address', () => {
    expect(variants('Baily Lighthouse, Howth Head, Howth, Dublin, Ireland')).toEqual([
      'Baily Lighthouse, Howth Head, Howth, Dublin, Ireland', 'Baily Lighthouse, Ireland', 'Baily Lighthouse, Dublin, Ireland']);
    expect(variants('Dublin, Ireland')).toEqual(['Dublin, Ireland']);
  });
});

describe('map pages', () => {
  it('an old v3 page loads the current app', () => {
    const old = mapShell('T', { markers: [] }, 'ru').replace(/\?v=[\d.]+/g, '?v=3.0');
    const up = upgradeMap(old);
    expect(up).toContain('app.js?v=' + MAP_V);
    expect(up).not.toContain('?v=3.0');
  });
});
