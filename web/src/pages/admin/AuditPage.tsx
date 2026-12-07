import { Button, Code, Group, Pagination, Select, Stack, Table, Text, TextInput, Title } from '@mantine/core';
import { Fragment, useEffect, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { ErrorState, Loading } from '../../components/LoadState';
import {
  AUDIT_PAGE_SIZE, auditChanges, formatValue, loadAudit, loadAuditEntities, parseAuditQuery, toAuditSearch, type AuditQuery,
} from '../../lib/admin/audit';
import { formatDate } from '../../lib/i18n';
import { usePastTheEnd } from '../../lib/admin/usePastTheEnd';
import { useLoad } from '../../lib/useLoad';

export function AuditPage() {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const query = parseAuditQuery(sp);
  const key = sp.toString();
  const list = useLoad(async () => ({ key, ...(await loadAudit(query)) }), [key]);
  const entities = useLoad(loadAuditEntities, []);
  const [openId, setOpenId] = useState<number | null>(null);
  const [draft, setDraft] = useState({ entityId: query.entityId, actor: query.actor, action: query.action });
  useEffect(() => {
    setDraft({ entityId: query.entityId, actor: query.actor, action: query.action });
  }, [query.entityId, query.actor, query.action]);
  const update = (patch: Partial<AuditQuery>) => setSp(toAuditSearch({ ...query, page: 1, ...patch }));
  usePastTheEnd({
    loadedKey: list.data?.key ?? null, key, empty: list.data?.rows.length === 0, page: query.page,
    toFirstPage: () => setSp(toAuditSearch({ ...query, page: 1 }), { replace: true }),
  });
  const apply = (key: keyof typeof draft) => {
    const value = draft[key].trim();
    if (value !== query[key]) update({ [key]: value });
  };
  const onEnter = (key: keyof typeof draft) => (e: KeyboardEvent) => { if (e.key === 'Enter') apply(key); };

  if (list.error && !list.data) return <ErrorState error={list.error} onRetry={list.reload} />;
  const rows = list.data?.rows ?? [];
  const pages = Math.ceil((list.data?.total ?? 0) / AUDIT_PAGE_SIZE);

  return (
    <Stack>
      <Title order={2}>{t('admin.audit.title')}</Title>
      <Group align="flex-end">
        <Select label={t('admin.audit.entity')} placeholder={t('admin.audit.allEntities')} clearable searchable w={200}
          value={query.entity || null} onChange={(v) => update({ entity: v ?? '' })} data={entities.data ?? []} />
        <TextInput label={t('admin.audit.entityId')} value={draft.entityId} w={280}
          onChange={(e) => setDraft({ ...draft, entityId: e.currentTarget.value })} onKeyDown={onEnter('entityId')} onBlur={() => apply('entityId')} />
        <TextInput label={t('admin.audit.actor')} value={draft.actor}
          onChange={(e) => setDraft({ ...draft, actor: e.currentTarget.value })} onKeyDown={onEnter('actor')} onBlur={() => apply('actor')} />
        <TextInput label={t('admin.audit.action')} value={draft.action} w={160}
          onChange={(e) => setDraft({ ...draft, action: e.currentTarget.value })} onKeyDown={onEnter('action')} onBlur={() => apply('action')} />
        <TextInput type="date" label={t('admin.audit.from')} value={query.from} onChange={(e) => update({ from: e.currentTarget.value })} />
        <TextInput type="date" label={t('admin.audit.to')} value={query.to} onChange={(e) => update({ to: e.currentTarget.value })} />
      </Group>
      {!list.data ? <Loading /> : rows.length === 0 ? <Text c="dimmed">{t('admin.audit.empty')}</Text> : (
        <Table.ScrollContainer minWidth={900}>
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('admin.audit.time')}</Table.Th>
                <Table.Th>{t('admin.audit.actor')}</Table.Th>
                <Table.Th>{t('admin.audit.action')}</Table.Th>
                <Table.Th>{t('admin.audit.entity')}</Table.Th>
                <Table.Th>{t('admin.audit.entityId')}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((r) => (
                <Fragment key={r.id}>
                  <Table.Tr>
                    <Table.Td>{formatDate(r.createdAt)}</Table.Td>
                    <Table.Td>
                      {r.actorId ? <><Text>{r.actorName ?? r.actorEmail}</Text><Text size="sm" c="dimmed">{r.actorEmail}</Text></> : <Text c="dimmed">{t('admin.audit.system')}</Text>}
                    </Table.Td>
                    <Table.Td><Code>{r.action}</Code></Table.Td>
                    <Table.Td>{r.entity}</Table.Td>
                    <Table.Td><Text ff="monospace" size="sm">{r.entityId ?? t('app.none')}</Text></Table.Td>
                    <Table.Td>
                      <Button size="xs" variant="subtle" onClick={() => setOpenId(openId === r.id ? null : r.id)}>{t('admin.audit.details')}</Button>
                    </Table.Td>
                  </Table.Tr>
                  {openId === r.id ? (
                    <Table.Tr>
                      <Table.Td colSpan={6}>
                        <Stack gap="xs">
                          {auditChanges(r).length === 0 ? <Text size="sm" c="dimmed">{t('admin.audit.noChanges')}</Text> : (
                          <Table withTableBorder>
                            <Table.Thead>
                              <Table.Tr><Table.Th>{t('admin.audit.field')}</Table.Th><Table.Th>{t('admin.audit.before')}</Table.Th><Table.Th>{t('admin.audit.after')}</Table.Th></Table.Tr>
                            </Table.Thead>
                            <Table.Tbody>
                              {auditChanges(r).map((c) => (
                                <Table.Tr key={c.field}>
                                  <Table.Td><Code>{c.field}</Code></Table.Td>
                                  <Table.Td><AuditValue value={c.before} /></Table.Td>
                                  <Table.Td><AuditValue value={c.after} /></Table.Td>
                                </Table.Tr>
                              ))}
                            </Table.Tbody>
                          </Table>
                          )}
                          {r.reason ? <Text size="sm">{t('admin.audit.reason')}: {r.reason}</Text> : null}
                          {r.ip ? <Text size="sm" c="dimmed">{t('admin.audit.ip')}: <span>{r.ip}</span></Text> : null}
                        </Stack>
                      </Table.Td>
                    </Table.Tr>
                  ) : null}
                </Fragment>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      {pages > 1 ? <Pagination total={pages} value={query.page} onChange={(page) => update({ page })} /> : null}
    </Stack>
  );
}

// long JSON (category names, matrices) scrolls inside the cell instead of stretching the page
function AuditValue({ value }: { value: unknown }) {
  return (
    <Code block style={{ maxHeight: 240, overflow: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
      {formatValue(value)}
    </Code>
  );
}
