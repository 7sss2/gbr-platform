jest.mock('../supabase', () => ({ supabase: {} }));
import { importedFrom, reportDataHref } from '../records';

describe('importedFrom', () => {
  it('names IRWR for records imported from the IRWR registry', () => expect(importedFrom('IRWR-00001')).toBe('IRWR'));
  it('is null for records registered by GBR', () => expect(importedFrom('GBR-WR-2026-KZ-000001')).toBeNull());
  it('is null for an empty id', () => expect(importedFrom('')).toBeNull());
});

describe('reportDataHref', () => {
  it('mails the operator with the record id in the subject', () => {
    const href = reportDataHref('IRWR-00042');
    expect(href.startsWith('mailto:globalbestofrecords@gmail.com?subject=')).toBe(true);
    expect(decodeURIComponent(href)).toContain('IRWR-00042');
  });

  it('encodes characters that would add headers', () => {
    const href = reportDataHref('X&cc=evil@x.com');
    expect(href).not.toContain('&cc=');
  });
});
