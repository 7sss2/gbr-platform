import { Button, Group, Paper, Stack, Switch, Tabs, Textarea, TextInput, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';
import { ImagePicker } from '../../components/admin/ImagePicker';
import { UnsavedModal, useUnsavedGuard } from '../../components/admin/useUnsavedGuard';
import { ErrorState, Loading } from '../../components/LoadState';
import { imageUrl } from '../../lib/admin/images';
import { loadNews, NEWS_LANGS, saveNews, slugify, uploadNewsCover, type NewsLang, type NewsText } from '../../lib/admin/news';
import { errorMessage, isStale } from '../../lib/errors';
import { loc } from '../../lib/i18n';
import { useLoad } from '../../lib/useLoad';

interface Form { title: NewsText; body: NewsText; coverPath: string | null; publishedAt: string; published: boolean }

const today = () => new Date().toLocaleDateString('en-CA');
const empty = (): Form => ({ title: {}, body: {}, coverPath: null, publishedAt: today(), published: false });

export function NewsEditPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id: routeId } = useParams();
  const [savedId, setSavedId] = useState<string | null>(routeId ?? null);
  const loaded = useLoad(() => (routeId ? loadNews(routeId) : Promise.resolve(null)), [routeId]);

  const [form, setForm] = useState<Form>(empty);
  const [baseline, setBaseline] = useState(() => JSON.stringify(form));
  const [slug, setSlug] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const [lang, setLang] = useState<NewsLang>('en');
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const n = loaded.data;
    if (!n) return;
    const f: Form = { title: n.title, body: n.body, coverPath: n.coverPath, publishedAt: n.publishedAt, published: n.published };
    setForm(f);
    setBaseline(JSON.stringify(f));
    setSlug(n.slug);
    setToken(n.updatedAt);
  }, [loaded.data]);

  const dirty = JSON.stringify(form) !== baseline;
  const { blocker, release } = useUnsavedGuard(dirty);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const setText = (k: 'title' | 'body') => (value: string) => set(k, { ...form[k], [lang]: value });

  if (routeId && loaded.error && !loaded.data) return <ErrorState error={loaded.error} onRetry={loaded.reload} />;
  if (routeId && !loaded.data) return <Loading />;

  const titleMissing = !form.title.en?.trim();
  const save = async () => {
    setTried(true);
    if (titleMissing) {
      setLang('en');
      return;
    }
    setSaving(true);
    try {
      const saved = await saveNews({
        id: savedId, slug: slug || slugify(form.title.en ?? ''), title: form.title, body: form.body, coverPath: form.coverPath,
        publishedAt: form.publishedAt || today(), published: form.published, expected: token,
      });
      setSavedId(saved.id);
      setSlug(saved.slug);
      setToken(saved.updatedAt);
      setBaseline(JSON.stringify(form));
      notifications.show({ color: 'teal', message: t('admin.saved') });
      if (!routeId) {
        release();
        navigate(`/admin/news/${saved.id}`, { replace: true });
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

  return (
    <Stack>
      <Title order={2}>{savedId ? loc(form.title, slug) : t('admin.news.newTitle')}</Title>
      <Paper withBorder p="lg" radius="md">
        <Stack>
          <Tabs value={lang} onChange={(v) => v && setLang(v as NewsLang)}>
            <Tabs.List>
              {NEWS_LANGS.map((l) => (
                <Tabs.Tab key={l} value={l} c={l === 'en' && tried && titleMissing ? 'danger' : undefined}>
                  {l.toUpperCase()}{l === 'en' ? ' *' : ''}
                </Tabs.Tab>
              ))}
            </Tabs.List>
          </Tabs>
          <TextInput label={`${t('admin.news.titleField')} · ${lang.toUpperCase()}`} withAsterisk={lang === 'en'} maxLength={300}
            value={form.title[lang] ?? ''} onChange={(e) => setText('title')(e.currentTarget.value)}
            error={tried && titleMissing ? t('admin.news.titleRequired') : undefined} />
          <Textarea label={`${t('admin.news.bodyField')} · ${lang.toUpperCase()}`} description={t('admin.news.bodyHelp')}
            autosize minRows={8} value={form.body[lang] ?? ''} onChange={(e) => setText('body')(e.currentTarget.value)} />
          <Group grow align="flex-start">
            <TextInput label={t('admin.news.slug')} description={t('admin.news.slugHelp')} readOnly
              value={slug || (form.title.en ? slugify(form.title.en) : '')} />
            <TextInput type="date" label={t('admin.news.dateField')} value={form.publishedAt}
              onChange={(e) => set('publishedAt', e.currentTarget.value)} />
          </Group>
          <ImagePicker label={t('admin.news.cover')} help={t('admin.news.coverHelp')} removeLabel={t('admin.news.coverRemove')}
            path={form.coverPath} urlOf={(p) => imageUrl('news-images', p)} upload={uploadNewsCover} onChange={(p) => set('coverPath', p)} />
          <Switch label={t('admin.news.publishedSwitch')} checked={form.published} onChange={(e) => set('published', e.currentTarget.checked)} />
        </Stack>
      </Paper>
      <Group justify="flex-end">
        <Button onClick={() => void save()} loading={saving}>{t('admin.news.save')}</Button>
      </Group>
      <UnsavedModal blocker={blocker} />
    </Stack>
  );
}
