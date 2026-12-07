import { ActionIcon, Button, Checkbox, NumberInput, Select, Stack, Table, Text, TextInput } from '@mantine/core';
import { useTranslation } from 'react-i18next';
import { EVIDENCE_TYPES, freeTypes, type EvidenceType, type RequirementDraft, type RowProblem } from '../../lib/admin/matrix';
import type { ContentLang } from '../../lib/admin/text';

export function MatrixEditor({ rows, onChange, lang, problems }: {
  rows: RequirementDraft[]; onChange: (rows: RequirementDraft[]) => void; lang: ContentLang;
  problems: Map<string, RowProblem> | null; // null until the first save attempt
}) {
  const { t } = useTranslation();
  const patch = (key: string, p: Partial<RequirementDraft>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const problemText = (key: string) => {
    const p = problems?.get(key);
    return p ? t(`admin.problems.${p}`) : undefined;
  };
  return (
    <Stack gap="xs">
      <Text size="sm" c="dimmed">{t('admin.category.matrixNote')}</Text>
      {rows.length > 0 && (
        <Table.ScrollContainer minWidth={760}>
          <Table verticalSpacing="xs">
            <Table.Tbody>
              {rows.map((r) => (
                <Table.Tr key={r.key}>
                  <Table.Td w={180}>
                    <Select aria-label={t('admin.category.type')} placeholder={t('admin.category.type')}
                      data={freeTypes(rows, r.key).map((v) => ({ value: v, label: t(`evidenceType.${v}`) }))}
                      value={r.evidence_type} allowDeselect={false}
                      error={problems?.get(r.key) === 'type' || problems?.get(r.key) === 'duplicate' ? problemText(r.key) : undefined}
                      onChange={(v) => patch(r.key, { evidence_type: v as EvidenceType })} />
                  </Table.Td>
                  <Table.Td w={130}>
                    <NumberInput aria-label={t('admin.category.minCount')} value={r.min_count} allowDecimal
                      error={problems?.get(r.key) === 'count' ? problemText(r.key) : undefined}
                      onChange={(v) => patch(r.key, { min_count: typeof v === 'number' ? v : Number.NaN })} />
                  </Table.Td>
                  <Table.Td w={130}>
                    <Checkbox label={t('admin.category.required')} checked={r.required}
                      onChange={(e) => patch(r.key, { required: e.currentTarget.checked })} />
                  </Table.Td>
                  <Table.Td>
                    <TextInput aria-label={`${t('admin.category.requirementDescription')} · ${lang.toUpperCase()}`}
                      placeholder={t('admin.category.requirementDescription')} value={r.description[lang] ?? ''}
                      onChange={(e) => patch(r.key, { description: { ...r.description, [lang]: e.currentTarget.value } })} />
                  </Table.Td>
                  <Table.Td w={40}>
                    <ActionIcon variant="subtle" color="danger" aria-label={t('admin.category.remove')}
                      onClick={() => onChange(rows.filter((x) => x.key !== r.key))}>✕</ActionIcon>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      <Button variant="light" w="fit-content" disabled={rows.length >= EVIDENCE_TYPES.length}
        onClick={() => onChange([...rows, { key: crypto.randomUUID(), evidence_type: null, min_count: 1, required: true, description: {} }])}>
        {t('admin.category.addRequirement')}
      </Button>
    </Stack>
  );
}
