import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { errorMessage } from '../../lib/errors';
import { formatDate, useLang } from '../../lib/i18n';
import { listAllRequests, type AdminRequest, type RequestStatus } from '../../lib/requests';
import { setUnseenFrom } from '../../lib/staff/unseenCount';
import { colors, edge, fonts, radii } from '../../theme';
import { RequestStatusBadge } from '../RequestStatusBadge';
import { Button, Chip, ErrorText } from '../ui';

const FILTERS: (RequestStatus | 'all')[] = ['all', 'unseen', 'in_review', 'accepted', 'rejected'];

/** `unseen` first, then newest first. */
export function sortRequests(list: readonly AdminRequest[]): AdminRequest[] {
  return [...list].sort((a, b) => {
    const au = a.status === 'unseen' ? 0 : 1;
    const bu = b.status === 'unseen' ? 0 : 1;
    return au - bu || b.created_at.localeCompare(a.created_at);
  });
}

export function RequestList() {
  const { t } = useTranslation();
  const lang = useLang();
  const router = useRouter();
  const [all, setAll] = useState<AdminRequest[] | null>(null);
  const [filter, setFilter] = useState<RequestStatus | 'all'>('all');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const list = await listAllRequests();
      setAll(list);
      setUnseenFrom(list);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const shown = useMemo(
    () => sortRequests((all ?? []).filter((r) => filter === 'all' || r.status === filter)),
    [all, filter],
  );

  if (!all) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 20 }}>
        {error ? <><ErrorText>{error}</ErrorText><Button title={t('common.retry')} onPress={load} /></> : <ActivityIndicator color={colors.navy} />}
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 0, gap: 12 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingBottom: 4 }}>
        {FILTERS.map((f) => (
          <Chip key={f} active={filter === f} onPress={() => setFilter(f)}
            label={f === 'all' ? t('requests.admin.all') : t(f === 'accepted' ? 'requests.statusShort.accepted' : `requests.status.${f}`)} />
        ))}
      </ScrollView>
      <ErrorText>{error}</ErrorText>
      {shown.length === 0 && (
        <Text style={{ fontFamily: fonts.regular, fontSize: 14, color: colors.muted, textAlign: 'center', paddingVertical: 24 }}>{t('requests.admin.empty')}</Text>
      )}
      {shown.map((r) => (
        <Pressable key={r.id} accessibilityRole="button" onPress={() => router.push(`/staff/request/${r.id}`)}
          style={{ backgroundColor: colors.white, borderRadius: radii.card, padding: 14, gap: 8, ...edge }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <Text style={{ flex: 1, fontFamily: fonts.bold, fontSize: 15, color: colors.navy }} numberOfLines={1}>{r.first_name} {r.last_name}</Text>
            <RequestStatusBadge status={r.status} short />
          </View>
          <Text style={{ fontFamily: fonts.regular, fontSize: 13, lineHeight: 19, color: colors.ink }} numberOfLines={2}>{r.description}</Text>
          <Text style={{ fontFamily: fonts.regular, fontSize: 12, color: colors.muted }}>{formatDate(r.created_at, true, lang)}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}
