import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MfaGate } from '../../components/staff/MfaGate';
import { RequestList } from '../../components/staff/RequestList';
import { Badge } from '../../components/ui';
import { useStaffKind } from '../../lib/staff/roles';
import { colors, fonts } from '../../theme';

export default function WorkScreen() {
  const { t } = useTranslation();
  const { userId, kind, loading } = useStaffKind();

  if (loading) {
    return <SafeAreaView style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg }}><ActivityIndicator color={colors.navy} /></SafeAreaView>;
  }
  if (!userId || !kind) {
    return (
      <SafeAreaView style={{ flex: 1, padding: 20, justifyContent: 'center', backgroundColor: colors.bg }}>
        <Text style={{ fontFamily: fonts.regular, fontSize: 15, color: colors.muted, textAlign: 'center' }}>{t('staff.noAccess')}</Text>
      </SafeAreaView>
    );
  }
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['top']}>
      <View style={{ padding: 20, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={{ fontFamily: fonts.heading, fontSize: 24, color: colors.navy }}>{t('staff.title')}</Text>
        <Badge label={t('staff.role.admin')} fg={colors.muted} bg={colors.chip} />
      </View>
      <MfaGate><RequestList /></MfaGate>
    </SafeAreaView>
  );
}
