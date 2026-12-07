import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Linking, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MfaGate } from '../../../components/staff/MfaGate';
import { RequestStatusBadge } from '../../../components/RequestStatusBadge';
import { Button, ErrorText, Field } from '../../../components/ui';
import { errorMessage } from '../../../lib/errors';
import { formatDate, useLang } from '../../../lib/i18n';
import { mailtoHref, telHref } from '../../../../../shared/requests';
import { openRequest, setRequestStatus, type AdminRequest, type RequestStatus } from '../../../lib/requests';
import { refreshUnseenCount } from '../../../lib/staff/unseenCount';
import { colors, edge, fonts, radii } from '../../../theme';

/** `unseen` is never settable by hand. */
const SETTABLE: Exclude<RequestStatus, 'unseen'>[] = ['in_review', 'accepted', 'rejected'];

function Row({ label, children, onPress }: { label: string; children: string; onPress?: () => void }) {
  return (
    <View style={{ gap: 2 }}>
      <Text style={{ fontFamily: fonts.semibold, fontSize: 12, color: colors.muted }}>{label}</Text>
      {onPress ? (
        <Pressable accessibilityRole="link" onPress={onPress}>
          <Text style={{ fontFamily: fonts.medium, fontSize: 15, color: colors.navy, textDecorationLine: 'underline' }}>{children}</Text>
        </Pressable>
      ) : (
        <Text selectable style={{ fontFamily: fonts.regular, fontSize: 15, lineHeight: 22, color: colors.ink }}>{children}</Text>
      )}
    </View>
  );
}

function RequestCard({ id }: { id: string }) {
  const { t } = useTranslation();
  const lang = useLang();
  const [req, setReq] = useState<AdminRequest | null>(null);
  const [note, setNote] = useState('');
  // sent only when edited here, so a note another admin saved meanwhile is not overwritten
  const [noteEdited, setNoteEdited] = useState(false);
  const [busy, setBusy] = useState<RequestStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const opened = useRef(false);

  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    openRequest(id)
      .then((r) => { setReq(r); setNote(r.staff_note ?? ''); setNoteEdited(false); refreshUnseenCount(); })
      .catch((e) => setError(errorMessage(e)));
  }, [id]);

  const change = async (status: RequestStatus) => {
    setBusy(status);
    setError(null);
    try {
      const r = await setRequestStatus(id, status, noteEdited ? note.trim() : undefined);
      setReq(r);
      setNote(r.staff_note ?? '');
      setNoteEdited(false);
      refreshUnseenCount();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  if (!req) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20, gap: 12 }}>
        {error ? <ErrorText>{error}</ErrorText> : <ActivityIndicator color={colors.navy} />}
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }} keyboardShouldPersistTaps="handled">
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <Text style={{ flex: 1, fontFamily: fonts.heading, fontSize: 21, color: colors.navy }}>{req.first_name} {req.last_name}</Text>
        <RequestStatusBadge status={req.status} short />
      </View>
      <View style={{ backgroundColor: colors.white, borderRadius: radii.card, padding: 14, gap: 14, ...edge }}>
        <Row label={t('requests.firstName')}>{req.first_name}</Row>
        <Row label={t('requests.lastName')}>{req.last_name}</Row>
        <Row label={t('requests.age')}>{String(req.age)}</Row>
        <Row label={t('requests.phone')} onPress={() => Linking.openURL(telHref(req.phone))}>{req.phone}</Row>
        <Row label={t('requests.email')} onPress={() => Linking.openURL(mailtoHref(req.email))}>{req.email}</Row>
        {req.guardian_name ? <Row label={t('requests.guardianName')}>{req.guardian_name}</Row> : null}
        {req.guardian_phone ? (
          <Row label={t('requests.guardianPhone')} onPress={() => Linking.openURL(telHref(req.guardian_phone ?? ''))}>{req.guardian_phone}</Row>
        ) : null}
        <Row label={t('requests.description')}>{req.description}</Row>
        <Row label={t('requests.admin.received')}>{formatDate(req.created_at, true, lang)}</Row>
      </View>
      <Field label={t('requests.admin.note')} value={note} onChangeText={(v) => { setNote(v); setNoteEdited(true); }} multiline maxLength={2000} />
      <ErrorText>{error}</ErrorText>
      <View style={{ gap: 10 }}>
        {SETTABLE.map((s) => (
          <Button key={s} kind={s === 'rejected' ? 'danger' : s === 'accepted' ? 'navy' : 'ghost'}
            title={t(s === 'accepted' ? 'requests.statusShort.accepted' : `requests.status.${s}`)}
            disabled={req.status === s || busy !== null} loading={busy === s} onPress={() => change(s)} />
        ))}
      </View>
    </ScrollView>
  );
}

export default function RequestCardScreen() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['bottom']}>
      <Stack.Screen options={{ title: t('requests.admin.cardTitle'), headerShown: true }} />
      <MfaGate><RequestCard id={String(id)} /></MfaGate>
    </SafeAreaView>
  );
}
