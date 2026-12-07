import { Anchor, Badge, Button, Group, Stack, Table, Text, Title } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ErrorState, Loading } from '../../components/LoadState';
import { currentVersionId, loadRuleVersions, sortVersions } from '../../lib/admin/rules';
import { formatDate } from '../../lib/i18n';
import { useLoad } from '../../lib/useLoad';

export function RulesPage() {
  const { t } = useTranslation();
  const { data, error, reload } = useLoad(loadRuleVersions, []);
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  const current = currentVersionId(data);
  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>{t('admin.rules.title')}</Title>
        <Button component={Link} to="/admin/rules/new">{t('admin.rules.new')}</Button>
      </Group>
      {data.length === 0 ? <Text c="dimmed">{t('admin.rules.empty')}</Text> : (
        <Table highlightOnHover>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t('admin.rules.version')}</Table.Th>
              <Table.Th>{t('admin.rules.status')}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {sortVersions(data).map((v) => (
              <Table.Tr key={v.id}>
                <Table.Td><Anchor component={Link} to={`/admin/rules/${v.id}`}>{v.version}</Anchor></Table.Td>
                <Table.Td>
                  <Group gap="xs">
                    {v.publishedAt
                      ? <Text size="sm">{t('admin.rules.publishedOn', { date: formatDate(v.publishedAt, false) })}</Text>
                      : <Badge variant="light" color="yellow">{t('admin.rules.draft')}</Badge>}
                    {v.id === current ? <Badge variant="light" color="teal">{t('admin.rules.current')}</Badge> : null}
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
    </Stack>
  );
}
