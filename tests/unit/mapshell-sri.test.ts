import { describe, it, expect } from 'vitest';
import { mapShell, upgradeMap } from '../../src/scripts/mapshell';

describe('map library: own copy, pinned by hash (10.12)', () => {
  it('new maps load maplibre from our site with integrity', () => {
    const h = mapShell('T', { places: [] }, 'ru');
    expect(h).toContain('https://vaxogroup.com/map/vendor/maplibre-gl.js?v=4.7.1" integrity="sha384-');
    expect(h).toContain('/map/vendor/maplibre-gl.css?v=4.7.1" integrity="sha384-');
    expect(h).not.toContain('unpkg.com');
  });
  it('old v3 pages pointing at unpkg are switched over', () => {
    const old = '<meta name="vaxo-map" content="3"><link rel="stylesheet" href="https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css"><script src="https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js"></script><script src="https://vaxogroup.com/map/app.js?v=3.1"></script>';
    const up = upgradeMap(old);
    expect(up).not.toContain('unpkg.com');
    expect(up).toContain('integrity="sha384-SYKAG6');
  });
});
