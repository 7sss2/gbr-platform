import { Anchor, Badge, Button, Group, Stack, Switch, Table, Text, Title } from '@mantine/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ErrorState, Loading } from '../../components/LoadState';
import { loadCategories } from '../../lib/admin/categories';
import { fromCents } from '../../lib/admin/money';
import { loc } from '../../lib/i18n';
import { useLoad } from '../../lib/useLoad';

export function CategoriesPage() {
  const { t, i18n } = useTranslation();
  const [showOff, setShowOff] = useState(false);
  const { data, error, reload } = useLoad(loadCategories, []);

  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  if (!data) return <Loading />;
  const rows = data
    .filter((c) => showOff || c.active)
    .sort((a, b) => loc(a.name).localeCompare(loc(b.name), i18n.language));

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>{t('admin.categories.title')}</Title>
        <Group>
          <Switch label={t('admin.categories.showOff')} checked={showOff} onChange={(e) => setShowOff(e.currentTarget.checked)} />
          <Button component={Link} to="/admin/categories/new">{t('admin.categories.new')}</Button>
        </Group>
      </Group>
      {rows.length === 0 ? <Text c="dimmed">{t('admin.categories.empty')}</Text> : (
        <Table.ScrollContainer minWidth={760}>
          <Table highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t('admin.categories.name')}</Table.Th>
                <Table.Th>{t('admin.categories.slug')}</Table.Th>
                <Table.Th>{t('admin.categories.fees')}</Table.Th>
                <Table.Th>{t('admin.categories.witnesses')}</Table.Th>
                <Table.Th>{t('admin.categories.requirements')}</Table.Th>
                <Table.Th>{t('admin.categories.status')}</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {rows.map((c) => (
                <Table.Tr key={c.id}>
                  <Table.Td><Anchor component={Link} to={`/admin/categories/${c.id}`}>{loc(c.name)}</Anchor></Table.Td>
                  <Table.Td><Text size="sm" ff="monospace">{c.slug}</Text></Table.Td>
                  <Table.Td>{`${fromCents(c.feeIndividual)} / ${fromCents(c.feeOrganization)} ${c.currency}`}</Table.Td>
                  <Table.Td>{c.minWitnesses}</Table.Td>
                  <Table.Td>{c.requirementCount}</Table.Td>
                  <Table.Td>
                    <Badge variant="light" color={c.active ? 'teal' : 'gray'}>
                      {t(c.active ? 'admin.categories.active' : 'admin.categories.off')}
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
