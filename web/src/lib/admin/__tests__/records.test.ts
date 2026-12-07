import { cancelRecord, certificateDownloadUrl, createRecord, updateRecord, presentationChanges, setRecordPresentation, setRecordPublished, changedFields, historyChanges, parseRecordQuery, toForm, toPresentation, toRecordFilter, toRecordSearch, type RecordDetail } from '../records';

vi.mock('../../supabase', () => ({ supabase: {} }));
vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn() } }));
const mockCall = vi.fn();
vi.mock('../../functions', () => ({ callFunction: (...a: unknown[]) => mockCall(...a) }));

test('certificate link is requested with the staff session (a hidden-name PDF needs it)', async () => {
  mockCall.mockResolvedValue({ url: 'https://x/cert.pdf' });
  expect(await certificateDownloadUrl('GBR-WR-2026-KZ-000001')).toBe('https://x/cert.pdf');
  expect(mockCall).toHaveBeenCalledWith('certificate-url', { method: 'GET', query: { record_id: 'GBR-WR-2026-KZ-000001' } });
});

test('query survives a round trip through the URL and drops bad values', () => {
  const q = parseRecordQuery(new URLSearchParams('status=cancelled&published=false&country=kz&category=20000000-0000-0000-0000-000000000001&q=%20GBR-WR%20&from=2026-10-01&to=bogus&page=3&open=bf13e5cf-3192-4592-9d6a-03024d70ed33'));
  expect(q).toEqual({ status: 'cancelled', published: false, country: 'kz', category: '20000000-0000-0000-0000-000000000001', q: 'GBR-WR', from: '2026-10-01', to: '', page: 3, open: 'bf13e5cf-3192-4592-9d6a-03024d70ed33' });
  expect(toRecordSearch(q).toString()).toBe('status=cancelled&published=false&country=kz&category=20000000-0000-0000-0000-000000000001&q=GBR-WR&from=2026-10-01&page=3&open=bf13e5cf-3192-4592-9d6a-03024d70ed33');
  expect(parseRecordQuery(new URLSearchParams('status=bogus&published=maybe&page=99999999'))).toMatchObject({ status: null, published: null, page: 100000 });
  expect(toRecordFilter(parseRecordQuery(new URLSearchParams('published=false')))).toEqual({ published: false });
  expect(toRecordFilter(parseRecordQuery(new URLSearchParams('published=true')))).toEqual({ published: true });
  expect(toRecordFilter(parseRecordQuery(new URLSearchParams()))).toEqual({});
});

test('RPC filter uses an array for the status and leaves out empty keys', () => {
  expect(toRecordFilter(parseRecordQuery(new URLSearchParams('status=updated&q=Zh')))).toEqual({ status: ['updated'], q: 'Zh' });
  expect(toRecordFilter(parseRecordQuery(new URLSearchParams('')))).toEqual({});
});


const detail = (over: Partial<RecordDetail> = {}): RecordDetail => ({
  id: 'r1', recordId: 'GBR-WR-2026-KZ-000001', applicationId: 'a1', applicationNumber: 'APP-2026-000001', status: 'verified',
  statusReason: null, statusChangedAt: '2026-10-01T10:00:00Z', holderName: 'Aigerim', title: { en: 'Push-ups', ru: 'Отжимания' }, summary: {},
  recordDate: '2026-09-01', location: 'Almaty', result: '100 reps', countryCode: 'KZ', categoryName: { en: 'Sport' },
  registeredAt: '2026-10-01T10:00:00Z', certificates: [], history: [], published: true, photoPath: null, dateText: null, ...over,
});

test('changedFields sends only what differs; an emptied language stays as an empty string', () => {
  const form = toForm(detail());
  expect(changedFields(form, form)).toEqual({});
  expect(changedFields(form, { ...form, holderName: ' Aigerim N ' })).toEqual({ holder_name: 'Aigerim N' });
  expect(changedFields(form, { ...form, titleRu: '' })).toEqual({ public_title: { en: 'Push-ups', ru: '' } });
  expect(changedFields(form, { ...form, location: '' })).toEqual({ location: '' });
});

test('the summary is not on the certificate, so it is a presentation change', () => {
  expect(Object.keys(toForm(detail()))).not.toContain('summaryEn');
  const before = toPresentation(detail({ summary: { en: 'Old' } }));
  expect(before).toEqual({ photoPath: null, dateText: null, summaryEn: 'Old', summaryRu: '' });
  expect(presentationChanges(before, { ...before, summaryEn: ' Old ' })).toEqual({});
  expect(presentationChanges(before, { ...before, summaryRu: 'Новое' })).toEqual({ public_summary: { en: 'Old', ru: 'Новое' } });
  expect(presentationChanges(before, { ...before, summaryEn: '' })).toEqual({ public_summary: { en: '', ru: '' } });
});

test('history lists what each change replaced, newest first', () => {
  const d = detail({
    holderName: 'Aigerim N',
    history: [
      { changedAt: '2026-10-03T10:00:00Z', changedByName: 'Sara', snapshot: { holder_name: 'Aigerim', location: 'Almaty', status: 'verified', updated_at: 'x' } },
    ],
  });
  expect(historyChanges(d)).toEqual([{
    changedAt: '2026-10-03T10:00:00Z', changedByName: 'Sara',
    changes: [{ field: 'holder_name', before: 'Aigerim', after: 'Aigerim N' }],
  }]);
});

test('a hand-edited category or open id that is not a uuid is dropped', () => {
  const q = parseRecordQuery(new URLSearchParams('category=abc&open=xyz'));
  expect(q.category).toBe('');
  expect(q.open).toBeNull();
  const ok = parseRecordQuery(new URLSearchParams('category=20000000-0000-0000-0000-000000000001&open=bf13e5cf-3192-4592-9d6a-03024d70ed33'));
  expect(ok.category).toBe('20000000-0000-0000-0000-000000000001');
  expect(ok.open).toBe('bf13e5cf-3192-4592-9d6a-03024d70ed33');
});

test('publish and presentation go through record-manage with the exact body', async () => {
  mockCall.mockReset();
  mockCall.mockResolvedValue({});
  await setRecordPublished('r1', false, ' Because ');
  expect(mockCall).toHaveBeenCalledWith('record-manage', { body: { action: 'set_published', record: 'r1', published: false, reason: 'Because' } });
  await setRecordPresentation('r1', { photo_path: 'a.png' }, 'Photo');
  expect(mockCall).toHaveBeenCalledWith('record-manage', { body: { action: 'set_presentation', record: 'r1', changes: { photo_path: 'a.png' }, reason: 'Photo' } });
  mockCall.mockResolvedValue({ record: 'p', record_id: 'GBR', certificate_number: 'C', pdf: 'ok' });
  await createRecord({ title: { en: 'T' }, holder_name: 'H' });
  expect(mockCall).toHaveBeenCalledWith('record-manage', { body: { action: 'create', input: { title: { en: 'T' }, holder_name: 'H' } } });
});

test('presentationChanges sends only the photo and the date text that differ; an emptied one is null', () => {
  const before = { photoPath: 'a.png', dateText: '1979', summaryEn: '', summaryRu: '' };
  expect(presentationChanges(before, { ...before, dateText: ' 1979 ' })).toEqual({});
  expect(presentationChanges(before, { ...before, photoPath: 'b.png', dateText: '' })).toEqual({ photo_path: 'b.png', date_text: null });
  const none = { ...before, photoPath: null, dateText: null };
  expect(presentationChanges(none, { ...none, dateText: '2005-2017' })).toEqual({ date_text: '2005-2017' });
});

test('every successful publish, presentation, update and create asks for a site rebuild; a failed save does not', async () => {
  mockCall.mockReset();
  mockCall.mockResolvedValue({});
  const rebuilds = () => mockCall.mock.calls.filter((c) => c[0] === 'site-rebuild').length;
  await setRecordPublished('r1', true, 'Because');
  await setRecordPresentation('r1', { date_text: '1979' }, 'Date');
  await updateRecord('r1', { holder_name: 'N' }, 'Typo fix');
  await createRecord({ title: { en: 'T' }, holder_name: 'H' });
  await cancelRecord('r1', 'Fraud found');
  expect(rebuilds()).toBe(5);
  // the rebuild is asked after the save, never before it
  const names = mockCall.mock.calls.map((c) => (c[0] === 'site-rebuild' ? 'rebuild' : (c[1] as { body: { action: string } }).body.action));
  expect(names).toEqual(['set_published', 'rebuild', 'set_presentation', 'rebuild', 'update', 'rebuild', 'create', 'rebuild', 'cancel', 'rebuild']);
  const others = mockCall.mock.calls.filter((c) => c[0] !== 'site-rebuild');
  expect(others[others.length - 1][1]).toEqual({ body: { action: 'cancel', record: 'r1', reason: 'Fraud found' } });
  mockCall.mockReset();
  mockCall.mockRejectedValue(new Error('NOPE'));
  await expect(setRecordPublished('r1', true, 'Because')).rejects.toThrow('NOPE');
  expect(rebuilds()).toBe(0);
});
