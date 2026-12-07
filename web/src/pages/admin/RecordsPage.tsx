import { Badge, Button, Group, Pagination, Select, Stack, Table, Text, TextInput, Title, UnstyledButton } from '@mantine/core';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { RecordCreateModal } from '../../components/admin/RecordCreateModal';
import { RecordDrawer } from '../../components/admin/RecordDrawer';
import { RecordStatusBadge } from '../../components/admin/RecordStatusBadge';
import { ErrorState, Loading } from '../../components/LoadState';
import { loadCategories } from '../../lib/admin/categories';
import {
  loadRecordDetail, loadRecords, RECORD_STATUSES, RECORDS_PAGE_SIZE, parseRecordQuery, toRecordSearch, type RecordQuery, type RecordStatus,
} from '../../lib/admin/records';
import { usePastTheEnd } from '../../lib/admin/usePastTheEnd';
import { formatDate, loc } from '../../lib/i18n';
import { loadCountries } from '../../lib/countries';
import { useLoad } from '../../lib/useLoad';

export function RecordsPage() {
  const { t, i18n } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const query = parseRecordQuery(sp);
  const key = sp.toString();
  const list = useLoad(async () => ({ key, ...(await loadRecords(query)) }), [key]);
  const countries = useLoad(loadCountries, [i18n.language]);
  const categories = useLoad(loadCategories, []);
  // the result carries its id: right after ?open changes, the old result must not show
  const opened = useLoad(async () => (query.open ? { id: query.open, detail: await loadRecordDetail(query.open) } : null), [query.open]);
  const openedNow = opened.data && opened.data.id === query.open ? opened.data.detail : null;
  const [creating, setCreating] = useState(false);
  const [q, setQ] = useState(query.q);
  useEffect(() => setQ(query.q), [query.q]);

  // a filter change closes the drawer: the open record may not match the new filter
  const update = (patch: Partial<RecordQuery>) => setSp(toRecordSearch({ ...query, page: 1, open: null, ...patch }));
  usePastTheEnd({
    loadedKey: list.data?.key ?? null, key, empty: list.data?.rows.length === 0, page: query.page,
    toFirstPage: () => setSp(toRecordSearch({ ...query, page: 1 }), { replace: true }),
  });

  if (list.error && !list.data) return <ErrorState error={list.error} onRetry={list.reload} />;
  const rows = list.data?.rows ?? [];
  const pages = Math.ceil((list.data?.total ?? 0) / RECORDS_PAGE_SIZE);
  const categoryOptions = (categories.data ?? []).map((c) => ({ value: c.id, label: loc(c.name, c.slug) }));

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>{t('admin.records.title')}</Title>
        <Button onClick={() => setCreating(true)}>{t('admin.records.create')}</Button>
      </Group>
      <Group align="flex-end">
        <TextInput label={t('admin.records.search')} value={q} w={260}
          onChange={(e) => setQ(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') update({ q: q.trim() }); }}
          onBlur={() => { if (q.trim() !== query.q) update({ q: q.trim() }); }} />
        <Select label={t('admin.records.statusFilter')} placeholder={t('admin.records.allStatuses')} clearable w={180}
          value={query.status} onChange={(v) => update({ status: (v as RecordStatus | null) ?? null })}
          data={RECORD_STATUSES.map((s) => ({ value: s, label: t(`admin.records.status.${s}`) }))} />
        <Select label={t('admin.records.visibilityFilter')} placeholder={t('admin.records.allVisibility')} clearable w={180}
          value={query.published === null ? null : String(query.published)}
          onChange={(v) => update({ published: v === null ? null : v === 'true' })}
          data={[{ value: 'true', label: t('admin.records.visibilityShown') }, { value: 'false', label: t('admin.records.visibilityHidden') }]} />
        <Select label={t('admin.records.country')} placeholder={t('admin.records.allCountries')} clearable searchable w={200}
          value={query.country || null} onChange={(v) => update({ country: v ?? '' })} data={countries.data ?? []} />
        <Select label={t('admin.records.category')} placeholder={t('admin.records.allCategories')} clearable searchable w={200}
          value={query.category || null} onChange={(v) => update({ category: v ?? '' })} data={categoryOptions} />
        <TextInput type="date" label={t('admin.records.from')} value={query.from} onChange={(e) => update({ from: e.currentTarget.value })} />
        <TextInput type="date" label={t('admin.records.to')} value={query.to} onChange={(e) => update({ to: e.currentTarget.value })} />
      </Group>
      {!list.data ? <Loading /> : rows.length === 0 ? <Text c="dimmed">{t('admin.records.empty')}</Text> : (
        <Table.ScrollContainer minWidth={1000}>
          <Table highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('admin.records.recordId')}</Table.Th>
                <Table.Th>{t('admin.records.recordTitle')}</Table.Th>
                <Table.Th>{t('admin.records.holder')}</Table.Th>
                <Table.Th>{t('admin.records.country')}</Table.Th>
                <Table.Th>{t('admin.records.category')}</Table.Th>
                <Table.Th>{t('admin.records.registered')}</Table.Th>
                <Table.Th>{t('admin.records.statusFilter')}</Table.Th>
                <Table.Th>{t('admin.records.certificate')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((r) => (
                <Table.Tr key={r.id}>
                  <Table.Td>
                    <UnstyledButton onClick={() => update({ open: r.id, page: query.page })}>
                      <Text ff="monospace" fw={600}>{r.recordId}</Text>
                    </UnstyledButton>
                  </Table.Td>
                  <Table.Td>{loc(r.title, t('app.none'))}</Table.Td>
                  <Table.Td>{r.holderName}</Table.Td>
                  <Table.Td>{r.countryCode ?? t('app.none')}</Table.Td>
                  <Table.Td>{loc(r.categoryName, t('app.none'))}</Table.Td>
                  <Table.Td>{formatDate(r.registeredAt)}</Table.Td>
                  <Table.Td>
                    <Group gap="xs" wrap="nowrap">
                      <RecordStatusBadge status={r.status} />
                      {r.published ? null : <Badge color="gray" variant="outline">{t('admin.records.visibilityHidden')}</Badge>}
                    </Group>
                  </Table.Td>
                  <Table.Td><Text ff="monospace" size="sm">{r.certificateNumber ?? t('app.none')}</Text></Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      {pages > 1 ? <Pagination total={pages} value={query.page} onChange={(page) => update({ page })} /> : null}
      <RecordCreateModal opened={creating} onClose={() => setCreating(false)}
        onDone={(r) => { setCreating(false); list.reload(); update({ open: r.record, page: 1, status: null, published: null, country: '', category: '', q: '', from: '', to: '' }); }} />
      <RecordDrawer opened={!!query.open} detail={openedNow} loading={!openedNow && opened.loading}
        error={openedNow ? null : opened.error} onRetry={opened.reload}
        onClose={() => update({ open: null, page: query.page })} onChanged={() => { list.reload(); opened.reload(); }} />
    </Stack>
  );
}
