import { Text } from '@mantine/core';
import { CONSENT_POINTS, consentValues } from '@shared/consent';
import { useTranslation } from 'react-i18next';

/** The terms of the personal-data consent (Law 94-V, art. 8 p. 4), one paragraph each. */
export function ConsentPoints() {
  const { t } = useTranslation();
  const values = consentValues();
  return (
    <>
      {CONSENT_POINTS.map((key) => <Text key={key} size="sm">{t(`consent.points.${key}`, values)}</Text>)}
    </>
  );
}
