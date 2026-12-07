import { Anchor, Group, Paper, Stack, Table, Tabs, Text, Title } from '@mantine/core';
import { REQUEST_STATUSES } from '@shared/requests';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ErrorState, Loading } from '../components/LoadState';
import { RequestStatusBadge } from '../components/RequestStatusBadge';
import { formatDate } from '../lib/i18n';
import { listAllRequests, requestPath, sortRequests, type RequestStatus } from '../lib/requests';
import { useLoad } from '../lib/useLoad';

type Filter = RequestStatus | 'all';
const FILTERS: readonly Filter[] = ['all', ...REQUEST_STATUSES];

export function RequestsPage() {
  const { t } = useTranslation();
  const list = useLoad(listAllRequests, []);
  const [filter, setFilter] = useState<Filter>('all');
  const rows = useMemo(
    () => sortRequests((list.data ?? []).filter((r) => filter === 'all' || r.status === filter)),
    [list.data, filter],
  );

  if (list.error && !list.data) return <ErrorState error={list.error} onRetry={list.reload} />;
  if (!list.data) return <Loading />;

  return (
    <Stack gap="md">
      <Title order={2}>{t('requests.admin.title')}</Title>
      <Tabs value={filter} onChange={(v) => v && setFilter(v as Filter)} keepMounted={false}>
        <Tabs.List>
          {FILTERS.map((f) => (
            <Tabs.Tab key={f} value={f}>
              {f === 'all' ? t('requests.admin.all') : t(f === 'accepted' ? 'requests.statusShort.accepted' : `requests.status.${f}`)}
            </Tabs.Tab>
          ))}
        </Tabs.List>
      </Tabs>
      <Paper withBorder radius="md">
        {rows.length === 0 ? <Text c="dimmed" p="lg">{t('requests.admin.empty')}</Text> : (
          <Table highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('requests.admin.applicant')}</Table.Th>
                <Table.Th>{t('requests.description')}</Table.Th>
                <Table.Th>{t('requests.admin.received')}</Table.Th>
                <Table.Th>{t('requests.admin.status')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((r) => (
                <Table.Tr key={r.id}>
                  <Table.Td>
                    <Anchor component={Link} to={requestPath(r.id)} fw={r.status === 'unseen' ? 700 : 500}>
                      {r.first_name} {r.last_name}
                    </Anchor>
                  </Table.Td>
                  <Table.Td maw={420}><Text size="sm" lineClamp={2}>{r.description}</Text></Table.Td>
                  <Table.Td><Text size="sm">{formatDate(r.created_at)}</Text></Table.Td>
                  <Table.Td><RequestStatusBadge status={r.status} /></Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Paper>
      <Group><Text size="sm" c="dimmed">{t('requests.admin.total', { count: rows.length })}</Text></Group>
    </Stack>
  );
}
