import { Anchor, Badge, Button, Group, Stack, Table, Text, Title } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ErrorState, Loading } from '../../components/LoadState';
import { listNews } from '../../lib/admin/news';
import { formatDate, loc } from '../../lib/i18n';
import { useLoad } from '../../lib/useLoad';

export function NewsPage() {
  const { t } = useTranslation();
  const { data, error, reload } = useLoad(listNews, []);
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <Loading />;

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>{t('admin.news.title')}</Title>
        <Button component={Link} to="/admin/news/new">{t('admin.news.new')}</Button>
      </Group>
      {data.length === 0 ? <Text c="dimmed">{t('admin.news.empty')}</Text> : (
        <Table.ScrollContainer minWidth={560}>
          <Table highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('admin.news.titleField')}</Table.Th>
                <Table.Th>{t('admin.news.date')}</Table.Th>
                <Table.Th>{t('admin.news.status')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.map((n) => (
                <Table.Tr key={n.id}>
                  <Table.Td><Anchor component={Link} to={`/admin/news/${n.id}`}>{loc(n.title, n.slug)}</Anchor></Table.Td>
                  <Table.Td>{formatDate(n.publishedAt, false)}</Table.Td>
                  <Table.Td>
                    <Badge color={n.published ? 'teal' : 'gray'} variant="light">
                      {t(n.published ? 'admin.news.published' : 'admin.news.draft')}
                    </Badge>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Stack>
  );
}
