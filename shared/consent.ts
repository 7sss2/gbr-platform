// What the personal-data consent screen says, shared by the mobile app and the web portal. Plain TS, no platform imports.
// Law of RK 94-V "On personal data and their protection", art. 8 p. 4 lists what a consent must contain:
// the operator and its BIN (IIN), the term, third parties, cross-border transfer, publication in public sources, the data list.

/** The operator named in the consent: an individual entrepreneur, so the tax number is an IIN (art. 8 p. 4 sp. 1). */
export const OPERATOR = {
  legalName: 'ИП GLOBAL BOOK OF RECORDS',
  iin: '680807350271',
  /** Where a subject sends a request to correct, delete or withdraw (art. 24). */
  contactEmail: 'globalbestofrecords@gmail.com',
} as const;

/** The consent paragraphs in display order; each is `consent.points.<key>` in the locale files. */
export const CONSENT_POINTS = ['operator', 'data', 'purposes', 'publication', 'storage', 'transfer', 'term', 'withdraw'] as const;
export type ConsentPoint = (typeof CONSENT_POINTS)[number];

/** Interpolation values for the consent texts. */
export const consentValues = () => ({ operator: OPERATOR.legalName, iin: OPERATOR.iin, email: OPERATOR.contactEmail });
