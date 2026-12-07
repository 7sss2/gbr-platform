// Record request form rules, shared by the mobile app and the web portal. Plain TS, no platform imports.
// Mirrors the checks of public.submit_record_request (supabase/migrations/20261021000100_record_requests.sql).

export type RequestStatus = 'unseen' | 'in_review' | 'accepted' | 'rejected';

/** Display order. */
export const REQUEST_STATUSES: readonly RequestStatus[] = ['unseen', 'in_review', 'accepted', 'rejected'];

export interface RequestForm {
  firstName: string;
  lastName: string;
  age: string;
  phone: string;
  email: string;
  description: string;
  /** Parent or legal guardian, only for an applicant under 18 (Civil Code of RK, arts. 22-23). */
  guardianName: string;
  guardianPhone: string;
  guardianConsent: boolean;
}

export type RequestFieldError = 'required' | 'invalid' | 'tooShort' | 'tooLong';
export type RequestErrors = Partial<Record<keyof RequestForm, RequestFieldError>>;

export const REQUEST_LIMITS = {
  nameMax: 100,
  ageMin: 1,
  ageMax: 120,
  phoneMinDigits: 7,
  emailMax: 254,
  descriptionMin: 20,
  descriptionMax: 2000,
  /** Under this age a guardian is required. */
  adultAge: 18,
  /** Under this age the guardian submits on the child's behalf; from it to adultAge the minor submits with consent. */
  ownRequestAge: 14,
} as const;

const PHONE_RE = /^[0-9 +()-]{7,20}$/;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function nameError(value: string): RequestFieldError | undefined {
  const n = value.trim().length;
  if (n === 0) return 'required';
  return n > REQUEST_LIMITS.nameMax ? 'tooLong' : undefined;
}

function ageError(value: string): RequestFieldError | undefined {
  const s = value.trim();
  if (!s) return 'required';
  if (!/^\d+$/.test(s)) return 'invalid';
  const n = Number(s);
  return n < REQUEST_LIMITS.ageMin || n > REQUEST_LIMITS.ageMax ? 'invalid' : undefined;
}

function phoneError(value: string): RequestFieldError | undefined {
  const s = value.trim();
  if (!s) return 'required';
  const digits = s.replace(/[^0-9]/g, '').length;
  return PHONE_RE.test(s) && digits >= REQUEST_LIMITS.phoneMinDigits ? undefined : 'invalid';
}

function emailError(value: string): RequestFieldError | undefined {
  const s = value.trim();
  if (!s) return 'required';
  return s.length <= REQUEST_LIMITS.emailMax && EMAIL_RE.test(s) ? undefined : 'invalid';
}

function descriptionError(value: string): RequestFieldError | undefined {
  const n = value.trim().length;
  if (n === 0) return 'required';
  if (n < REQUEST_LIMITS.descriptionMin) return 'tooShort';
  return n > REQUEST_LIMITS.descriptionMax ? 'tooLong' : undefined;
}

export type GuardianRole = 'none' | 'submitsForChild' | 'consents';

/** Who the guardian is for this age; 'none' for an adult or an age that is not a valid number yet. */
export function guardianRole(age: string): GuardianRole {
  if (ageError(age)) return 'none';
  const n = Number(age.trim());
  if (n >= REQUEST_LIMITS.adultAge) return 'none';
  return n < REQUEST_LIMITS.ownRequestAge ? 'submitsForChild' : 'consents';
}

export function validateRequest(f: RequestForm): RequestErrors {
  const minor = guardianRole(f.age) !== 'none';
  const checks: Record<keyof RequestForm, RequestFieldError | undefined> = {
    firstName: nameError(f.firstName),
    lastName: nameError(f.lastName),
    age: ageError(f.age),
    phone: phoneError(f.phone),
    email: emailError(f.email),
    description: descriptionError(f.description),
    guardianName: minor ? nameError(f.guardianName) : undefined,
    guardianPhone: minor ? phoneError(f.guardianPhone) : undefined,
    guardianConsent: minor && !f.guardianConsent ? 'required' : undefined,
  };
  return Object.fromEntries(Object.entries(checks).filter(([, e]) => e)) as RequestErrors;
}

/** First word is the first name, the rest the last name. */
export function splitFullName(full: string | null): { firstName: string; lastName: string } {
  const words = (full ?? '').trim().split(/\s+/).filter(Boolean);
  return { firstName: words[0] ?? '', lastName: words.slice(1).join(' ') };
}

/** `tel:` link from a stored phone: only digits and a leading `+` survive. */
export function telHref(phone: string): string {
  const s = phone.trim();
  return `tel:${s.startsWith('+') ? '+' : ''}${s.replace(/\D/g, '')}`;
}

/** `mailto:` link from a stored e-mail: each side of the `@` is percent-encoded, so `?`, `&`, `#` cannot add headers. */
export function mailtoHref(email: string): string {
  const s = email.trim();
  const at = s.lastIndexOf('@');
  if (at < 0) return `mailto:${encodeURIComponent(s)}`;
  return `mailto:${encodeURIComponent(s.slice(0, at))}@${encodeURIComponent(s.slice(at + 1))}`;
}
