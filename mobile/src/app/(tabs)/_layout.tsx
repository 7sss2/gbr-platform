import { Tabs } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Icon, type IconName } from '../../components/Icon';
import { useStaffKind } from '../../lib/staff/roles';
import { useUnseenCount } from '../../lib/staff/unseenCount';
import { colors, fonts } from '../../theme';

const tabs: { name: string; title: string; icon: IconName; staffOnly?: boolean }[] = [
  { name: 'index', title: 'home', icon: 'home' },
  { name: 'records', title: 'records', icon: 'book' },
  { name: 'verify', title: 'verify', icon: 'apply' },
  { name: 'cabinet', title: 'cabinet', icon: 'user' },
  { name: 'work', title: 'work', icon: 'briefcase', staffOnly: true },
];

export default function TabsLayout() {
  const { t } = useTranslation();
  const { kind } = useStaffKind();
  const unseen = useUnseenCount(!!kind);
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        animation: 'fade',
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.muted,
        tabBarLabelStyle: { fontFamily: fonts.bold, fontSize: 11 },
        tabBarStyle: { backgroundColor: colors.white, borderTopColor: colors.line, borderTopWidth: 1, height: 76, paddingTop: 8, paddingBottom: 8 },
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      {tabs.map((tab) => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{
            title: t(`tabs.${tab.title}`),
            href: tab.staffOnly && !kind ? null : undefined,
            tabBarBadge: tab.staffOnly && unseen > 0 ? unseen : undefined,
            tabBarIcon: ({ color }) => <Icon name={tab.icon} color={String(color)} />,
          }}
        />
      ))}
    </Tabs>
  );
}
