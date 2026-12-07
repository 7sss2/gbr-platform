import { auditChanges, formatValue, historyLink, parseAuditQuery, toAuditFilter, toAuditSearch, type AuditEntry } from '../audit';

const e = (over: Partial<AuditEntry>): AuditEntry => ({
  id: 1, createdAt: '2026-10-13T10:00:00Z', actorId: null, actorName: null, actorEmail: null, action: 'update',
  entity: 'payments', entityId: 'p1', oldValue: null, newValue: null, reason: null, ip: null, ...over,
});

test('an update shows only the fields that changed, without updated_at', () => {
  const changes = auditChanges(e({
    oldValue: { status: 'paid', amount: 15000, updated_at: 'a', meta: { a: 1 } },
    newValue: { status: 'refunded', amount: 15000, updated_at: 'b', meta: { a: 1 }, refund_reason: 'dup' },
  }));
  expect(changes).toEqual([
    { field: 'refund_reason', before: undefined, after: 'dup' },
    { field: 'status', before: 'paid', after: 'refunded' },
  ]);
});

test('inserts and action rows list their data; deletes list what was removed', () => {
  expect(auditChanges(e({ action: 'insert', newValue: { b: 2, a: 1 } }))).toEqual([
    { field: 'a', before: undefined, after: 1 }, { field: 'b', before: undefined, after: 2 },
  ]);
  expect(auditChanges(e({ action: 'delete', oldValue: { a: 1 } }))).toEqual([{ field: 'a', before: 1, after: undefined }]);
  expect(auditChanges(e({ action: 'status_change', newValue: { from: 'paid', to: 'withdrawn' } }))).toHaveLength(2);
});

test('values are printable', () => {
  expect(formatValue(undefined)).toBe('—');
  expect(formatValue(null)).toBe('—');
  expect(formatValue({ en: 'x' })).toBe('{\n  "en": "x"\n}');
  expect(formatValue(15000)).toBe('15000');
});

test('query round trip and the history link', () => {
  const q = parseAuditQuery(new URLSearchParams('entity=payments&entity_id=p1&page=2&x=1'));
  expect(q).toEqual({ entity: 'payments', entityId: 'p1', actor: '', action: '', from: '', to: '', page: 2 });
  expect(toAuditSearch(q).toString()).toBe('entity=payments&entity_id=p1&page=2');
  expect(toAuditFilter(q)).toEqual({ entity: 'payments', entity_id: 'p1' });
  expect(historyLink('applications', 'a 1')).toBe('/admin/audit?entity=applications&entity_id=a+1');
});

test('insert and delete snapshots keep updated_at; only updates drop it', () => {
  expect(auditChanges(e({ action: 'insert', newValue: { a: 1, updated_at: 't' } })).map((c) => c.field)).toEqual(['a', 'updated_at']);
  expect(auditChanges(e({ action: 'delete', oldValue: { updated_at: 't' } })).map((c) => c.field)).toEqual(['updated_at']);
});

test('hand-edited dates and huge pages are dropped or clamped', () => {
  const q = parseAuditQuery(new URLSearchParams('from=x&to=2026-10-31&page=99999999'));
  expect(q.from).toBe('');
  expect(q.to).toBe('2026-10-31');
  expect(q.page).toBe(100000);
});
