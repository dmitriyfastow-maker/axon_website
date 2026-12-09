import { describe, it, expect } from 'vitest';
import { cleanUri, parseReports } from '../../worker/csp';

describe('CSP reports (10.12)', () => {
  it('keeps only the origin of a blocked URL, never the query', () => {
    expect(cleanUri('https://evil.example.com/x.js?token=secret')).toBe('https://evil.example.com');
    expect(cleanUri('inline')).toBe('inline');
    expect(cleanUri('data:image/png;base64,AAAA')).toBe('data');
  });
  it('reads the old report-uri format', () => {
    expect(parseReports({ 'csp-report': { 'document-uri': 'https://vaxogroup.com/ru/app/?q=1', 'effective-directive': 'script-src-elem', 'blocked-uri': 'https://cdn.x.com/a.js' } }))
      .toEqual([{ directive: 'script-src-elem', blocked: 'https://cdn.x.com', page: '/ru/app/' }]);
  });
  it('reads the Reporting API format and caps the list', () => {
    const one = { type: 'csp-violation', body: { documentURL: 'https://vaxogroup.com/', effectiveDirective: 'img-src', blockedURL: 'https://i.example/p.png' } };
    expect(parseReports(Array.from({ length: 50 }, () => one)).length).toBe(20);
  });
  it('junk gives nothing', () => { expect(parseReports(null)).toEqual([]); expect(parseReports({ x: 1 })).toEqual([]); });
});
