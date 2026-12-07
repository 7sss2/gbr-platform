import { Button, Group, Modal, NumberInput, Paper, Select, Stack, Switch, Text, TextInput, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';
import { ErrorState, Loading } from '../../components/LoadState';
import { MatrixEditor } from '../../components/admin/MatrixEditor';
import { LangTabs, TextByLang } from '../../components/admin/TextFields';
import { UnsavedModal, useUnsavedGuard } from '../../components/admin/useUnsavedGuard';
import {
  categoryDraftsCount, loadCategory, replaceRequirements, saveCategory, type Category, type Requirement,
} from '../../lib/admin/categories';
import { matrixProblems, type RequirementDraft } from '../../lib/admin/matrix';
import { fromCents, toCents } from '../../lib/admin/money';
import { missingLangs, type ContentLang, type I18nText } from '../../lib/admin/text';
import { errorMessage, isStale } from '../../lib/errors';
import { loc } from '../../lib/i18n';
import { useLoad } from '../../lib/useLoad';

interface Form {
  slug: string; name: I18nText; description: I18nText; feeIndividual: string; feeOrganization: string;
  currency: string; minWitnesses: number; active: boolean; rows: RequirementDraft[];
}

const EMPTY: Form = {
  slug: '', name: {}, description: {}, feeIndividual: '', feeOrganization: '', currency: 'USD',
  minWitnesses: 0, active: true, rows: [],
};
const CURRENCIES = ['USD', 'EUR', 'KZT', 'RUB', 'TRY', 'AED'];

const toForm = (c: Category, reqs: Requirement[]): Form => ({
  slug: c.slug, name: c.name, description: c.description, feeIndividual: fromCents(c.feeIndividual),
  feeOrganization: fromCents(c.feeOrganization), currency: c.currency, minWitnesses: c.minWitnesses, active: c.active,
  rows: reqs.map((r) => ({ key: r.evidence_type, ...r })),
});

/** The keys of the form that are invalid; empty when it can be saved. */
function problemsOf(f: Form, isNew: boolean) {
  return {
    name: missingLangs(f.name).length > 0,
    slug: isNew && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(f.slug),
    feeIndividual: toCents(f.feeIndividual) === null,
    feeOrganization: toCents(f.feeOrganization) === null,
    currency: !/^[A-Z]{3}$/.test(f.currency),
    minWitnesses: !Number.isInteger(f.minWitnesses) || f.minWitnesses < 0,
    matrix: matrixProblems(f.rows),
  };
}

export function CategoryPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id: routeId } = useParams();
  const [savedId, setSavedId] = useState<string | null>(routeId ?? null);
  const loaded = useLoad(() => (routeId ? loadCategory(routeId) : Promise.resolve(null)), [routeId]);

  const [form, setForm] = useState<Form>(EMPTY);
  const [baseline, setBaseline] = useState<string>(JSON.stringify(EMPTY));
  const [token, setToken] = useState<string | null>(null);
  const [wasActive, setWasActive] = useState(true);
  const [lang, setLang] = useState<ContentLang>('en');
  const [showProblems, setShowProblems] = useState(false);
  const [saving, setSaving] = useState(false);
  const [offDrafts, setOffDrafts] = useState<number | null>(null);

  useEffect(() => {
    if (!loaded.data) return;
    const f = toForm(loaded.data.category, loaded.data.requirements);
    setForm(f);
    setBaseline(JSON.stringify(f));
    setToken(loaded.data.category.updatedAt);
    setWasActive(loaded.data.category.active);
  }, [loaded.data]);

  const dirty = JSON.stringify(form) !== baseline;
  const { blocker, release } = useUnsavedGuard(dirty);
  const isNew = savedId === null;
  const problems = useMemo(() => problemsOf(form, isNew), [form, isNew]);
  const valid = !Object.entries(problems).some(([k, v]) => (k === 'matrix' ? (v as Map<string, unknown>).size > 0 : v));
  const shown = showProblems ? problems : null;
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));

  if (routeId && loaded.error && !loaded.data) return <ErrorState error={loaded.error} onRetry={loaded.reload} />;
  if (routeId && !loaded.data) return <Loading />;

  const doSave = async () => {
    setOffDrafts(null);
    setSaving(true);
    // the matrix is replaced (delete + insert, audited) only when it changed or the category is new
    const matrixChanged = savedId === null || JSON.stringify(form.rows) !== JSON.stringify((JSON.parse(baseline) as Form).rows);
    try {
      const saved = await saveCategory(savedId, {
        slug: form.slug, name: form.name, description: form.description,
        feeIndividual: toCents(form.feeIndividual)!, feeOrganization: toCents(form.feeOrganization)!,
        currency: form.currency, minWitnesses: form.minWitnesses, active: form.active,
      }, token);
      // keep what is already saved: a retry after a failed matrix updates this category with this token
      setSavedId(saved.id);
      setToken(saved.updatedAt);
      if (matrixChanged) setToken(await replaceRequirements(saved.id, form.rows, saved.updatedAt));
      setBaseline(JSON.stringify(form));
      setWasActive(form.active);
      notifications.show({ color: 'teal', message: t('admin.saved') });
      if (!routeId) {
        release();
        navigate(`/admin/categories/${saved.id}`, { replace: true });
      }
    } catch (e) {
      if (isStale(e)) {
        notifications.show({ color: 'yellow', message: t('admin.conflict') });
        release();
        loaded.reload();
      } else {
        notifications.show({ color: 'danger', message: errorMessage(e) });
      }
    } finally {
      setSaving(false);
    }
  };

  const save = async () => {
    setShowProblems(true);
    if (!valid) return;
    if (savedId && wasActive && !form.active) {
      try {
        setOffDrafts(await categoryDraftsCount(savedId));
      } catch (e) {
        notifications.show({ color: 'danger', message: errorMessage(e) });
      }
      return;
    }
    await doSave();
  };

  const title = isNew ? t('admin.category.newTitle') : loc(form.name) || form.slug;
  return (
    <Stack>
      <Title order={2}>{title}</Title>
      <Paper withBorder p="lg" radius="md">
        <Stack>
          <Title order={4}>{t('admin.category.basics')}</Title>
          <LangTabs value={lang} onChange={setLang} missing={shown?.name ? missingLangs(form.name) : []} />
          <TextByLang label={t('admin.category.name')} lang={lang} value={form.name} required
            onChange={(v) => set('name', v)} error={shown?.name ? t('admin.problems.translation') : null} />
          <TextByLang label={t('admin.category.description')} lang={lang} value={form.description} multiline
            onChange={(v) => set('description', v)} />
          <Group grow align="flex-start">
            <TextInput label={t('admin.category.slug')} description={isNew ? t('admin.category.slugHelp') : undefined}
              value={form.slug} readOnly={!isNew} onChange={(e) => set('slug', e.currentTarget.value.trim())}
              error={shown?.slug ? t('admin.problems.slug') : undefined} />
            <Select label={t('admin.category.currency')} data={[...new Set([...CURRENCIES, form.currency])]}
              value={form.currency} allowDeselect={false} onChange={(v) => v && set('currency', v)}
              error={shown?.currency ? t('admin.problems.currency') : undefined} />
          </Group>
          <Group grow align="flex-start">
            <TextInput label={t('admin.category.feeIndividual')} inputMode="decimal" value={form.feeIndividual}
              onChange={(e) => set('feeIndividual', e.currentTarget.value)}
              error={shown?.feeIndividual ? t('admin.problems.fee') : undefined} />
            <TextInput label={t('admin.category.feeOrganization')} inputMode="decimal" value={form.feeOrganization}
              onChange={(e) => set('feeOrganization', e.currentTarget.value)}
              error={shown?.feeOrganization ? t('admin.problems.fee') : undefined} />
            <NumberInput label={t('admin.category.minWitnesses')} value={form.minWitnesses} min={0}
              onChange={(v) => set('minWitnesses', typeof v === 'number' ? v : Number.NaN)}
              error={shown?.minWitnesses ? t('admin.problems.count') : undefined} />
          </Group>
          <Switch label={t('admin.category.active')} checked={form.active} onChange={(e) => set('active', e.currentTarget.checked)} />
        </Stack>
      </Paper>
      <Paper withBorder p="lg" radius="md">
        <Stack>
          <Title order={4}>{t('admin.category.matrix')}</Title>
          <MatrixEditor rows={form.rows} onChange={(rows) => set('rows', rows)} lang={lang} problems={shown?.matrix ?? null} />
        </Stack>
      </Paper>
      <Group justify="flex-end">
        <Button onClick={() => void save()} loading={saving}>{t('admin.category.save')}</Button>
      </Group>

      <Modal opened={offDrafts !== null} onClose={() => setOffDrafts(null)} title={t('admin.category.offTitle')} centered>
        <Text mb="md">{t('admin.category.offBody', { count: offDrafts ?? 0 })}</Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={() => setOffDrafts(null)}>{t('app.cancel')}</Button>
          <Button color="danger" onClick={() => void doSave()}>{t('admin.category.offConfirm')}</Button>
        </Group>
      </Modal>
      <UnsavedModal blocker={blocker} />
    </Stack>
  );
}
