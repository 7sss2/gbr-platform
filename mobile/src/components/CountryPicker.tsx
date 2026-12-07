import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLang } from '../lib/i18n';
import { type CountryOption, loc, pickableCountries } from '../lib/records';
import { colors, fonts } from '../theme';
import { Chip, Field } from './ui';

const LIST_HEIGHT = 220;

/** The country list is long, so it gets a search and its own scroll instead of a wall of chips. */
export function CountryPicker({ countries, value, onChange }: { countries: readonly CountryOption[]; value: string | null; onChange: (code: string) => void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const [query, setQuery] = useState('');
  const shown = useMemo(() => pickableCountries(countries, query, lang), [countries, query, lang]);
  const selected = countries.find((c) => c.code === value);
  return (
    <View style={{ gap: 8 }}>
      <Field label={t('profile.country')} placeholder={t('profile.countrySearch')} value={query} onChangeText={setQuery} autoCorrect={false} />
      {selected && !query && <Text style={s.selected}>{loc(selected.name, selected.code, lang)}</Text>}
      {shown.length === 0 ? (
        <Text style={s.none}>{t('profile.countryNone')}</Text>
      ) : (
        <ScrollView style={{ maxHeight: LIST_HEIGHT }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
          <View style={s.chips}>
            {shown.map((c) => <Chip key={c.code} label={loc(c.name, c.code, lang)} active={value === c.code} onPress={() => onChange(c.code)} />)}
          </View>
        </ScrollView>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  selected: { fontFamily: fonts.bold, fontSize: 14, color: colors.accent },
  none: { fontFamily: fonts.regular, fontSize: 14, color: colors.muted },
});
