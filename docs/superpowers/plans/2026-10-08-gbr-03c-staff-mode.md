# GBR Plan 3c — Staff mode in the mobile app Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** GBR experts and super admins work on submitted applications from the mobile app — a fifth "Work" tab behind TOTP MFA with a queue, case view, in-app evidence viewer with assessment and comments, evidence requests, expert reviews, expert assignment and final decisions — and the dev-only demo approval is removed.

**Architecture:** Everything lives in `mobile/` on top of the existing backend (RLS, `assign_expert`, `request_additional_evidence`, `submit_expert_review`, `evidence_comments`, `witness_statement_audit`, Edge Function `decide`). A unit-tested library layer `mobile/src/lib/staff/` holds the logic as pure functions plus thin Supabase calls; screens under `mobile/src/app/staff/` and `mobile/src/app/(tabs)/work.tsx` stay thin.

**Tech Stack:** Expo SDK 57 (React Native 0.86, Expo Router, React Compiler), TypeScript, `@supabase/supabase-js@2.117` (`auth.mfa`), `react-native-svg` (`SvgXml` for the QR), `expo-video` (new), `expo-web-browser`, `react-i18next`, Jest (`jest-expo`, compiled with React Compiler).

**Spec:** `docs/superpowers/specs/2026-10-08-gbr-staff-mode-design.md`. Mockups: `docs/design/mockup/Staff.html` (screens 1–8), `docs/design/mockup/StaffActions.html` (screens 9–14). Backend contracts: `docs/superpowers/notes/2026-10-04-database-handoff.md`, `docs/superpowers/notes/2026-10-04-edge-functions-handoff.md`. Applicant app: `docs/superpowers/notes/2026-10-05-applicant-app-handoff.md`.

## Global Constraints

- App lives in `mobile/` (Expo SDK 57, Expo Router with root `src/app`, TypeScript strict). Install Expo packages with `npx expo install <pkg>`; on this machine it fails with npm `EALLOWSCRIPTS` but still writes the right version into `package.json` — run `npm install` afterwards.
- **No changes to `supabase/migrations/` or `supabase/functions/`.** Outside `mobile/` only `supabase/demo/02_demo_flow.sql` (Task 8) and docs change.
- Design: `mobile/src/theme.ts` tokens (navy `#0B1F3A`, red `#C8102E`, background `#F5F7FA`, muted `#566275`, Unbounded headings, Manrope text) and the mockups. Reuse `mobile/src/components/ui.tsx` (`Button`, `Field`, `Chip`, `Badge`, `InfoBox`, `ErrorText`) and `ScreenHeader`.
- Every user-visible string goes through i18n (`t('…')`, or `i18n.t` outside components). Add every new key to **both** `mobile/src/locales/en.json` and `mobile/src/locales/ru.json` (a test checks parity; another fails on Cyrillic literals in `mobile/src/**/*.{ts,tsx}` outside `src/locales/`). Edit the JSON files with a Node script (`JSON.parse` → merge → `JSON.stringify(j, null, 2) + '\n'`) to keep their formatting.
- Errors are shown with `errorMessage(e)` (`mobile/src/lib/errors.ts`): it uses `FunctionError.code`, an upper-snake `Error.message` (e.g. `new Error('MFA_CODE_INVALID')`), or `PG_<code>`. Never show raw server text.
- Staff never see staff names except super admins in the expert list. Applicants see every staff author as "GBR". Never `select('*')` on `witness_statements`; never join `profiles` to label messages or comments.
- Server actions: Edge Functions through `callFunction()` (`mobile/src/lib/functions.ts`), database functions through `supabase.rpc`. The server is the source of truth for permissions; client-side checks only hide buttons.
- React Compiler caches argument-free calls for a whole mount: derive render values from props, state or hook results, never from module-level getters (see the `LanguagePicker` fix in 3b).
- Tests: `cd mobile && npm test`, `npx tsc --noEmit`, `npx expo export --platform web --output-dir /tmp/gbr-web-export` must pass at the end of every task. `tsc` checks routes against `mobile/.expo/types/router.d.ts`, which only `expo start` regenerates: after adding a route, start Expo web once (`cd mobile && CI=1 npx expo start --web --port 8090`, wait until `.expo/types/router.d.ts` contains the new route, stop it) before `tsc`.
- Manual checks run on Expo web, port 8090, with `EXPO_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321` (the `.claude/launch.json` config `gbr-mobile-web-loopback`), local stack `supabase start`, and `npm run fn:serve` when Edge Functions are involved.
- Commits end with a blank line and `Co-Authored-By: <model> <noreply@anthropic.com>`.

## File Structure

```
mobile/src/
  lib/staff/
    roles.ts            # StaffRole, StaffKind, staffKind(), loadStaffRoles(), useStaffKind()
    mfa.ts              # mfaStep(), loadMfaState(), qrSvg(), startEnroll(), verifyCode(), mfaError()
    queue.ts            # QueueApp, Bucket, toQueueApp(), bucketOf(), bucketsFor(), daysInReview(), loadQueue()
    experts.ts          # Expert, countOpen(), loadExperts(), assignExpert()
    case.ts             # StaffCase, CaseFile, CaseWitness, assembleFiles(), assembleWitnesses(), formatBytes(), loadStaffCase(), witnessAudit()
    evidence.ts         # viewerKind(), signedUrl(), setAssessment(), addComment(), loadComments()
    permissions.ts      # canAssess(), availableActions()
    actions.ts          # dueAt(), requestEvidence(), submitReview(), decideApprove(), decideReject()
    __tests__/*.test.ts
  lib/assessment.ts     # assessmentBadge() — shared by staff and applicant screens
  lib/confirm.ts        # confirmAsync() — Alert on native, window.confirm on web
  lib/messages.ts       # + markMessagesRead(appId, userId, onlyFrom?), senderLabel()
  components/staff/
    MfaGate.tsx  StaffQueue.tsx  QueueCard.tsx  ExpertPicker.tsx  WitnessCard.tsx
    ActionsPanel.tsx  RequestEvidenceForm.tsx  ReviewForm.tsx  RejectForm.tsx
  components/EvidenceUploader.tsx   # + assessment badge and GBR comments for applicants
  components/Icon.tsx               # + 'briefcase', 'lock'
  app/(tabs)/_layout.tsx            # + Work tab (hidden for non-staff)
  app/(tabs)/work.tsx
  app/staff/case/[id].tsx
  app/staff/evidence/[fileId].tsx
  app/application/[id]/messages.tsx # staff labels, applicant-only read marking
  app/application/[id]/status.tsx   # demo button removed
```

### Test conventions

- Unit tests live in `mobile/src/lib/staff/__tests__/` (and `mobile/src/lib/__tests__/` for shared libs); they never touch the network — `supabase` and `callFunction` are mocked with `jest.mock`. Variables used inside a `jest.mock` factory must be named `mock…` (babel-jest rule).
- A chainable Supabase query mock records each call so a test can assert the filters:

```ts
const mockCalls: [string, unknown[]][] = [];
function mockChain(result: unknown) {
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'update', 'insert', 'eq', 'neq', 'is', 'in', 'not', 'order', 'limit', 'maybeSingle', 'single']) {
    chain[m] = (...args: unknown[]) => { mockCalls.push([m, args]); return chain; };
  }
  chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve);
  return chain;
}
```

---
### Task 1: Staff roles and the Work tab

**Files:**
- Create: `mobile/src/lib/staff/roles.ts`, `mobile/src/lib/staff/__tests__/roles.test.ts`, `mobile/src/app/(tabs)/work.tsx`
- Modify: `mobile/src/app/(tabs)/_layout.tsx`, `mobile/src/components/Icon.tsx`, locale files

**Interfaces:**
- Consumes: `useSession()` (`lib/session.ts`), `supabase`.
- Produces: `type StaffRole = Database['public']['Enums']['staff_role']`; `interface StaffKind { isAdmin: boolean; isExpert: boolean }`; `staffKind(roles: readonly StaffRole[]): StaffKind | null`; `loadStaffRoles(userId: string): Promise<StaffRole[]>`; `useStaffKind(): { userId: string | null; kind: StaffKind | null; loading: boolean }`; icons `'briefcase'` and `'lock'`.

- [ ] **Step 1: Write the failing test** — `mobile/src/lib/staff/__tests__/roles.test.ts`:

```ts
jest.mock('../../supabase', () => ({ supabase: {} }));
import { staffKind } from '../roles';

test('only experts and super admins get staff mode', () => {
  expect(staffKind([])).toBeNull();
  expect(staffKind(['committee', 'finance', 'country_officer'])).toBeNull();
  expect(staffKind(['expert'])).toEqual({ isAdmin: false, isExpert: true });
  expect(staffKind(['super_admin'])).toEqual({ isAdmin: true, isExpert: false });
  expect(staffKind(['expert', 'super_admin', 'committee'])).toEqual({ isAdmin: true, isExpert: true });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd mobile && npx jest roles`
Expected: FAIL — `Cannot find module '../roles'`.

- [ ] **Step 3: Implement** — `mobile/src/lib/staff/roles.ts`:

```ts
import { useEffect, useState } from 'react';
import type { Database } from '../../../../shared/database.types';
import { useSession } from '../session';
import { supabase } from '../supabase';

export type StaffRole = Database['public']['Enums']['staff_role'];
export interface StaffKind { isAdmin: boolean; isExpert: boolean }

/** Staff mode is for experts and super admins; other staff roles stay in Studio until sub-project 2. */
export function staffKind(roles: readonly StaffRole[]): StaffKind | null {
  const isAdmin = roles.includes('super_admin');
  const isExpert = roles.includes('expert');
  return isAdmin || isExpert ? { isAdmin, isExpert } : null;
}

/** Own staff_roles rows are readable at aal1, so the tab can appear before MFA. */
export async function loadStaffRoles(userId: string): Promise<StaffRole[]> {
  const { data, error } = await supabase.from('staff_roles').select('role').eq('user_id', userId);
  if (error) throw error;
  return (data ?? []).map((r) => r.role);
}

export function useStaffKind(): { userId: string | null; kind: StaffKind | null; loading: boolean } {
  const { session, loading: sessionLoading } = useSession();
  const userId = session?.user.id ?? null;
  const [state, setState] = useState<{ userId: string | null; kind: StaffKind | null }>({ userId: null, kind: null });
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (sessionLoading) return;
    if (!userId) {
      setState({ userId: null, kind: null });
      setLoaded(true);
      return;
    }
    let active = true;
    setLoaded(false);
    loadStaffRoles(userId)
      .then((roles) => { if (active) setState({ userId, kind: staffKind(roles) }); })
      .catch(() => { if (active) setState({ userId, kind: null }); })
      .finally(() => { if (active) setLoaded(true); });
    return () => { active = false; };
  }, [userId, sessionLoading]);

  const current = state.userId === userId;
  return { userId, kind: current ? state.kind : null, loading: sessionLoading || !loaded || !current };
}
```

- [ ] **Step 4: Icons** — in `mobile/src/components/Icon.tsx` extend `IconName` with `'briefcase' | 'lock'` and add before the `chevron` line:

```tsx
      {name === 'briefcase' && (
        <>
          <Rect x={3} y={7} width={18} height={13} rx={2} />
          <Path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
        </>
      )}
      {name === 'lock' && (
        <>
          <Rect x={4} y={11} width={16} height={10} rx={2} />
          <Path d="M8 11V7a4 4 0 0 1 8 0v4" />
        </>
      )}
```

- [ ] **Step 5: Work tab** — in `mobile/src/app/(tabs)/_layout.tsx`:

```tsx
import { useStaffKind } from '../../lib/staff/roles';

const tabs: { name: string; title: string; icon: IconName; staffOnly?: boolean }[] = [
  { name: 'index', title: 'home', icon: 'home' },
  { name: 'records', title: 'records', icon: 'book' },
  { name: 'verify', title: 'verify', icon: 'shield' },
  { name: 'cabinet', title: 'cabinet', icon: 'user' },
  { name: 'work', title: 'work', icon: 'briefcase', staffOnly: true },
];
```

Inside `TabsLayout` add `const { kind } = useStaffKind();` and in the `Tabs.Screen` options add `href: tab.staffOnly && !kind ? null : undefined` (Expo Router hides a tab whose `href` is `null`).

`mobile/src/app/(tabs)/work.tsx` (Task 2 wraps the body in `MfaGate`, Task 3 replaces it with the queue):

```tsx
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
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
        <Badge label={t(kind.isAdmin ? 'staff.role.admin' : 'staff.role.expert')} fg={colors.muted} bg={colors.chip} />
      </View>
    </SafeAreaView>
  );
}
```

Keys (en / ru): `tabs.work` "Work" / "Работа"; `staff.title` "Work" / "Работа"; `staff.noAccess` "This section is for GBR staff." / "Этот раздел — для сотрудников GBR."; `staff.role.admin` "Super admin" / "Супер-админ"; `staff.role.expert` "Expert" / "Эксперт".

- [ ] **Step 6: Run tests and checks**

Run: `cd mobile && npm test && npx tsc --noEmit && npx expo export --platform web --output-dir /tmp/gbr-web-export`
Expected: all PASS (1 new test).

Manual: sign in as a plain applicant → four tabs. Grant a role (Studio SQL as postgres: `insert into public.staff_roles (user_id, role) select id, 'expert' from auth.users where email = '<email>';`), reload → fifth tab "Work" with the "Expert" badge.

- [ ] **Step 7: Commit**

```bash
git add mobile && git commit -m "feat(mobile): staff roles and the Work tab"
```

---
### Task 2: TOTP MFA gate

**Files:**
- Create: `mobile/src/lib/staff/mfa.ts`, `mobile/src/lib/staff/__tests__/mfa.test.ts`, `mobile/src/components/staff/MfaGate.tsx`
- Modify: `mobile/src/app/(tabs)/work.tsx`, locale files

**Interfaces:**
- Consumes: `supabase.auth.mfa` (`getAuthenticatorAssuranceLevel`, `listFactors`, `enroll`, `unenroll`, `challengeAndVerify`), `errorMessage`.
- Produces: `type MfaStep = 'enroll' | 'verify' | 'ready'`; `interface MfaState { step: MfaStep; factorId: string | null }`; `interface FactorLike { id: string; factor_type: string; status: string }`; `mfaStep(currentLevel: string | null, factors: FactorLike[]): MfaState`; `loadMfaState(): Promise<MfaState>`; `qrSvg(dataUrl: string): string`; `interface Enrollment { factorId: string; qr: string; secret: string }`; `startEnroll(now?: number): Promise<Enrollment>`; `verifyCode(factorId: string, code: string): Promise<void>`; `mfaError(e: unknown): unknown`; `<MfaGate>{children}</MfaGate>` renders children only at aal2.

- [ ] **Step 1: Write the failing test** — `mobile/src/lib/staff/__tests__/mfa.test.ts`:

```ts
import { mfaError, mfaStep, qrSvg, startEnroll, verifyCode } from '../mfa';

const mockMfa = {
  listFactors: jest.fn(),
  unenroll: jest.fn(async () => ({ data: {}, error: null })),
  enroll: jest.fn(),
  challengeAndVerify: jest.fn(),
};
// getter: the factory runs before `mockMfa` is initialised, so read it lazily
jest.mock('../../supabase', () => ({ supabase: { auth: { get mfa() { return mockMfa; } } } }));

const totp = (id: string, status: string) => ({ id, factor_type: 'totp', status });

test('mfaStep: aal2 is ready, a verified factor asks for a code, otherwise enrol', () => {
  expect(mfaStep('aal2', [totp('f1', 'verified')])).toEqual({ step: 'ready', factorId: 'f1' });
  expect(mfaStep('aal1', [totp('f0', 'unverified'), totp('f1', 'verified')])).toEqual({ step: 'verify', factorId: 'f1' });
  expect(mfaStep('aal1', [totp('f0', 'unverified')])).toEqual({ step: 'enroll', factorId: null });
  expect(mfaStep(null, [])).toEqual({ step: 'enroll', factorId: null });
});

test('qrSvg strips the data-URL prefix and decodes encoded SVG', () => {
  expect(qrSvg('data:image/svg+xml;utf-8,<svg a="1"/>')).toBe('<svg a="1"/>');
  expect(qrSvg('data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E')).toBe('<svg/>');
});

test('startEnroll removes abandoned unverified factors first', async () => {
  mockMfa.listFactors.mockResolvedValue({ data: { all: [totp('old', 'unverified'), totp('keep', 'verified')] }, error: null });
  mockMfa.enroll.mockResolvedValue({ data: { id: 'new', totp: { qr_code: 'data:image/svg+xml;utf-8,<svg/>', secret: 'ABC' } }, error: null });
  expect(await startEnroll(42)).toEqual({ factorId: 'new', qr: '<svg/>', secret: 'ABC' });
  expect(mockMfa.unenroll).toHaveBeenCalledTimes(1);
  expect(mockMfa.unenroll).toHaveBeenCalledWith({ factorId: 'old' });
  expect(mockMfa.enroll).toHaveBeenCalledWith({ factorType: 'totp', friendlyName: 'GBR 42' });
});

test('verifyCode rejects malformed codes locally and maps server errors', async () => {
  await expect(verifyCode('f1', '12 34')).rejects.toThrow('MFA_CODE_INVALID');
  expect(mockMfa.challengeAndVerify).not.toHaveBeenCalled();
  mockMfa.challengeAndVerify.mockResolvedValue({ data: null, error: { code: 'mfa_verification_failed', message: 'Invalid TOTP code entered' } });
  await expect(verifyCode('f1', '123 456')).rejects.toThrow('MFA_CODE_INVALID');
  expect(mockMfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'f1', code: '123456' });
  expect((mfaError({ code: 'mfa_challenge_expired' }) as Error).message).toBe('MFA_CODE_EXPIRED');
  const other = { code: 'something_else' };
  expect(mfaError(other)).toBe(other);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd mobile && npx jest mfa`
Expected: FAIL — `Cannot find module '../mfa'`.

- [ ] **Step 3: Implement** — `mobile/src/lib/staff/mfa.ts`:

```ts
import { supabase } from '../supabase';

export type MfaStep = 'enroll' | 'verify' | 'ready';
export interface MfaState { step: MfaStep; factorId: string | null }
export interface FactorLike { id: string; factor_type: string; status: string }
export interface Enrollment { factorId: string; qr: string; secret: string }

export function mfaStep(currentLevel: string | null, factors: FactorLike[]): MfaState {
  const verified = factors.find((f) => f.factor_type === 'totp' && f.status === 'verified');
  if (currentLevel === 'aal2') return { step: 'ready', factorId: verified?.id ?? null };
  return verified ? { step: 'verify', factorId: verified.id } : { step: 'enroll', factorId: null };
}

export async function loadMfaState(): Promise<MfaState> {
  const [aal, factors] = await Promise.all([
    supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
    supabase.auth.mfa.listFactors(),
  ]);
  if (aal.error) throw aal.error;
  if (factors.error) throw factors.error;
  return mfaStep(aal.data.currentLevel, factors.data.all);
}

/** Auth returns the QR as `data:image/svg+xml;utf-8,<svg…>`; SvgXml needs the bare markup. */
export function qrSvg(dataUrl: string): string {
  const raw = dataUrl.replace(/^data:image\/svg\+xml;(?:charset=)?utf-?8,/i, '');
  return raw.startsWith('%3C') ? decodeURIComponent(raw) : raw;
}

const MFA_CODES: Record<string, string> = {
  mfa_verification_failed: 'MFA_CODE_INVALID',
  mfa_verification_rejected: 'MFA_CODE_INVALID',
  mfa_challenge_expired: 'MFA_CODE_EXPIRED',
  over_request_rate_limit: 'RATE_LIMITED',
};

/** Auth errors carry lower-case codes; translate the ones a user can act on into error keys. */
export function mfaError(e: unknown): unknown {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' && MFA_CODES[code] ? new Error(MFA_CODES[code]) : e;
}

export async function startEnroll(now = Date.now()): Promise<Enrollment> {
  const list = await supabase.auth.mfa.listFactors();
  if (list.error) throw list.error;
  for (const f of list.data.all) {
    if (f.factor_type === 'totp' && f.status === 'unverified') await supabase.auth.mfa.unenroll({ factorId: f.id });
  }
  // friendly names must be unique per user
  const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `GBR ${now}` });
  if (error) throw mfaError(error);
  return { factorId: data.id, qr: qrSvg(data.totp.qr_code), secret: data.totp.secret };
}

export async function verifyCode(factorId: string, code: string): Promise<void> {
  const clean = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(clean)) throw new Error('MFA_CODE_INVALID');
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: clean });
  if (error) throw mfaError(error);
}
```

Note: in the test `verifyCode('f1', '12 34')` strips to `1234` (4 digits) and is rejected locally; `'123 456'` becomes `123456`.

- [ ] **Step 4: Run to verify it passes**

Run: `cd mobile && npx jest mfa`
Expected: PASS (4 tests).

- [ ] **Step 5: MfaGate** — `mobile/src/components/staff/MfaGate.tsx`:

```tsx
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { errorMessage } from '../../lib/errors';
import { loadMfaState, startEnroll, verifyCode, type Enrollment, type MfaState } from '../../lib/staff/mfa';
import { colors, fonts } from '../../theme';
import { Icon } from '../Icon';
import { Button, ErrorText, Field } from '../ui';

export function MfaGate({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [state, setState] = useState<MfaState | null>(null);
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setState(await loadMfaState());
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  if (!state) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 20 }}>
        {error ? <><ErrorText>{error}</ErrorText><Button title={t('common.retry')} onPress={refresh} /></> : <ActivityIndicator color={colors.navy} />}
      </View>
    );
  }
  if (state.step === 'ready') return <>{children}</>;

  const begin = async () => {
    setBusy(true);
    setError(null);
    try { setEnrollment(await startEnroll()); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };

  const submit = async () => {
    const factorId = state.step === 'verify' ? state.factorId : enrollment?.factorId;
    if (!factorId) return;
    setBusy(true);
    setError(null);
    try {
      await verifyCode(factorId, code);
      setCode('');
      setEnrollment(null);
      await refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const codeField = (
    <Field label={t('staff.mfa.code')} value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={7}
      autoComplete="one-time-code" textContentType="oneTimeCode" onSubmitEditing={submit} />
  );

  if (state.step === 'verify') {
    return (
      <ScrollView contentContainerStyle={{ flexGrow: 1, padding: 20, gap: 16, justifyContent: 'center' }} keyboardShouldPersistTaps="handled">
        <View style={{ alignSelf: 'center', width: 64, height: 64, borderRadius: 32, backgroundColor: colors.chip, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="lock" size={30} color={colors.navy} />
        </View>
        <Text style={{ fontFamily: fonts.heading, fontSize: 21, color: colors.navy, textAlign: 'center' }}>{t('staff.mfa.verifyTitle')}</Text>
        <Text style={{ fontFamily: fonts.regular, fontSize: 14, lineHeight: 21, color: colors.muted, textAlign: 'center' }}>{t('staff.mfa.verifyLead')}</Text>
        {codeField}
        <ErrorText>{error}</ErrorText>
        <Button title={t('staff.mfa.continue')} kind="red" onPress={submit} loading={busy} disabled={code.replace(/\s/g, '').length !== 6} />
        <Text style={{ fontFamily: fonts.regular, fontSize: 12, color: colors.muted, textAlign: 'center' }}>{t('staff.mfa.lost')}</Text>
      </ScrollView>
    );
  }

  return (
    <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }} keyboardShouldPersistTaps="handled">
      <Text style={{ fontFamily: fonts.regular, fontSize: 14, lineHeight: 21, color: colors.muted }}>{t('staff.mfa.enrollLead')}</Text>
      {enrollment ? (
        <>
          <View style={{ alignSelf: 'center', padding: 10, backgroundColor: colors.white, borderRadius: 8, borderWidth: 1, borderColor: colors.line2 }}>
            <SvgXml xml={enrollment.qr} width={180} height={180} />
          </View>
          <View style={{ gap: 6 }}>
            <Text style={{ fontFamily: fonts.bold, fontSize: 13, color: colors.navy }}>{t('staff.mfa.manualKey')}</Text>
            <Text selectable style={{ fontFamily: fonts.medium, fontSize: 14, color: colors.navy, letterSpacing: 1 }}>{enrollment.secret}</Text>
          </View>
          {codeField}
          <ErrorText>{error}</ErrorText>
          <Button title={t('staff.mfa.connect')} kind="red" onPress={submit} loading={busy} disabled={code.replace(/\s/g, '').length !== 6} />
          <Text style={{ fontFamily: fonts.regular, fontSize: 12, lineHeight: 18, color: colors.muted }}>{t('staff.mfa.otherSessions')}</Text>
        </>
      ) : (
        <>
          <ErrorText>{error}</ErrorText>
          <Button title={t('staff.mfa.enrollStart')} kind="red" onPress={begin} loading={busy} />
        </>
      )}
    </ScrollView>
  );
}
```

- [ ] **Step 6: Use it in the Work tab** — in `work.tsx`, below the header row (inside the staff `SafeAreaView`), render `<MfaGate><Text style={{ paddingHorizontal: 20, fontFamily: fonts.regular, fontSize: 14, color: colors.muted }}>{t('staff.emptyBucket')}</Text></MfaGate>` (Task 3 replaces the child with the queue). Add `import { MfaGate } from '../../components/staff/MfaGate';`.

Keys (en / ru):
- `staff.mfa.enrollLead` "To open GBR cases, connect a second factor: scan the QR code with an authenticator app (Google Authenticator, 1Password, Authy) and enter the code it shows." / "Чтобы открыть заявки GBR, подключите второй фактор: отсканируйте QR-код в приложении-аутентификаторе (Google Authenticator, 1Password, Authy) и введите показанный код."; `staff.mfa.enrollStart` "Set up the authenticator" / "Подключить аутентификатор"; `staff.mfa.manualKey` "Or enter the key manually" / "Или введите ключ вручную"; `staff.mfa.code` "Code from the app" / "Код из приложения"; `staff.mfa.connect` "Connect" / "Подключить"; `staff.mfa.otherSessions` "After connecting, you will be signed out on your other devices." / "После подключения вы выйдете из аккаунта на других устройствах."; `staff.mfa.verifyTitle` "Confirm sign-in" / "Подтвердите вход"; `staff.mfa.verifyLead` "Enter the 6-digit code from your authenticator app to open your cases." / "Введите 6-значный код из приложения-аутентификатора, чтобы открыть рабочие заявки."; `staff.mfa.continue` "Continue" / "Продолжить"; `staff.mfa.lost` "Lost access to your authenticator? Contact the GBR administrator." / "Потеряли доступ к аутентификатору? Обратитесь к администратору GBR."; `staff.emptyBucket` "Nothing here yet." / "Здесь пока пусто."
- `errors.MFA_CODE_INVALID` "Wrong code. Check that the time on your phone is set automatically and try again." / "Неверный код. Проверьте, что время на телефоне выставляется автоматически, и попробуйте снова."; `errors.MFA_CODE_EXPIRED` "The code has expired. Enter the current one." / "Код устарел. Введите текущий."

- [ ] **Step 7: Run tests and checks**

Run: `cd mobile && npm test && npx tsc --noEmit && npx expo export --platform web --output-dir /tmp/gbr-web-export`
Expected: all PASS.

Manual (Expo web 8090): staff user → Work → "Set up the authenticator" → QR and key appear. Compute the code from the key with the one-liner below (spaces in the key are fine) → "Connect" → the placeholder child shows. Sign out and in → Work asks for the code → "Continue" works; a wrong code shows the translated message.

```bash
python3 -c "import base64,hmac,struct,sys,time;s=sys.argv[1].replace(' ','').upper();k=base64.b32decode(s+'='*(-len(s)%8));h=hmac.new(k,struct.pack('>Q',int(time.time())//30),'sha1').digest();o=h[-1]&15;print('%06d'%((struct.unpack('>I',h[o:o+4])[0]&0x7fffffff)%1000000))" "<KEY>"
```

(Checked against RFC 6238: the secret `GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ` at T=59 s gives `287082`.)

- [ ] **Step 8: Commit**

```bash
git add mobile && git commit -m "feat(mobile): TOTP MFA gate for staff mode"
```

---
### Task 3: Queue

**Files:**
- Create: `mobile/src/lib/staff/queue.ts`, `mobile/src/lib/staff/experts.ts`, `mobile/src/lib/staff/__tests__/queue.test.ts`, `mobile/src/lib/staff/__tests__/experts.test.ts`, `mobile/src/components/staff/QueueCard.tsx`, `mobile/src/components/staff/StaffQueue.tsx`
- Modify: `mobile/src/app/(tabs)/work.tsx`, locale files

**Interfaces:**
- Consumes: `StaffKind` (Task 1), `MfaGate` (Task 2), `AppStatus`, `statusBadge` (`lib/applications.ts`), `loc` (`lib/records.ts`).
- Produces:
  - `type Recommendation = 'approve' | 'reject' | 'committee'`
  - `interface QueueApp { id: string; application_number: string | null; status: AppStatus; title: string | null; holder_name: string | null; country_code: string | null; submitted_at: string | null; updated_at: string; assigned_expert_id: string | null; category: string; latestRecommendation: Recommendation | null; evidenceTotal: number; evidenceAssessed: number }`
  - `type Bucket = 'todo' | 'unassigned' | 'decision' | 'review' | 'waiting' | 'finished'`
  - `toQueueApp(row: QueueRow): QueueApp`, `bucketOf(app: Pick<QueueApp, 'status' | 'assigned_expert_id' | 'latestRecommendation'>, kind: StaffKind, userId: string): Bucket | null`, `bucketsFor(kind: StaffKind): Bucket[]`, `daysInReview(submittedAt: string | null, now?: number): number`, `loadQueue(): Promise<QueueApp[]>`
  - `interface Expert { id: string; name: string; openCases: number }`, `countOpen(rows: { assigned_expert_id: string | null }[]): Map<string, number>`, `loadExperts(): Promise<Expert[]>` (super admin only)
  - `const OPEN_STATUSES: AppStatus[]` (exported from `experts.ts`)

- [ ] **Step 1: Write the failing tests**

`mobile/src/lib/staff/__tests__/queue.test.ts`:

```ts
jest.mock('../../supabase', () => ({ supabase: {} }));
import i18n from '../../i18n';
import { bucketOf, bucketsFor, daysInReview, toQueueApp } from '../queue';

beforeAll(() => i18n.changeLanguage('en'));
const admin = { isAdmin: true, isExpert: false };
const expert = { isAdmin: false, isExpert: true };
const both = { isAdmin: true, isExpert: true };
const app = (status: string, assigned: string | null = null, rec: string | null = null) =>
  ({ status, assigned_expert_id: assigned, latestRecommendation: rec } as Parameters<typeof bucketOf>[0]);

test('expert buckets', () => {
  expect(bucketOf(app('under_review', 'me'), expert, 'me')).toBe('todo');
  expect(bucketOf(app('additional_evidence', 'me'), expert, 'me')).toBe('waiting');
  expect(bucketOf(app('committee_review', 'me'), expert, 'me')).toBe('finished');
  expect(bucketOf(app('certified', 'me'), expert, 'me')).toBe('finished');
  expect(bucketOf(app('draft', 'me'), expert, 'me')).toBeNull();
});

test('super admin buckets', () => {
  expect(bucketOf(app('under_review'), admin, 'a')).toBe('unassigned');
  expect(bucketOf(app('additional_evidence'), admin, 'a')).toBe('unassigned');
  expect(bucketOf(app('additional_evidence', 'e1'), admin, 'a')).toBe('waiting');
  expect(bucketOf(app('under_review', 'e1'), admin, 'a')).toBe('review');
  expect(bucketOf(app('under_review', 'e1', 'committee'), admin, 'a')).toBe('review');
  expect(bucketOf(app('under_review', 'e1', 'approve'), admin, 'a')).toBe('decision');
  expect(bucketOf(app('under_review', 'e1', 'reject'), admin, 'a')).toBe('decision');
  expect(bucketOf(app('committee_review', 'e1'), admin, 'a')).toBe('decision');
  expect(bucketOf(app('appeal', 'e1'), admin, 'a')).toBe('review');
  expect(bucketOf(app('rejected', 'e1'), admin, 'a')).toBe('finished');
  expect(bucketOf(app('submitted'), admin, 'a')).toBeNull();
});

test('a super admin who is also the assigned expert sees the case under To do', () => {
  expect(bucketOf(app('under_review', 'me', 'approve'), both, 'me')).toBe('todo');
  expect(bucketsFor(both)).toEqual(['todo', 'unassigned', 'decision', 'review', 'waiting', 'finished']);
  expect(bucketsFor(admin)).toEqual(['unassigned', 'decision', 'review', 'waiting', 'finished']);
  expect(bucketsFor(expert)).toEqual(['todo', 'waiting', 'finished']);
});

test('toQueueApp takes the latest review and counts assessed evidence', () => {
  const q = toQueueApp({
    id: 'a1', application_number: 'APP-1', status: 'under_review', title: 'T', holder_name: 'H', country_code: 'KZ',
    submitted_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-02T00:00:00Z', assigned_expert_id: 'e1',
    record_categories: { name: { en: 'Sport', ru: 'Спорт' } },
    expert_reviews: [
      { recommendation: 'committee', created_at: '2026-10-03T00:00:00Z' },
      { recommendation: 'approve', created_at: '2026-10-05T00:00:00Z' },
    ],
    evidence_files: [{ status: 'accepted' }, { status: 'rejected' }, { status: 'uploaded' }, { status: 'superseded' }],
  });
  expect(q.category).toBe('Sport');
  expect(q.latestRecommendation).toBe('approve');
  expect([q.evidenceAssessed, q.evidenceTotal]).toEqual([2, 3]);
});

test('daysInReview counts whole days and never goes negative', () => {
  const now = Date.parse('2026-10-08T12:00:00Z');
  expect(daysInReview('2026-10-02T13:00:00Z', now)).toBe(5);
  expect(daysInReview('2026-10-09T00:00:00Z', now)).toBe(0);
  expect(daysInReview(null, now)).toBe(0);
});
```

`mobile/src/lib/staff/__tests__/experts.test.ts`:

```ts
jest.mock('../../supabase', () => ({ supabase: {} }));
import { countOpen } from '../experts';

test('countOpen counts cases per assigned expert and skips unassigned ones', () => {
  const m = countOpen([{ assigned_expert_id: 'e1' }, { assigned_expert_id: 'e2' }, { assigned_expert_id: 'e1' }, { assigned_expert_id: null }]);
  expect(m.get('e1')).toBe(2);
  expect(m.get('e2')).toBe(1);
  expect(m.size).toBe(2);
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd mobile && npx jest queue experts`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement**

`mobile/src/lib/staff/queue.ts`:

```ts
import type { AppStatus } from '../applications';
import { loc } from '../records';
import { supabase } from '../supabase';
import type { StaffKind } from './roles';

export type Recommendation = 'approve' | 'reject' | 'committee';
export type Bucket = 'todo' | 'unassigned' | 'decision' | 'review' | 'waiting' | 'finished';

export interface QueueApp {
  id: string;
  application_number: string | null;
  status: AppStatus;
  title: string | null;
  holder_name: string | null;
  country_code: string | null;
  submitted_at: string | null;
  updated_at: string;
  assigned_expert_id: string | null;
  category: string;
  latestRecommendation: Recommendation | null;
  evidenceTotal: number;
  evidenceAssessed: number;
}

export interface QueueRow extends Omit<QueueApp, 'category' | 'latestRecommendation' | 'evidenceTotal' | 'evidenceAssessed'> {
  record_categories: { name: unknown } | null;
  expert_reviews: { recommendation: Recommendation; created_at: string }[] | null;
  evidence_files: { status: string }[] | null;
}

const FINISHED: AppStatus[] = ['approved', 'rejected', 'certified'];
const HIDDEN: AppStatus[] = ['draft', 'submitted', 'pre_check'];

export function toQueueApp(r: QueueRow): QueueApp {
  const { record_categories, expert_reviews, evidence_files, ...rest } = r;
  const latest = [...(expert_reviews ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const files = (evidence_files ?? []).filter((f) => f.status !== 'superseded');
  return {
    ...rest,
    category: loc(record_categories?.name, ''),
    latestRecommendation: latest?.recommendation ?? null,
    evidenceTotal: files.length,
    evidenceAssessed: files.filter((f) => f.status === 'accepted' || f.status === 'rejected').length,
  };
}

export function bucketOf(app: Pick<QueueApp, 'status' | 'assigned_expert_id' | 'latestRecommendation'>, kind: StaffKind, userId: string): Bucket | null {
  const s = app.status;
  if (HIDDEN.includes(s)) return null;
  if (kind.isExpert && app.assigned_expert_id === userId && s === 'under_review') return 'todo';
  if (FINISHED.includes(s)) return 'finished';
  if (kind.isAdmin) {
    if ((s === 'under_review' || s === 'additional_evidence') && !app.assigned_expert_id) return 'unassigned';
    if (s === 'committee_review') return 'decision';
    if (s === 'under_review' && (app.latestRecommendation === 'approve' || app.latestRecommendation === 'reject')) return 'decision';
    if (s === 'additional_evidence') return 'waiting';
    return 'review';
  }
  if (s === 'additional_evidence') return 'waiting';
  // committee, appeal: the expert's part is done
  return 'finished';
}

export function bucketsFor(kind: StaffKind): Bucket[] {
  if (!kind.isAdmin) return ['todo', 'waiting', 'finished'];
  return [...(kind.isExpert ? (['todo'] as Bucket[]) : []), 'unassigned', 'decision', 'review', 'waiting', 'finished'];
}

export function daysInReview(submittedAt: string | null, now = Date.now()): number {
  if (!submittedAt) return 0;
  return Math.max(0, Math.floor((now - Date.parse(submittedAt)) / 86400000));
}

export async function loadQueue(): Promise<QueueApp[]> {
  const { data, error } = await supabase.from('applications')
    .select('id, application_number, status, title, holder_name, country_code, submitted_at, updated_at, assigned_expert_id, record_categories(name), expert_reviews(recommendation, created_at), evidence_files(status)')
    .not('status', 'in', `(${HIDDEN.join(',')})`)
    .order('submitted_at', { ascending: true })
    .limit(200);
  if (error) throw error;
  return ((data ?? []) as unknown as QueueRow[]).map(toQueueApp);
}
```

`mobile/src/lib/staff/experts.ts` (Task 4 adds `assignExpert`):

```ts
import type { AppStatus } from '../applications';
import i18n from '../i18n';
import { supabase } from '../supabase';

export interface Expert { id: string; name: string; openCases: number }
export const OPEN_STATUSES: AppStatus[] = ['under_review', 'additional_evidence', 'committee_review'];

export function countOpen(rows: { assigned_expert_id: string | null }[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of rows) if (r.assigned_expert_id) m.set(r.assigned_expert_id, (m.get(r.assigned_expert_id) ?? 0) + 1);
  return m;
}

/** Super admin only: other staff cannot read staff_roles or profiles of colleagues. */
export async function loadExperts(): Promise<Expert[]> {
  const { data: roles, error } = await supabase.from('staff_roles').select('user_id').eq('role', 'expert');
  if (error) throw error;
  const ids = (roles ?? []).map((r) => r.user_id);
  if (!ids.length) return [];
  const [profiles, open] = await Promise.all([
    supabase.from('profiles').select('id, full_name').in('id', ids),
    supabase.from('applications').select('assigned_expert_id').in('status', OPEN_STATUSES).in('assigned_expert_id', ids),
  ]);
  if (profiles.error) throw profiles.error;
  if (open.error) throw open.error;
  const names = new Map((profiles.data ?? []).map((p) => [p.id, p.full_name]));
  const counts = countOpen(open.data ?? []);
  return ids
    .map((id) => ({ id, name: names.get(id)?.trim() || i18n.t('staff.unnamedExpert'), openCases: counts.get(id) ?? 0 }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
```

- [ ] **Step 4: Run to verify they pass**

Run: `cd mobile && npx jest queue experts`
Expected: PASS (6 tests).

- [ ] **Step 5: Card and queue components**

`mobile/src/components/staff/QueueCard.tsx`:

```tsx
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { statusBadge } from '../../lib/applications';
import { daysInReview, type QueueApp, type Recommendation } from '../../lib/staff/queue';
import { colors, fonts, shadow } from '../../theme';
import { Badge } from '../ui';

export const RECOMMENDATION_COLORS: Record<Recommendation, { fg: string; bg: string }> = {
  approve: { fg: colors.success, bg: colors.successBg },
  reject: { fg: colors.redDark, bg: '#FBE4E8' },
  committee: { fg: colors.warning, bg: colors.warningBg },
};

export function QueueCard({ app, isAdmin, expertName, onPress }: { app: QueueApp; isAdmin: boolean; expertName: string | null; onPress: () => void }) {
  const { t } = useTranslation();
  const badge = statusBadge(app.status);
  const meta = [app.category, app.country_code, app.holder_name].filter(Boolean).join(' · ');
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={{ backgroundColor: colors.white, borderRadius: 18, padding: 16, gap: 8, ...shadow }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <Text style={{ fontFamily: fonts.bold, fontSize: 12, color: colors.muted }}>{app.application_number}</Text>
        <Badge label={badge.label} fg={badge.fg} bg={badge.bg} />
      </View>
      <Text style={{ fontFamily: fonts.bold, fontSize: 16, lineHeight: 21, color: colors.navy }}>{app.title ?? t('common.untitled')}</Text>
      <Text style={{ fontFamily: fonts.regular, fontSize: 12, color: colors.muted }}>{meta}</Text>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        {isAdmin ? (
          app.assigned_expert_id
            ? <Text style={{ fontFamily: fonts.semibold, fontSize: 12, color: colors.navy }}>{expertName ?? t('staff.unnamedExpert')}</Text>
            : <Text style={{ fontFamily: fonts.bold, fontSize: 12, color: colors.redDark }}>{t('staff.noExpert')}</Text>
        ) : (
          <Text style={{ fontFamily: fonts.regular, fontSize: 12, color: colors.muted }}>{t('staff.evidenceProgress', { done: app.evidenceAssessed, total: app.evidenceTotal })}</Text>
        )}
        <Text style={{ fontFamily: fonts.regular, fontSize: 12, color: colors.muted }}>{t('staff.days', { count: daysInReview(app.submitted_at) })}</Text>
      </View>
      {isAdmin && app.latestRecommendation && (
        <Badge label={t(`staff.recommendation.${app.latestRecommendation}`)} {...RECOMMENDATION_COLORS[app.latestRecommendation]} />
      )}
    </Pressable>
  );
}
```

`mobile/src/components/staff/StaffQueue.tsx`:

```tsx
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, RefreshControl, ScrollView, Text, View } from 'react-native';
import { errorMessage } from '../../lib/errors';
import { loadExperts } from '../../lib/staff/experts';
import { bucketOf, bucketsFor, loadQueue, type Bucket, type QueueApp } from '../../lib/staff/queue';
import type { StaffKind } from '../../lib/staff/roles';
import { colors, fonts } from '../../theme';
import { Chip, ErrorText } from '../ui';
import { QueueCard } from './QueueCard';

export function StaffQueue({ userId, kind }: { userId: string; kind: StaffKind }) {
  const { t } = useTranslation();
  const router = useRouter();
  const buckets = bucketsFor(kind);
  const [bucket, setBucket] = useState<Bucket>(buckets[0]);
  const [apps, setApps] = useState<QueueApp[] | null>(null);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [queue, experts] = await Promise.all([loadQueue(), kind.isAdmin ? loadExperts() : Promise.resolve([])]);
      setApps(queue);
      setNames(new Map(experts.map((e) => [e.id, e.name])));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [kind.isAdmin]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const refresh = async () => { setRefreshing(true); await load(); setRefreshing(false); };

  const grouped = new Map<Bucket, QueueApp[]>(buckets.map((b) => [b, []]));
  for (const a of apps ?? []) {
    const b = bucketOf(a, kind, userId);
    if (b && grouped.has(b)) grouped.get(b)!.push(a);
  }
  // finished: newest first, latest 50
  grouped.set('finished', (grouped.get('finished') ?? []).sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 50));
  const list = grouped.get(bucket) ?? [];

  return (
    <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 0, gap: 14 }} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {buckets.map((b) => (
          <Chip key={b} label={`${t(`staff.bucket.${b}`)}${b === 'finished' ? '' : ` · ${grouped.get(b)?.length ?? 0}`}`} active={bucket === b} onPress={() => setBucket(b)} />
        ))}
      </ScrollView>
      <ErrorText>{error}</ErrorText>
      {apps === null && !error && <ActivityIndicator color={colors.navy} />}
      {apps !== null && list.length === 0 && <Text style={{ fontFamily: fonts.regular, fontSize: 14, color: colors.muted }}>{t('staff.emptyBucket')}</Text>}
      <View style={{ gap: 12 }}>
        {list.map((a) => (
          <QueueCard key={a.id} app={a} isAdmin={kind.isAdmin} expertName={a.assigned_expert_id ? names.get(a.assigned_expert_id) ?? null : null}
            onPress={() => router.push({ pathname: '/staff/case/[id]', params: { id: a.id } })} />
        ))}
      </View>
    </ScrollView>
  );
}
```

In `work.tsx` replace the `MfaGate` child with `<StaffQueue userId={userId} kind={kind} />` (import it). The route `/staff/case/[id]` arrives in Task 4: until then add a minimal `mobile/src/app/staff/case/[id].tsx` that Task 4 overwrites:

```tsx
import { useLocalSearchParams } from 'expo-router';
import { Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../../../components/ScreenHeader';
import { colors, fonts } from '../../../theme';

export default function StaffCaseScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <SafeAreaView style={{ flex: 1, padding: 20, backgroundColor: colors.bg }}>
      <ScreenHeader />
      <Text style={{ fontFamily: fonts.bold, fontSize: 13, color: colors.muted }}>{id}</Text>
    </SafeAreaView>
  );
}
```

Keys (en / ru): `staff.bucket.todo` "To do" / "К работе"; `.unassigned` "Unassigned" / "Без эксперта"; `.decision` "Awaiting decision" / "Ждут решения"; `.review` "In review" / "На рассмотрении"; `.waiting` "Waiting for applicant" / "Ждут заявителя"; `.finished` "Finished" / "Завершённые"; `staff.noExpert` "No expert assigned" / "Эксперт не назначен"; `staff.unnamedExpert` "Expert without a name" / "Эксперт без имени"; `staff.evidenceProgress` "Evidence assessed: {{done}} of {{total}}" / "Доказательства оценены: {{done}} из {{total}}"; `staff.days` "in review: {{count}} d" / "в работе: {{count}} дн."; `staff.recommendation.approve` "Recommends approval" / "Рекомендует одобрить"; `.reject` "Recommends rejection" / "Рекомендует отклонить"; `.committee` "Referred to the committee" / "Передано комиссии". No plural suffixes anywhere in this plan: `locales.test.ts` requires identical key sets in en and ru, and Russian plurals would add `_few`/`_many` keys — counts use neutral wording instead.

- [ ] **Step 6: Run tests and checks**

Run: start Expo web once for the new route types, then `cd mobile && npm test && npx tsc --noEmit && npx expo export --platform web --output-dir /tmp/gbr-web-export`
Expected: all PASS (6 new tests).

Manual: as super admin (after MFA) the "Unassigned" chip lists submitted cases oldest first with "No expert assigned"; as an expert with no assigned case "To do · 0" shows "Nothing here yet."

- [ ] **Step 7: Commit**

```bash
git add mobile && git commit -m "feat(mobile): staff queue with role-based buckets"
```

---
### Task 4: Case view and expert assignment

**Files:**
- Create: `mobile/src/lib/staff/case.ts`, `mobile/src/lib/staff/__tests__/case.test.ts`, `mobile/src/components/staff/WitnessCard.tsx`, `mobile/src/components/staff/ExpertPicker.tsx`
- Modify: `mobile/src/app/staff/case/[id].tsx` (rewrite), `mobile/src/lib/staff/experts.ts` (+ `assignExpert`), `mobile/src/lib/staff/__tests__/experts.test.ts`, locale files

**Interfaces:**
- Consumes: `useStaffKind` (Task 1), `Recommendation` (Task 3), `RECOMMENDATION_COLORS` (`components/staff/QueueCard.tsx`), `loadExperts`, `Expert` (Task 3), `buildTimeline` (`lib/cases.ts`), `statusBadge`, `formatMoney`, `evidenceLabel`, `Application`, `EvidenceType` (`lib/applications.ts`), `formatDate` (`lib/i18n.ts`), `loc`.
- Produces:
  - `type EvidenceStatus = Database['public']['Enums']['evidence_status']`
  - `interface FileVersion { id: string; version: number; file_name: string; mime_type: string; size_bytes: number; sha256: string; storage_path: string; created_at: string }`
  - `interface CaseFile { id: string; evidence_number: string; evidence_type: EvidenceType; status: EvidenceStatus; title: string | null; version: FileVersion | null; commentCount: number }`
  - `interface CaseWitness { id: string; full_name: string; email: string; status: 'pending' | 'verified' | 'declined'; statement: { statement: string | null; confirmed_presence: boolean; signed_at: string } | null }`
  - `interface CaseReview { id: string; assessment: string; recommendation: Recommendation; created_at: string; expert_id: string }`
  - `interface StaffCase { app: Application; category: string; requirements: { evidence_type: EvidenceType; min_count: number }[]; files: CaseFile[]; witnesses: CaseWitness[]; requests: { id: string; message: string; due_at: string | null; resolved_at: string | null; created_at: string }[]; reviews: CaseReview[]; payment: { amount: number; currency: string; created_at: string } | null }`
  - `assembleFiles(files, versions, comments): CaseFile[]`, `assembleWitnesses(witnesses, statements): CaseWitness[]`, `formatBytes(n: number): string`, `loadStaffCase(appId: string): Promise<StaffCase>`, `witnessAudit(witnessId: string): Promise<{ ip: string | null; user_agent: string | null; id_last4: string | null; signed_at: string } | null>`
  - `assignExpert(appId: string, expertId: string): Promise<void>`
  - Route `/staff/case/[id]`; Task 5 links files to `/staff/evidence/[fileId]`; Task 6 inserts `<ActionsPanel …/>` at the `{/* ACTIONS */}` marker; Task 7 links messages.

- [ ] **Step 1: Write the failing tests**

`mobile/src/lib/staff/__tests__/case.test.ts`:

```ts
jest.mock('../../supabase', () => ({ supabase: {} }));
import i18n from '../../i18n';
import { assembleFiles, assembleWitnesses, formatBytes } from '../case';

beforeAll(() => i18n.changeLanguage('en'));

test('assembleFiles joins the current version and counts comments; superseded files are dropped', () => {
  const files = [
    { id: 'f1', evidence_number: 'EVD-1', evidence_type: 'video', status: 'accepted', title: 'v.mp4', current_version_id: 'v1' },
    { id: 'f2', evidence_number: 'EVD-2', evidence_type: 'photo', status: 'uploaded', title: null, current_version_id: null },
    { id: 'f3', evidence_number: 'EVD-3', evidence_type: 'photo', status: 'superseded', title: 'old', current_version_id: 'v3' },
  ] as Parameters<typeof assembleFiles>[0];
  const versions = [{ id: 'v1', version: 2, file_name: 'v.mp4', mime_type: 'video/mp4', size_bytes: 10, sha256: 'a'.repeat(64), storage_path: 'p', created_at: 'x' }];
  const comments = [{ evidence_file_id: 'f1' }, { evidence_file_id: 'f1' }, { evidence_file_id: 'f2' }];
  const out = assembleFiles(files, versions, comments);
  expect(out.map((f) => [f.id, f.version?.version ?? null, f.commentCount])).toEqual([['f1', 2, 2], ['f2', null, 1]]);
});

test('assembleWitnesses attaches statements by witness id', () => {
  const out = assembleWitnesses(
    [{ id: 'w1', full_name: 'A', email: 'a@x', status: 'verified' }, { id: 'w2', full_name: 'B', email: 'b@x', status: 'pending' }],
    [{ witness_id: 'w1', statement: 'Saw it', confirmed_presence: true, signed_at: 's' }],
  );
  expect(out[0].statement).toEqual({ statement: 'Saw it', confirmed_presence: true, signed_at: 's' });
  expect(out[1].statement).toBeNull();
});

test('formatBytes', () => {
  expect(formatBytes(500)).toBe(i18n.t('evidence.sizeKb', { n: 1 }));
  expect(formatBytes(3 * 1048576)).toBe(i18n.t('evidence.sizeMb', { n: '3.0' }));
});
```

Append to `mobile/src/lib/staff/__tests__/experts.test.ts` (replace its `jest.mock` line with this one and add the test):

```ts
const mockRpc = jest.fn(async () => ({ data: null, error: null }));
jest.mock('../../supabase', () => ({ supabase: { rpc: (...a: unknown[]) => mockRpc(...(a as [])) } }));
import { assignExpert } from '../experts';

test('assignExpert calls assign_expert and surfaces server errors', async () => {
  await assignExpert('app', 'e1');
  expect(mockRpc).toHaveBeenCalledWith('assign_expert', { p_app: 'app', p_expert: 'e1' });
  mockRpc.mockResolvedValueOnce({ data: null, error: { message: 'NOT_AN_EXPERT', code: 'P0001' } } as never);
  await expect(assignExpert('app', 'x')).rejects.toMatchObject({ message: 'NOT_AN_EXPERT' });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd mobile && npx jest case experts`
Expected: FAIL — `../case` not found, `assignExpert` is not a function.

- [ ] **Step 3: Implement**

Add to `mobile/src/lib/staff/experts.ts`:

```ts
export async function assignExpert(appId: string, expertId: string): Promise<void> {
  const { error } = await supabase.rpc('assign_expert', { p_app: appId, p_expert: expertId });
  if (error) throw error;
}
```

`mobile/src/lib/staff/case.ts`:

```ts
import type { Database } from '../../../../shared/database.types';
import type { Application, EvidenceType } from '../applications';
import i18n from '../i18n';
import { loc } from '../records';
import { supabase } from '../supabase';
import type { Recommendation } from './queue';

export type EvidenceStatus = Database['public']['Enums']['evidence_status'];
export interface FileVersion { id: string; version: number; file_name: string; mime_type: string; size_bytes: number; sha256: string; storage_path: string; created_at: string }
export interface CaseFile { id: string; evidence_number: string; evidence_type: EvidenceType; status: EvidenceStatus; title: string | null; version: FileVersion | null; commentCount: number }
export interface CaseWitness {
  id: string; full_name: string; email: string; status: 'pending' | 'verified' | 'declined';
  statement: { statement: string | null; confirmed_presence: boolean; signed_at: string } | null;
}
export interface CaseReview { id: string; assessment: string; recommendation: Recommendation; created_at: string; expert_id: string }
export interface StaffCase {
  app: Application;
  category: string;
  requirements: { evidence_type: EvidenceType; min_count: number }[];
  files: CaseFile[];
  witnesses: CaseWitness[];
  requests: { id: string; message: string; due_at: string | null; resolved_at: string | null; created_at: string }[];
  reviews: CaseReview[];
  payment: { amount: number; currency: string; created_at: string } | null;
}

interface FileRow { id: string; evidence_number: string; evidence_type: EvidenceType; status: EvidenceStatus; title: string | null; current_version_id: string | null }

export function assembleFiles(files: FileRow[], versions: FileVersion[], comments: { evidence_file_id: string }[]): CaseFile[] {
  const byId = new Map(versions.map((v) => [v.id, v]));
  return files.filter((f) => f.status !== 'superseded').map((f) => ({
    id: f.id, evidence_number: f.evidence_number, evidence_type: f.evidence_type, status: f.status, title: f.title,
    version: f.current_version_id ? byId.get(f.current_version_id) ?? null : null,
    commentCount: comments.filter((c) => c.evidence_file_id === f.id).length,
  }));
}

export function assembleWitnesses(
  witnesses: Omit<CaseWitness, 'statement'>[],
  statements: { witness_id: string; statement: string | null; confirmed_presence: boolean; signed_at: string }[],
): CaseWitness[] {
  return witnesses.map((w) => {
    const s = statements.find((x) => x.witness_id === w.id);
    return { ...w, statement: s ? { statement: s.statement, confirmed_presence: s.confirmed_presence, signed_at: s.signed_at } : null };
  });
}

export function formatBytes(n: number): string {
  if (n > 1048576) return i18n.t('evidence.sizeMb', { n: (n / 1048576).toFixed(1).replace('.', i18n.language === 'ru' ? ',' : '.') });
  return i18n.t('evidence.sizeKb', { n: Math.max(1, Math.round(n / 1024)) });
}

export async function loadStaffCase(appId: string): Promise<StaffCase> {
  const { data: app, error } = await supabase.from('applications').select('*').eq('id', appId).maybeSingle();
  if (error) throw error;
  if (!app) throw new Error('APPLICATION_NOT_FOUND');
  const [cat, reqs, files, witnesses, requests, reviews, pay] = await Promise.all([
    app.category_id ? supabase.from('record_categories').select('name').eq('id', app.category_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    app.category_id ? supabase.from('category_requirements').select('evidence_type, min_count').eq('category_id', app.category_id) : Promise.resolve({ data: [], error: null }),
    supabase.from('evidence_files').select('id, evidence_number, evidence_type, status, title, current_version_id').eq('application_id', appId).order('created_at'),
    supabase.from('witnesses').select('id, full_name, email, status').eq('application_id', appId).order('created_at'),
    supabase.from('evidence_requests').select('id, message, due_at, resolved_at, created_at').eq('application_id', appId).order('created_at', { ascending: false }),
    supabase.from('expert_reviews').select('id, assessment, recommendation, created_at, expert_id').eq('application_id', appId).order('created_at', { ascending: false }),
    supabase.from('payments').select('amount, currency, created_at').eq('application_id', appId).eq('status', 'paid').maybeSingle(),
  ]);
  for (const r of [files, witnesses, requests, reviews]) if (r.error) throw r.error;
  const fileRows = (files.data ?? []) as FileRow[];
  const versionIds = fileRows.map((f) => f.current_version_id).filter((v): v is string => !!v);
  const witnessIds = (witnesses.data ?? []).map((w) => w.id);
  const [versions, comments, statements] = await Promise.all([
    versionIds.length ? supabase.from('evidence_versions').select('id, version, file_name, mime_type, size_bytes, sha256, storage_path, created_at').in('id', versionIds) : Promise.resolve({ data: [], error: null }),
    fileRows.length ? supabase.from('evidence_comments').select('evidence_file_id').in('evidence_file_id', fileRows.map((f) => f.id)) : Promise.resolve({ data: [], error: null }),
    witnessIds.length ? supabase.from('witness_statements').select('witness_id, statement, confirmed_presence, signed_at').in('witness_id', witnessIds) : Promise.resolve({ data: [], error: null }),
  ]);
  for (const r of [versions, comments, statements]) if (r.error) throw r.error;
  return {
    app,
    category: loc(cat.data?.name, ''),
    requirements: (reqs.data ?? []) as StaffCase['requirements'],
    files: assembleFiles(fileRows, (versions.data ?? []) as FileVersion[], comments.data ?? []),
    witnesses: assembleWitnesses((witnesses.data ?? []) as Omit<CaseWitness, 'statement'>[], statements.data ?? []),
    requests: requests.data ?? [],
    reviews: (reviews.data ?? []) as CaseReview[],
    payment: pay.data ?? null,
  };
}

export async function witnessAudit(witnessId: string) {
  const { data, error } = await supabase.rpc('witness_statement_audit', { p_witness: witnessId });
  if (error) throw error;
  const row = (data ?? [])[0];
  return row ? { ip: row.ip ? String(row.ip) : null, user_agent: row.user_agent ?? null, id_last4: row.id_last4 ?? null, signed_at: row.signed_at } : null;
}
```

- [ ] **Step 4: Run to verify they pass**

Run: `cd mobile && npx jest case experts`
Expected: PASS.

- [ ] **Step 5: Components**

`mobile/src/components/staff/WitnessCard.tsx`:

```tsx
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { errorMessage } from '../../lib/errors';
import { formatDate } from '../../lib/i18n';
import { witnessAudit, type CaseWitness } from '../../lib/staff/case';
import { colors, fonts, radii } from '../../theme';
import { Badge, ErrorText } from '../ui';

const WITNESS_COLORS = {
  pending: { fg: colors.warning, bg: colors.warningBg },
  verified: { fg: colors.success, bg: colors.successBg },
  declined: { fg: colors.redDark, bg: '#FBE4E8' },
} as const;

export function WitnessCard({ witness }: { witness: CaseWitness }) {
  const { t } = useTranslation();
  const [audit, setAudit] = useState<Awaited<ReturnType<typeof witnessAudit>> | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const showDetails = async () => {
    try { setAudit(await witnessAudit(witness.id)); } catch (e) { setError(errorMessage(e)); }
  };
  return (
    <View style={{ backgroundColor: colors.white, borderRadius: 18, padding: 16, gap: 8 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <Text style={{ flex: 1, fontFamily: fonts.bold, fontSize: 15, color: colors.navy }}>{witness.full_name}</Text>
        <Badge label={t(`staff.case.witnessStatus.${witness.status}`)} {...WITNESS_COLORS[witness.status]} />
      </View>
      <Text style={{ fontFamily: fonts.regular, fontSize: 12, color: colors.muted }}>
        {witness.email}{witness.statement ? ` · ${formatDate(witness.statement.signed_at)}` : ''}
      </Text>
      {witness.statement?.statement ? (
        <Text style={{ fontFamily: fonts.regular, fontSize: 14, lineHeight: 21, color: colors.navy, backgroundColor: colors.bg, borderRadius: radii.button, padding: 12 }}>
          {witness.statement.statement}
        </Text>
      ) : null}
      {witness.statement && audit === undefined && (
        <Pressable onPress={showDetails} accessibilityRole="button">
          <Text style={{ fontFamily: fonts.bold, fontSize: 13, color: colors.red }}>{t('staff.case.witnessDetails')}</Text>
        </Pressable>
      )}
      {audit && (
        <Text style={{ fontFamily: fonts.regular, fontSize: 12, lineHeight: 18, color: colors.muted }}>
          {t('staff.case.witnessAudit', { ip: audit.ip ?? '—', device: audit.user_agent ?? '—', id: audit.id_last4 ?? '—' })}
        </Text>
      )}
      <ErrorText>{error}</ErrorText>
    </View>
  );
}
```

`mobile/src/components/staff/ExpertPicker.tsx`:

```tsx
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { errorMessage } from '../../lib/errors';
import { assignExpert, loadExperts, type Expert } from '../../lib/staff/experts';
import { colors, fonts } from '../../theme';
import { Button, ErrorText } from '../ui';

export function ExpertPicker({ appId, currentId, visible, onClose, onAssigned }: {
  appId: string; currentId: string | null; visible: boolean; onClose: () => void; onAssigned: () => void;
}) {
  const { t } = useTranslation();
  const [experts, setExperts] = useState<Expert[] | null>(null);
  const [picked, setPicked] = useState<string | null>(currentId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setPicked(currentId);
    setError(null);
    loadExperts().then(setExperts).catch((e) => setError(errorMessage(e)));
  }, [visible, currentId]);

  const save = async () => {
    if (!picked) return;
    setBusy(true);
    setError(null);
    try { await assignExpert(appId, picked); onAssigned(); onClose(); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(11,31,58,0.45)' }} onPress={onClose} accessibilityLabel={t('common.close')} />
      <View style={{ backgroundColor: colors.white, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 34, gap: 12, maxHeight: '70%' }}>
        <Text style={{ fontFamily: fonts.heading, fontSize: 18, color: colors.navy }}>{t('staff.case.pickExpertTitle')}</Text>
        {experts === null && !error && <ActivityIndicator color={colors.navy} />}
        {experts?.length === 0 && <Text style={{ fontFamily: fonts.regular, fontSize: 14, color: colors.muted }}>{t('staff.case.noExperts')}</Text>}
        <ScrollView contentContainerStyle={{ gap: 4 }}>
          {experts?.map((e) => (
            <Pressable key={e.id} onPress={() => setPicked(e.id)} accessibilityRole="radio" accessibilityState={{ checked: picked === e.id }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 }}>
              <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: picked === e.id ? 7 : 2, borderColor: picked === e.id ? colors.navy : colors.line2 }} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontFamily: fonts.bold, fontSize: 15, color: colors.navy }}>{e.name}</Text>
                <Text style={{ fontFamily: fonts.regular, fontSize: 12, color: colors.muted }}>{t('staff.case.openCases', { count: e.openCases })}</Text>
              </View>
            </Pressable>
          ))}
        </ScrollView>
        <ErrorText>{error}</ErrorText>
        <Button title={t('staff.case.assignButton')} kind="red" onPress={save} loading={busy} disabled={!picked || picked === currentId} />
      </View>
    </Modal>
  );
}
```

- [ ] **Step 6: Case screen** — overwrite `mobile/src/app/staff/case/[id].tsx`:

```tsx
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../../../components/ScreenHeader';
import { ExpertPicker } from '../../../components/staff/ExpertPicker';
import { RECOMMENDATION_COLORS } from '../../../components/staff/QueueCard';
import { WitnessCard } from '../../../components/staff/WitnessCard';
import { Badge, Button, ErrorText } from '../../../components/ui';
import { evidenceLabel, formatMoney, statusBadge } from '../../../lib/applications';
import { assessmentBadge } from '../../../lib/assessment';
import { buildTimeline } from '../../../lib/cases';
import { errorMessage } from '../../../lib/errors';
import { formatDate } from '../../../lib/i18n';
import { formatBytes, loadStaffCase, type StaffCase } from '../../../lib/staff/case';
import { loadExperts } from '../../../lib/staff/experts';
import { useStaffKind } from '../../../lib/staff/roles';
import { colors, fonts, shadow } from '../../../theme';

const card = { backgroundColor: colors.white, borderRadius: 18, padding: 16, gap: 10, ...shadow } as const;
const section = { fontFamily: fonts.heading, fontSize: 15, color: colors.navy } as const;

function Row({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <View style={{ flexDirection: 'row', gap: 10 }}>
      <Text style={{ width: 120, fontFamily: fonts.regular, fontSize: 13, color: colors.muted }}>{label}</Text>
      <Text style={{ flex: 1, fontFamily: fonts.medium, fontSize: 13, lineHeight: 19, color: colors.navy }}>{value}</Text>
    </View>
  );
}

export default function StaffCaseScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { userId, kind } = useStaffKind();
  const [data, setData] = useState<StaffCase | null>(null);
  const [expertName, setExpertName] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const c = await loadStaffCase(id);
      setData(c);
      setError(null);
      if (kind?.isAdmin && c.app.assigned_expert_id) {
        const experts = await loadExperts();
        setExpertName(experts.find((e) => e.id === c.app.assigned_expert_id)?.name ?? null);
      }
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [id, kind?.isAdmin]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (!data) {
    return (
      <SafeAreaView style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: colors.bg }}>
        {error ? <><ErrorText>{error}</ErrorText><Button title={t('common.back')} onPress={() => router.back()} /></> : <ActivityIndicator color={colors.navy} />}
      </SafeAreaView>
    );
  }

  const { app, files, witnesses, requests, reviews, payment, requirements } = data;
  const badge = statusBadge(app.status);
  const steps = buildTimeline({
    status: app.status, createdAt: app.created_at, submittedAt: app.submitted_at, updatedAt: app.updated_at,
    paidAt: payment?.created_at ?? null, paidAmount: payment ? formatMoney(payment.amount, payment.currency) : null,
  });
  const result = [app.measurement_value, app.measurement_unit].filter((v) => v !== null && v !== '').join(' ');
  const place = [formatDate(app.record_date), [app.venue, app.city, app.country_code].filter(Boolean).join(', ')].filter(Boolean).join(' · ');
  const have = (tp: string) => files.filter((f) => f.evidence_type === tp && f.version).length;
  const canAssign = !!kind?.isAdmin && !['draft', 'approved', 'rejected', 'certified'].includes(app.status);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['top']}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }}>
        <ScreenHeader onBack={() => router.back()} />
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text style={{ fontFamily: fonts.bold, fontSize: 12, color: colors.muted }}>{app.application_number}</Text>
          <Badge label={badge.label} fg={badge.fg} bg={badge.bg} />
        </View>
        <Text style={{ fontFamily: fonts.heading, fontSize: 20, lineHeight: 26, color: colors.navy }}>{app.title ?? t('common.untitled')}</Text>
        <ErrorText>{error}</ErrorText>

        <View style={card}>
          <Row label={t('staff.case.applicant')} value={app.holder_name} />
          <Row label={t('staff.case.category')} value={data.category} />
          <Row label={t('staff.case.result')} value={result} />
          <Row label={t('staff.case.datePlace')} value={place} />
          <Row label={t('staff.case.method')} value={app.measurement_method} />
          <Row label={t('staff.case.previousRecord')} value={app.previous_record_note} />
          <Row label={t('staff.case.payment')} value={payment ? `${formatMoney(payment.amount, payment.currency)} · ${formatDate(payment.created_at)}` : t('staff.case.notPaid')} />
          {kind?.isAdmin && (
            <Row label={t('staff.case.expert')} value={app.assigned_expert_id ? expertName ?? t('staff.unnamedExpert') : t('staff.noExpert')} />
          )}
          {canAssign && (
            <Button title={t(app.assigned_expert_id ? 'staff.case.changeExpert' : 'staff.case.assign')} kind="navy" height={44} onPress={() => setPicking(true)} />
          )}
        </View>

        {app.description ? (
          <View style={card}>
            <Text style={section}>{t('staff.case.description')}</Text>
            <Text style={{ fontFamily: fonts.regular, fontSize: 14, lineHeight: 21, color: colors.navy }}>{app.description}</Text>
          </View>
        ) : null}

        <View style={card}>
          {steps.map((s) => (
            <View key={s.key} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
              <Text style={{ fontFamily: s.state === 'current' ? fonts.bold : fonts.semibold, fontSize: 13, color: s.state === 'upcoming' ? colors.mutedLight : s.state === 'failed' ? colors.redDark : colors.navy }}>{t(`case.timeline.${s.key}`)}</Text>
              <Text style={{ fontFamily: fonts.regular, fontSize: 12, color: colors.muted }}>{s.note}</Text>
            </View>
          ))}
        </View>

        <Text style={section}>{t('staff.case.evidence')}</Text>
        {requirements.length > 0 && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {requirements.map((r) => {
              const ok = have(r.evidence_type) >= r.min_count;
              return (
                <View key={r.evidence_type} style={{ minWidth: '30%', flexGrow: 1, borderRadius: 12, padding: 10, backgroundColor: ok ? colors.successBg : colors.chip }}>
                  <Text style={{ fontFamily: fonts.heading, fontSize: 16, color: ok ? colors.success : colors.navy }}>{have(r.evidence_type)}/{r.min_count}</Text>
                  <Text style={{ fontFamily: fonts.semibold, fontSize: 12, color: ok ? colors.success : colors.muted }}>{evidenceLabel(r.evidence_type)}</Text>
                </View>
              );
            })}
          </View>
        )}
        <View style={card}>
          {files.length === 0 && <Text style={{ fontFamily: fonts.regular, fontSize: 14, color: colors.muted }}>{t('staff.emptyBucket')}</Text>}
          {files.map((f) => {
            const a = assessmentBadge(f.status);
            return (
              <Pressable key={f.id} disabled={!f.version} accessibilityRole="button"
                onPress={() => router.push({ pathname: '/staff/evidence/[fileId]', params: { fileId: f.id } })}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 4 }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text numberOfLines={1} style={{ fontFamily: fonts.bold, fontSize: 14, color: colors.navy }}>{f.version?.file_name ?? f.title ?? t('evidence.fileFallback')}</Text>
                  <Text style={{ fontFamily: fonts.regular, fontSize: 12, color: colors.muted }}>
                    {[evidenceLabel(f.evidence_type), f.evidence_number, f.version ? formatBytes(f.version.size_bytes) : t('evidenceUpload.state.incomplete'), f.commentCount ? t('staff.case.comments', { count: f.commentCount }) : null].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                <Badge label={a ? t(a.key) : t('staff.case.notAssessed')} fg={a?.fg ?? colors.muted} bg={a?.bg ?? colors.chip} />
              </Pressable>
            );
          })}
        </View>

        <Text style={section}>{t('staff.case.witnesses')}</Text>
        {witnesses.length === 0 && <Text style={{ fontFamily: fonts.regular, fontSize: 14, color: colors.muted }}>{t('staff.emptyBucket')}</Text>}
        {witnesses.map((w) => <WitnessCard key={w.id} witness={w} />)}

        {(requests.length > 0 || reviews.length > 0) && <Text style={section}>{t('staff.case.history')}</Text>}
        {requests.map((r) => (
          <View key={r.id} style={card}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ fontFamily: fonts.bold, fontSize: 14, color: colors.navy }}>{t('staff.case.request')}</Text>
              <Badge label={t(r.resolved_at ? 'staff.case.requestClosed' : 'staff.case.requestOpen')} fg={r.resolved_at ? colors.success : colors.warning} bg={r.resolved_at ? colors.successBg : colors.warningBg} />
            </View>
            <Text style={{ fontFamily: fonts.regular, fontSize: 12, color: colors.muted }}>{formatDate(r.created_at)}{r.due_at ? ` · ${t('case.dueBy', { date: formatDate(r.due_at) })}` : ''}</Text>
            <Text style={{ fontFamily: fonts.regular, fontSize: 14, lineHeight: 21, color: colors.navy }}>{r.message}</Text>
          </View>
        ))}
        {reviews.map((r) => (
          <View key={r.id} style={card}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <Text style={{ fontFamily: fonts.bold, fontSize: 14, color: colors.navy }}>{t('staff.case.review')}</Text>
              <Badge label={t(`staff.recommendation.${r.recommendation}`)} {...RECOMMENDATION_COLORS[r.recommendation]} />
            </View>
            <Text style={{ fontFamily: fonts.regular, fontSize: 12, color: colors.muted }}>{formatDate(r.created_at)}</Text>
            <Text style={{ fontFamily: fonts.regular, fontSize: 14, lineHeight: 21, color: colors.navy }}>{r.assessment}</Text>
          </View>
        ))}

        {/* ACTIONS */}

        <Pressable onPress={() => router.push({ pathname: '/application/[id]/messages', params: { id: app.id } })} accessibilityRole="button"
          style={{ ...card, flexDirection: 'row', alignItems: 'center' }}>
          <Text style={{ flex: 1, fontFamily: fonts.bold, fontSize: 15, color: colors.navy }}>{t('staff.case.messages')}</Text>
        </Pressable>
      </ScrollView>
      {canAssign && userId && (
        <ExpertPicker appId={app.id} currentId={app.assigned_expert_id} visible={picking} onClose={() => setPicking(false)} onAssigned={load} />
      )}
    </SafeAreaView>
  );
}
```

This screen imports `assessmentBadge` from `mobile/src/lib/assessment.ts` — create it in this task (Task 5 reuses it for applicants):

```ts
import type { Database } from '../../../shared/database.types';
import { colors } from '../theme';

type EvidenceStatus = Database['public']['Enums']['evidence_status'];

/** Badge for an expert's verdict on a file; null while not assessed. Keys: `assessment.accepted` / `assessment.rejected`. */
export function assessmentBadge(status: EvidenceStatus): { key: string; fg: string; bg: string } | null {
  if (status === 'accepted') return { key: 'assessment.accepted', fg: colors.success, bg: colors.successBg };
  if (status === 'rejected') return { key: 'assessment.rejected', fg: colors.redDark, bg: '#FBE4E8' };
  return null;
}
```

and its test `mobile/src/lib/__tests__/assessment.test.ts`:

```ts
import { assessmentBadge } from '../assessment';

test('only accepted and rejected files get a badge', () => {
  expect(assessmentBadge('accepted')?.key).toBe('assessment.accepted');
  expect(assessmentBadge('rejected')?.key).toBe('assessment.rejected');
  expect(assessmentBadge('uploaded')).toBeNull();
  expect(assessmentBadge('processing')).toBeNull();
});
```

**Done 2026-10-08:** `applications` has no measurement-method column (nor does the wizard ask for one), so the "How it was measured" row and `staff.case.method` were dropped; a placeholder `app/staff/evidence/[fileId].tsx` keeps `tsc` green until Task 5.

Check the column names used above against `shared/database.types.ts` (`applications`: `measurement_value`, `measurement_unit`, `measurement_method`, `previous_record_note`, `record_date`, `venue`, `city`, `country_code`, `description`, `holder_name`); if one differs, use the generated name.

Keys (en / ru):
- `staff.case.applicant` "Applicant" / "Заявитель"; `.category` "Category" / "Категория"; `.result` "Result" / "Результат"; `.datePlace` "Date and place" / "Дата и место"; `.method` "How it was measured" / "Как измеряли"; `.previousRecord` "Previous record" / "Прежний рекорд"; `.payment` "Fee" / "Оплата"; `.notPaid` "not paid" / "не оплачено"; `.expert` "Expert" / "Эксперт"; `.assign` "Assign an expert" / "Назначить эксперта"; `.changeExpert` "Change the expert" / "Сменить эксперта"; `.description` "Description" / "Описание"; `.evidence` "Evidence" / "Доказательства"; `.notAssessed` "Not assessed" / "Не оценён"; `.comments` "Comments: {{count}}" / "Комментарии: {{count}}"; `.witnesses` "Witnesses" / "Свидетели"; `.witnessStatus.pending` "Pending" / "Ожидается"; `.witnessStatus.verified` "Confirmed" / "Подтвердил"; `.witnessStatus.declined` "Declined" / "Не подтвердил"; `.witnessDetails` "Details: IP, device, ID →" / "Подробнее: IP, устройство, документ →"; `.witnessAudit` "IP {{ip}} · ID …{{id}} · {{device}}" / "IP {{ip}} · документ …{{id}} · {{device}}"; `.history` "History" / "История"; `.request` "Evidence request" / "Запрос доказательств"; `.requestOpen` "Open" / "Открыт"; `.requestClosed` "Closed" / "Закрыт"; `.review` "Expert review" / "Заключение эксперта"; `.messages` "Messages with the applicant" / "Сообщения с заявителем"; `.pickExpertTitle` "Assign an expert" / "Назначить эксперта"; `.noExperts` "No experts yet. Grant the role in Studio." / "Экспертов пока нет. Выдайте роль в Studio."; `.openCases` "Open cases: {{count}}" / "Открытых дел: {{count}}"; `.assignButton` "Assign" / "Назначить"
- `assessment.accepted` "Accepted" / "Принят"; `assessment.rejected` "Rejected" / "Отклонён"
- `errors.NOT_AN_EXPERT` "This person is not an expert." / "Этот пользователь не эксперт."

- [ ] **Step 7: Run tests and checks**

Run: `cd mobile && npm test && npx tsc --noEmit && npx expo export --platform web --output-dir /tmp/gbr-web-export`
Expected: all PASS.

Manual: open a submitted case from the queue → details, timeline, evidence with counters (tapping a file navigates to a not-yet-existing route — expected until Task 5), witnesses with a statement and "Details" showing IP and device. As super admin: "Assign an expert" → pick → the case moves from "Unassigned" to "In review"; the expert now sees it under "To do".

- [ ] **Step 8: Commit**

```bash
git add mobile && git commit -m "feat(mobile): staff case view, witness audit and expert assignment"
```

---
### Task 5: Evidence viewer and assessment

**Files:**
- Create: `mobile/src/lib/staff/evidence.ts`, `mobile/src/lib/staff/permissions.ts`, `mobile/src/lib/staff/__tests__/evidence.test.ts`, `mobile/src/lib/staff/__tests__/permissions.test.ts`, `mobile/src/app/staff/evidence/[fileId].tsx`
- Modify: `mobile/package.json` (`expo-video`), `mobile/src/components/EvidenceUploader.tsx` (applicant sees the verdict), locale files

**Interfaces:**
- Consumes: `StaffKind`, `useStaffKind` (Task 1), `CaseFile`, `FileVersion`, `formatBytes` (Task 4), `assessmentBadge` (Task 4), `AppStatus`.
- Produces: `type ViewerKind = 'image' | 'video' | 'document'`; `viewerKind(mime: string): ViewerKind`; `signedUrl(path: string, seconds?: number): Promise<string>`; `setAssessment(fileId: string, status: 'accepted' | 'rejected'): Promise<void>`; `interface EvidenceComment { id: string; body: string; created_at: string }`; `loadComments(fileId: string): Promise<EvidenceComment[]>`; `addComment(fileId: string, body: string): Promise<void>`; `loadEvidenceFile(fileId: string): Promise<{ appId: string; file: CaseFile }>`; `canAssess(kind: StaffKind, app: { status: AppStatus; assigned_expert_id: string | null }, userId: string): boolean` (mirrors `can_assess_application`).

- [ ] **Step 1: Install** — `cd mobile && npx expo install expo-video && npm install`. If `app.json` needs no plugin for playback (expo-video plays without one), leave it unchanged.

- [ ] **Step 2: Write the failing tests**

`mobile/src/lib/staff/__tests__/permissions.test.ts`:

```ts
import { canAssess } from '../permissions';

const admin = { isAdmin: true, isExpert: false };
const expert = { isAdmin: false, isExpert: true };

test('canAssess mirrors can_assess_application', () => {
  expect(canAssess(admin, { status: 'committee_review', assigned_expert_id: null }, 'a')).toBe(true);
  expect(canAssess(expert, { status: 'under_review', assigned_expert_id: 'me' }, 'me')).toBe(true);
  expect(canAssess(expert, { status: 'additional_evidence', assigned_expert_id: 'me' }, 'me')).toBe(true);
  expect(canAssess(expert, { status: 'committee_review', assigned_expert_id: 'me' }, 'me')).toBe(false);
  expect(canAssess(expert, { status: 'under_review', assigned_expert_id: 'other' }, 'me')).toBe(false);
});
```

`mobile/src/lib/staff/__tests__/evidence.test.ts`:

```ts
import { addComment, setAssessment, signedUrl, viewerKind } from '../evidence';

const mockCalls: [string, unknown[]][] = [];
function mockChain(result: unknown) {
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'update', 'insert', 'eq', 'in', 'order', 'maybeSingle']) {
    chain[m] = (...args: unknown[]) => { mockCalls.push([m, args]); return chain; };
  }
  chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve);
  return chain;
}
const mockCreateSignedUrl = jest.fn(async () => ({ data: { signedUrl: 'https://signed' }, error: null }));
jest.mock('../../supabase', () => ({
  supabase: {
    from: (table: string) => { mockCalls.push(['from', [table]]); return mockChain({ error: null }); },
    storage: { from: () => ({ createSignedUrl: (...a: unknown[]) => mockCreateSignedUrl(...(a as [])) }) },
  },
}));

beforeEach(() => { mockCalls.length = 0; });

test('viewerKind by MIME type', () => {
  expect(viewerKind('image/jpeg')).toBe('image');
  expect(viewerKind('video/quicktime')).toBe('video');
  expect(viewerKind('application/pdf')).toBe('document');
});

test('signedUrl asks Storage for a short-lived link', async () => {
  expect(await signedUrl('a/b/c.mp4')).toBe('https://signed');
  expect(mockCreateSignedUrl).toHaveBeenCalledWith('a/b/c.mp4', 600);
});

test('setAssessment updates only the status of that file', async () => {
  await setAssessment('f1', 'rejected');
  expect(mockCalls).toEqual([['from', ['evidence_files']], ['update', [{ status: 'rejected' }]], ['eq', ['id', 'f1']]]);
});

test('addComment trims and refuses empty text', async () => {
  await expect(addComment('f1', '   ')).rejects.toThrow('COMMENT_REQUIRED');
  await addComment('f1', ' Looks fine ');
  expect(mockCalls).toEqual([['from', ['evidence_comments']], ['insert', [{ evidence_file_id: 'f1', body: 'Looks fine' }]]]);
});
```

- [ ] **Step 3: Run to verify they fail**

Run: `cd mobile && npx jest permissions evidence`
Expected: FAIL — modules not found.

- [ ] **Step 4: Implement**

`mobile/src/lib/staff/permissions.ts` (Task 6 adds `availableActions`):

```ts
import type { AppStatus } from '../applications';
import type { StaffKind } from './roles';

/** Same rule as public.can_assess_application; the server enforces it, this only hides buttons. */
export function canAssess(kind: StaffKind, app: { status: AppStatus; assigned_expert_id: string | null }, userId: string): boolean {
  if (kind.isAdmin) return true;
  return kind.isExpert && app.assigned_expert_id === userId && (app.status === 'under_review' || app.status === 'additional_evidence');
}
```

`mobile/src/lib/staff/evidence.ts`:

```ts
import { supabase } from '../supabase';
import { assembleFiles, type CaseFile, type FileVersion } from './case';

export type ViewerKind = 'image' | 'video' | 'document';
export interface EvidenceComment { id: string; body: string; created_at: string }

export const viewerKind = (mime: string): ViewerKind => (mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : 'document');

export async function signedUrl(path: string, seconds = 600): Promise<string> {
  const { data, error } = await supabase.storage.from('evidence').createSignedUrl(path, seconds);
  if (error) throw error;
  return data.signedUrl;
}

export async function setAssessment(fileId: string, status: 'accepted' | 'rejected'): Promise<void> {
  const { error } = await supabase.from('evidence_files').update({ status }).eq('id', fileId);
  if (error) throw error;
}

export async function loadComments(fileId: string): Promise<EvidenceComment[]> {
  const { data, error } = await supabase.from('evidence_comments').select('id, body, created_at').eq('evidence_file_id', fileId).order('created_at');
  if (error) throw error;
  return data ?? [];
}

export async function addComment(fileId: string, body: string): Promise<void> {
  const text = body.trim();
  if (!text) throw new Error('COMMENT_REQUIRED');
  const { error } = await supabase.from('evidence_comments').insert({ evidence_file_id: fileId, body: text });
  if (error) throw error;
}

export async function loadEvidenceFile(fileId: string): Promise<{ appId: string; file: CaseFile }> {
  const { data: f, error } = await supabase.from('evidence_files')
    .select('id, application_id, evidence_number, evidence_type, status, title, current_version_id').eq('id', fileId).maybeSingle();
  if (error) throw error;
  if (!f) throw new Error('EVIDENCE_NOT_FOUND');
  const { data: v, error: vError } = f.current_version_id
    ? await supabase.from('evidence_versions').select('id, version, file_name, mime_type, size_bytes, sha256, storage_path, created_at').eq('id', f.current_version_id).maybeSingle()
    : { data: null, error: null };
  if (vError) throw vError;
  const [file] = assembleFiles([f], v ? [v as FileVersion] : [], []);
  return { appId: f.application_id, file };
}
```

- [ ] **Step 5: Run to verify they pass**

Run: `cd mobile && npx jest permissions evidence`
Expected: PASS (5 tests).

- [ ] **Step 6: Viewer screen** — `mobile/src/app/staff/evidence/[fileId].tsx`:

```tsx
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Image, Platform, ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../../../components/ScreenHeader';
import { Badge, Button, ErrorText } from '../../../components/ui';
import { evidenceLabel } from '../../../lib/applications';
import { assessmentBadge } from '../../../lib/assessment';
import { errorMessage } from '../../../lib/errors';
import { formatDate } from '../../../lib/i18n';
import { formatBytes, type CaseFile } from '../../../lib/staff/case';
import { addComment, loadComments, loadEvidenceFile, setAssessment, signedUrl, viewerKind, type EvidenceComment } from '../../../lib/staff/evidence';
import { canAssess } from '../../../lib/staff/permissions';
import { useStaffKind } from '../../../lib/staff/roles';
import { supabase } from '../../../lib/supabase';
import { colors, fonts, radii } from '../../../theme';

function VideoPreview({ url }: { url: string }) {
  const player = useVideoPlayer(url);
  return <VideoView player={player} style={{ width: '100%', aspectRatio: 16 / 9, borderRadius: 16, backgroundColor: colors.navy }} nativeControls allowsFullscreen />;
}

export default function EvidenceViewerScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const { fileId } = useLocalSearchParams<{ fileId: string }>();
  const { userId, kind } = useStaffKind();
  const [file, setFile] = useState<CaseFile | null>(null);
  const [assessable, setAssessable] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [comments, setComments] = useState<EvidenceComment[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!userId || !kind) return;
    try {
      const { appId, file: f } = await loadEvidenceFile(fileId);
      const { data: app } = await supabase.from('applications').select('status, assigned_expert_id').eq('id', appId).maybeSingle();
      setFile(f);
      setAssessable(!!app && canAssess(kind, app, userId));
      setComments(await loadComments(fileId));
      if (f.version) setUrl(await signedUrl(f.version.storage_path));
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [fileId, userId, kind]);

  useEffect(() => { load(); }, [load]);

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try { await fn(); await load(); } catch (e) { setError(errorMessage(e)); } finally { setBusy(null); }
  };

  if (!file) {
    return (
      <SafeAreaView style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.white }}>
        {error ? <ErrorText>{error}</ErrorText> : <ActivityIndicator color={colors.navy} />}
      </SafeAreaView>
    );
  }

  const v = file.version;
  const kindOfView = v ? viewerKind(v.mime_type) : 'document';
  const verdict = assessmentBadge(file.status);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.white }} edges={['top']}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }} keyboardShouldPersistTaps="handled">
        <ScreenHeader title={v?.file_name ?? t('evidence.fileFallback')} onBack={() => router.back()} />
        {url && kindOfView === 'image' && (
          Platform.OS === 'ios' ? (
            <ScrollView maximumZoomScale={4} minimumZoomScale={1} style={{ borderRadius: 16, backgroundColor: colors.bg }}>
              <Image source={{ uri: url }} style={{ width: width - 40, height: width - 40 }} resizeMode="contain" />
            </ScrollView>
          ) : (
            <Image source={{ uri: url }} style={{ width: '100%', aspectRatio: 1, borderRadius: 16, backgroundColor: colors.bg }} resizeMode="contain" />
          )
        )}
        {url && kindOfView === 'video' && <VideoPreview url={url} />}
        {url && kindOfView === 'document' && <Button title={t('staff.evidence.open')} kind="navy" onPress={() => WebBrowser.openBrowserAsync(url)} />}

        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text style={{ fontFamily: fonts.semibold, fontSize: 13, color: colors.muted }}>
            {[evidenceLabel(file.evidence_type), file.evidence_number, v ? t('staff.evidence.version', { n: v.version }) : null, v ? formatBytes(v.size_bytes) : null].filter(Boolean).join(' · ')}
          </Text>
          <Badge label={verdict ? t(verdict.key) : t('staff.case.notAssessed')} fg={verdict?.fg ?? colors.muted} bg={verdict?.bg ?? colors.chip} />
        </View>
        {v && <Text style={{ fontFamily: fonts.regular, fontSize: 12, color: colors.muted }}>{t('staff.evidence.uploaded', { date: formatDate(v.created_at) })}</Text>}
        {v && <Text selectable style={{ fontFamily: fonts.medium, fontSize: 11, lineHeight: 16, color: colors.muted }}>SHA-256 {v.sha256}</Text>}

        {assessable ? (
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}><Button title={t('staff.evidence.reject')} kind="ghost" height={44} loading={busy === 'rejected'} disabled={file.status === 'rejected'} onPress={() => run('rejected', () => setAssessment(file.id, 'rejected'))} /></View>
            <View style={{ flex: 1 }}><Button title={t('staff.evidence.accept')} kind="navy" height={44} loading={busy === 'accepted'} disabled={file.status === 'accepted'} onPress={() => run('accepted', () => setAssessment(file.id, 'accepted'))} /></View>
          </View>
        ) : (
          <Text style={{ fontFamily: fonts.regular, fontSize: 13, color: colors.muted }}>{t('staff.evidence.readOnly')}</Text>
        )}
        <ErrorText>{error}</ErrorText>

        <Text style={{ fontFamily: fonts.heading, fontSize: 15, color: colors.navy }}>{t('staff.evidence.comments')}</Text>
        {comments.map((c) => (
          <View key={c.id} style={{ backgroundColor: colors.bg, borderRadius: radii.button, padding: 12, gap: 2 }}>
            <Text style={{ fontFamily: fonts.bold, fontSize: 11, color: colors.muted }}>GBR · {formatDate(c.created_at)}</Text>
            <Text style={{ fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, color: colors.navy }}>{c.body}</Text>
          </View>
        ))}
        {assessable && (
          <>
            <TextInput value={text} onChangeText={setText} multiline maxLength={2000} placeholder={t('staff.evidence.commentPlaceholder')} placeholderTextColor={colors.mutedLight}
              accessibilityLabel={t('staff.evidence.commentPlaceholder')}
              style={{ minHeight: 80, borderRadius: radii.button, borderWidth: 1, borderColor: colors.line2, padding: 12, fontFamily: fonts.medium, fontSize: 15, color: colors.navy, textAlignVertical: 'top' }} />
            <Button title={t('messages.send')} kind="red" height={44} loading={busy === 'comment'} disabled={!text.trim()}
              onPress={() => run('comment', async () => { await addComment(file.id, text); setText(''); })} />
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
```

- [ ] **Step 7: Applicant sees the verdict** — in `mobile/src/components/EvidenceUploader.tsx`:

Types and imports:

```tsx
import { assessmentBadge } from '../lib/assessment';
import type { EvidenceStatus } from '../lib/staff/case';

interface Row { key: string; fileId?: string; name: string; type: EvidenceType; size?: number; state: RowState; fraction: number; error?: string; picked?: Picked; verdict?: EvidenceStatus; comments?: { id: string; body: string }[] }
interface DbFile { id: string; evidence_type: EvidenceType; title: string | null; current_version_id: string | null; status: EvidenceStatus }
```

`loadFiles` becomes:

```tsx
  const loadFiles = useCallback(async () => {
    const { data } = await supabase.from('evidence_files').select('id, evidence_type, title, current_version_id, status')
      .eq('application_id', appId).order('created_at');
    const files = ((data ?? []) as DbFile[]).filter((f) => f.status !== 'superseded');
    const ids = files.map((f) => f.id);
    const { data: cs } = ids.length
      ? await supabase.from('evidence_comments').select('id, evidence_file_id, body').in('evidence_file_id', ids).order('created_at')
      : { data: [] as { id: string; evidence_file_id: string; body: string }[] };
    setRows((prev) => {
      const active = prev.filter((r) => r.state !== 'done' && r.state !== 'incomplete');
      const db = files
        .filter((f) => !active.some((a) => a.fileId === f.id))
        .map<Row>((f) => ({
          key: f.id, fileId: f.id, name: f.title ?? i18n.t('evidence.fileFallback'), type: f.evidence_type,
          state: f.current_version_id ? 'done' : 'incomplete', fraction: 1,
          verdict: f.status, comments: (cs ?? []).filter((c) => c.evidence_file_id === f.id),
        }));
      return [...db, ...active];
    });
  }, [appId]);
```

In the row render, replace the single state badge `<Text …>{badge.text}</Text>` with a column holding the state badge and, when present, the verdict; and render the comments right after the header row:

```tsx
              <View style={{ alignItems: 'flex-end', gap: 4 }}>
                <Text style={{ fontFamily: fonts.bold, fontSize: 12, color: badge.fg, backgroundColor: badge.bg, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, overflow: 'hidden' }}>{badge.text}</Text>
                {(() => {
                  const v = r.state === 'done' && r.verdict ? assessmentBadge(r.verdict) : null;
                  return v ? <Text style={{ fontFamily: fonts.bold, fontSize: 12, color: v.fg, backgroundColor: v.bg, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, overflow: 'hidden' }}>{t(v.key)}</Text> : null;
                })()}
              </View>
            </View>
            {r.comments?.map((c) => (
              <View key={c.id} style={{ backgroundColor: colors.bg, borderRadius: 12, padding: 10, gap: 2 }}>
                <Text style={{ fontFamily: fonts.bold, fontSize: 11, color: colors.muted }}>{t('assessment.from')}</Text>
                <Text style={{ fontFamily: fonts.regular, fontSize: 13, lineHeight: 19, color: colors.navy }}>{c.body}</Text>
              </View>
            ))}
```

(the `</View>` after the verdict column closes the existing header row `View`; remove the original closing `</View>` of that row so the tree stays balanced). Rejected files keep the "Delete" action only while `editable` (unchanged).

Keys (en / ru): `staff.evidence.open` "Open the document" / "Открыть документ"; `.accept` "Accept" / "Принять"; `.reject` "Reject" / "Отклонить"; `.version` "version {{n}}" / "версия {{n}}"; `.uploaded` "Uploaded {{date}}" / "Загружен {{date}}"; `.readOnly` "This case is closed for assessment." / "Оценка по этому делу закрыта."; `.comments` "Comments" / "Комментарии"; `.commentPlaceholder` "Comment for the applicant…" / "Комментарий для заявителя…"; `assessment.from` "GBR" / "GBR"; `errors.COMMENT_REQUIRED` "Write a comment first." / "Сначала напишите комментарий."

- [ ] **Step 8: Run tests and checks**

Run: start Expo web once (new route `/staff/evidence/[fileId]`), then `cd mobile && npm test && npx tsc --noEmit && npx expo export --platform web --output-dir /tmp/gbr-web-export`
Expected: all PASS.

Manual: as the assigned expert open the video → it plays; open a photo → shown; open the PDF → in-app browser. "Reject" a photo, add a comment → back on the case the badge reads "Rejected" and "1 comment". As the applicant, the case screen (status `additional_evidence` needed to show the uploader — or check after Task 6's evidence request) shows "Rejected" and the comment signed "GBR".

- [ ] **Step 9: Commit**

```bash
git add mobile && git commit -m "feat(mobile): in-app evidence viewer with assessment and comments"
```

---
### Task 6: Actions — evidence requests, expert review, decision

**Files:**
- Create: `mobile/src/lib/staff/actions.ts`, `mobile/src/lib/staff/__tests__/actions.test.ts`, `mobile/src/lib/confirm.ts`, `mobile/src/components/staff/ActionsPanel.tsx`, `mobile/src/components/staff/RequestEvidenceForm.tsx`, `mobile/src/components/staff/ReviewForm.tsx`, `mobile/src/components/staff/RejectForm.tsx`
- Modify: `mobile/src/lib/staff/permissions.ts` (+ `availableActions`), `mobile/src/lib/staff/__tests__/permissions.test.ts`, `mobile/src/app/staff/case/[id].tsx` (insert the panel), locale files

**Interfaces:**
- Consumes: `callFunction`, `sendMessage` (`lib/messages.ts`), `StaffKind`, `Recommendation`, `CaseReview`, `RECOMMENDATION_COLORS`.
- Produces:
  - `interface Actions { requestEvidence: boolean; review: boolean; decide: boolean }`; `availableActions(kind: StaffKind, app: { status: AppStatus; assigned_expert_id: string | null }, userId: string): Actions`
  - `dueAt(days: number | null, now?: number): string | null`; `requestEvidence(appId: string, message: string, days: number | null): Promise<void>`; `submitReview(appId: string, assessment: string, recommendation: Recommendation): Promise<void>`; `decideApprove(appId: string): Promise<{ record_id: string; certificate_number: string }>`; `decideReject(appId: string, reason: string): Promise<void>`
  - `confirmAsync(title: string, text: string, ok: string, cancel: string): Promise<boolean>`
  - `<ActionsPanel caseData={StaffCase} kind={StaffKind} userId={string} onDone={() => void} />`

- [ ] **Step 1: Write the failing tests**

Append to `mobile/src/lib/staff/__tests__/permissions.test.ts`:

```ts
import { availableActions } from '../permissions';

test('availableActions by role, status and assignment', () => {
  const app = (status: string, assigned: string | null) => ({ status, assigned_expert_id: assigned } as Parameters<typeof availableActions>[1]);
  expect(availableActions(expert, app('under_review', 'me'), 'me')).toEqual({ requestEvidence: true, review: true, decide: false });
  expect(availableActions(expert, app('under_review', 'other'), 'me')).toEqual({ requestEvidence: false, review: false, decide: false });
  expect(availableActions(expert, app('additional_evidence', 'me'), 'me')).toEqual({ requestEvidence: false, review: false, decide: false });
  expect(availableActions(admin, app('under_review', 'e1'), 'a')).toEqual({ requestEvidence: true, review: false, decide: true });
  expect(availableActions(admin, app('committee_review', 'e1'), 'a')).toEqual({ requestEvidence: false, review: false, decide: true });
  expect(availableActions(admin, app('certified', 'e1'), 'a')).toEqual({ requestEvidence: false, review: false, decide: false });
});
```

`mobile/src/lib/staff/__tests__/actions.test.ts`:

```ts
import { decideApprove, decideReject, dueAt, requestEvidence, submitReview } from '../actions';

const mockCallFunction = jest.fn();
jest.mock('../../functions', () => ({ callFunction: (...a: unknown[]) => mockCallFunction(...a) }));
const mockSendMessage = jest.fn(async () => {});
jest.mock('../../messages', () => ({ sendMessage: (...a: unknown[]) => mockSendMessage(...(a as [])) }));
const mockRpc = jest.fn(async () => ({ data: null, error: null }));
jest.mock('../../supabase', () => ({ supabase: { rpc: (...a: unknown[]) => mockRpc(...(a as [])) } }));

beforeEach(() => { jest.clearAllMocks(); });

test('dueAt adds whole days or returns null', () => {
  const now = Date.parse('2026-10-08T10:00:00Z');
  expect(dueAt(14, now)).toBe('2026-10-22T10:00:00.000Z');
  expect(dueAt(null, now)).toBeNull();
});

test('requestEvidence trims the message and sends the due date only when set', async () => {
  await requestEvidence('app', '  Please add the second camera  ', null);
  expect(mockRpc).toHaveBeenLastCalledWith('request_additional_evidence', { p_app: 'app', p_message: 'Please add the second camera' });
  await requestEvidence('app', 'x', 7);
  expect((mockRpc.mock.calls.at(-1) as unknown[])[1]).toHaveProperty('p_due_at');
  await expect(requestEvidence('app', '  ', null)).rejects.toThrow('MESSAGE_REQUIRED');
});

test('submitReview passes the recommendation', async () => {
  await submitReview('app', ' Fine ', 'committee');
  expect(mockRpc).toHaveBeenCalledWith('submit_expert_review', { p_app: 'app', p_assessment: 'Fine', p_recommendation: 'committee' });
});

test('decideApprove calls decide', async () => {
  mockCallFunction.mockResolvedValue({ status: 'certified', record_id: 'GBR-1', certificate_number: 'C-1' });
  expect(await decideApprove('app')).toEqual({ record_id: 'GBR-1', certificate_number: 'C-1' });
  expect(mockCallFunction).toHaveBeenCalledWith('decide', { body: { application_id: 'app', decision: 'approve' } });
});

test('decideReject sends the reason to the applicant only after decide succeeds', async () => {
  mockCallFunction.mockResolvedValueOnce({ status: 'rejected' });
  await decideReject('app', ' Not proven ');
  expect(mockCallFunction).toHaveBeenCalledWith('decide', { body: { application_id: 'app', decision: 'reject', reason: 'Not proven' } });
  expect(mockSendMessage).toHaveBeenCalledWith('app', 'Not proven');

  mockSendMessage.mockClear();
  mockCallFunction.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'TRANSITION_NOT_ALLOWED' }));
  await expect(decideReject('app', 'Not proven')).rejects.toBeTruthy();
  expect(mockSendMessage).not.toHaveBeenCalled();
  await expect(decideReject('app', ' ')).rejects.toThrow('REASON_REQUIRED');
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd mobile && npx jest permissions actions`
Expected: FAIL — `availableActions` missing, `../actions` not found.

- [ ] **Step 3: Implement**

Add to `mobile/src/lib/staff/permissions.ts`:

```ts
export interface Actions { requestEvidence: boolean; review: boolean; decide: boolean }

/** Buttons on the case screen; mirrors status_transitions and the decide function. */
export function availableActions(kind: StaffKind, app: { status: AppStatus; assigned_expert_id: string | null }, userId: string): Actions {
  const mine = kind.isExpert && app.assigned_expert_id === userId;
  const underReview = app.status === 'under_review';
  return {
    requestEvidence: underReview && (mine || kind.isAdmin),
    review: underReview && mine,
    decide: kind.isAdmin && (underReview || app.status === 'committee_review'),
  };
}
```

`mobile/src/lib/staff/actions.ts`:

```ts
import { callFunction } from '../functions';
import { sendMessage } from '../messages';
import { supabase } from '../supabase';
import type { Recommendation } from './queue';

export const dueAt = (days: number | null, now = Date.now()): string | null =>
  days === null ? null : new Date(now + days * 86400000).toISOString();

export async function requestEvidence(appId: string, message: string, days: number | null): Promise<void> {
  const text = message.trim();
  if (!text) throw new Error('MESSAGE_REQUIRED');
  const due = dueAt(days);
  const { error } = await supabase.rpc('request_additional_evidence', { p_app: appId, p_message: text, ...(due ? { p_due_at: due } : {}) });
  if (error) throw error;
}

export async function submitReview(appId: string, assessment: string, recommendation: Recommendation): Promise<void> {
  const text = assessment.trim();
  if (!text) throw new Error('ASSESSMENT_REQUIRED');
  const { error } = await supabase.rpc('submit_expert_review', { p_app: appId, p_assessment: text, p_recommendation: recommendation });
  if (error) throw error;
}

export async function decideApprove(appId: string): Promise<{ record_id: string; certificate_number: string }> {
  const out = await callFunction<{ record_id: string; certificate_number: string }>('decide', { body: { application_id: appId, decision: 'approve' } });
  return { record_id: out.record_id, certificate_number: out.certificate_number };
}

/** decide keeps the reason in the audit log only; the applicant's case screen points to the messages. */
export async function decideReject(appId: string, reason: string): Promise<void> {
  const text = reason.trim();
  if (!text) throw new Error('REASON_REQUIRED');
  await callFunction('decide', { body: { application_id: appId, decision: 'reject', reason: text } });
  await sendMessage(appId, text);
}
```

`mobile/src/lib/confirm.ts`:

```ts
import { Alert, Platform } from 'react-native';

export function confirmAsync(title: string, text: string, ok: string, cancel: string): Promise<boolean> {
  if (Platform.OS === 'web') return Promise.resolve(window.confirm(`${title}\n${text}`));
  return new Promise((resolve) => {
    Alert.alert(title, text, [
      { text: cancel, style: 'cancel', onPress: () => resolve(false) },
      { text: ok, style: 'destructive', onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) });
  });
}
```

- [ ] **Step 4: Run to verify they pass**

Run: `cd mobile && npx jest permissions actions`
Expected: PASS.

- [ ] **Step 5: Forms and panel**

`mobile/src/components/staff/RequestEvidenceForm.tsx`:

```tsx
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, ScrollView, Text, View } from 'react-native';
import { errorMessage } from '../../lib/errors';
import { requestEvidence } from '../../lib/staff/actions';
import { colors, fonts } from '../../theme';
import { ScreenHeader } from '../ScreenHeader';
import { Button, Chip, ErrorText, Field } from '../ui';

const DAYS = [7, 14, 30, null] as const;

export function RequestEvidenceForm({ appId, visible, onClose, onDone }: { appId: string; visible: boolean; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const [message, setMessage] = useState('');
  const [days, setDays] = useState<number | null>(14);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    setBusy(true);
    setError(null);
    try { await requestEvidence(appId, message, days); setMessage(''); onDone(); onClose(); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }} keyboardShouldPersistTaps="handled">
        <ScreenHeader title={t('staff.actions.request.title')} onBack={onClose} />
        <Field label={t('staff.actions.request.message')} value={message} onChangeText={setMessage} multiline maxLength={5000} style={{ minHeight: 120, textAlignVertical: 'top' }} />
        <View style={{ gap: 8 }}>
          <Text style={{ fontFamily: fonts.bold, fontSize: 13, color: colors.navy }}>{t('staff.actions.request.due')}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {DAYS.map((d) => <Chip key={String(d)} label={d === null ? t('staff.actions.request.noDue') : t('staff.actions.request.days', { count: d })} active={days === d} onPress={() => setDays(d)} />)}
          </View>
        </View>
        <Text style={{ fontFamily: fonts.regular, fontSize: 12, color: colors.muted }}>{t('staff.actions.request.hint')}</Text>
        <ErrorText>{error}</ErrorText>
        <Button title={t('staff.actions.request.send')} kind="red" onPress={send} loading={busy} disabled={!message.trim()} />
      </ScrollView>
    </Modal>
  );
}
```


`mobile/src/components/staff/ReviewForm.tsx`:

```tsx
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { errorMessage } from '../../lib/errors';
import { submitReview } from '../../lib/staff/actions';
import type { Recommendation } from '../../lib/staff/queue';
import { colors, fonts } from '../../theme';
import { ScreenHeader } from '../ScreenHeader';
import { Button, ErrorText, Field } from '../ui';

const OPTIONS: Recommendation[] = ['approve', 'reject', 'committee'];

export function ReviewForm({ appId, visible, onClose, onDone }: { appId: string; visible: boolean; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const [assessment, setAssessment] = useState('');
  const [rec, setRec] = useState<Recommendation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    if (!rec) return;
    setBusy(true);
    setError(null);
    try { await submitReview(appId, assessment, rec); setAssessment(''); setRec(null); onDone(); onClose(); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }} keyboardShouldPersistTaps="handled">
        <ScreenHeader title={t('staff.actions.review.title')} onBack={onClose} />
        <Field label={t('staff.actions.review.assessment')} value={assessment} onChangeText={setAssessment} multiline maxLength={20000} style={{ minHeight: 150, textAlignVertical: 'top' }} />
        <Text style={{ fontFamily: fonts.bold, fontSize: 13, color: colors.navy }}>{t('staff.actions.review.recommendation')}</Text>
        {OPTIONS.map((o) => (
          <Pressable key={o} onPress={() => setRec(o)} accessibilityRole="radio" accessibilityState={{ checked: rec === o }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: rec === o ? 2 : 1, borderColor: rec === o ? colors.navy : colors.line2, borderRadius: 14, padding: 14 }}>
            <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: rec === o ? 7 : 2, borderColor: rec === o ? colors.navy : colors.line2 }} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontFamily: fonts.bold, fontSize: 15, color: colors.navy }}>{t(`staff.actions.review.option.${o}`)}</Text>
              <Text style={{ fontFamily: fonts.regular, fontSize: 12, color: colors.muted }}>{t(o === 'committee' ? 'staff.actions.review.committeeHint' : 'staff.actions.review.adminHint')}</Text>
            </View>
          </Pressable>
        ))}
        <ErrorText>{error}</ErrorText>
        <Button title={t('staff.actions.review.send')} kind="red" onPress={send} loading={busy} disabled={!rec || !assessment.trim()} />
      </ScrollView>
    </Modal>
  );
}
```

`mobile/src/components/staff/RejectForm.tsx`:

```tsx
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, ScrollView, Text } from 'react-native';
import { confirmAsync } from '../../lib/confirm';
import { errorMessage } from '../../lib/errors';
import { decideReject } from '../../lib/staff/actions';
import { colors, fonts } from '../../theme';
import { ScreenHeader } from '../ScreenHeader';
import { Button, ErrorText, Field } from '../ui';

export function RejectForm({ appId, visible, onClose, onDone }: { appId: string; visible: boolean; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    const ok = await confirmAsync(t('staff.actions.decide.rejectTitle'), t('staff.actions.decide.rejectConfirm'), t('staff.actions.decide.rejectOk'), t('common.cancel'));
    if (!ok) return;
    setBusy(true);
    setError(null);
    try { await decideReject(appId, reason); setReason(''); onDone(); onClose(); } catch (e) { setError(errorMessage(e)); onDone(); } finally { setBusy(false); }
  };
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }} keyboardShouldPersistTaps="handled">
        <ScreenHeader title={t('staff.actions.decide.rejectTitle')} onBack={onClose} />
        <Field label={t('staff.actions.decide.reason')} value={reason} onChangeText={setReason} multiline maxLength={5000} style={{ minHeight: 130, textAlignVertical: 'top' }} />
        <Text style={{ fontFamily: fonts.regular, fontSize: 12, color: colors.muted }}>{t('staff.actions.decide.rejectHint')}</Text>
        <ErrorText>{error}</ErrorText>
        <Button title={t('staff.actions.decide.rejectOk')} kind="red" onPress={send} loading={busy} disabled={!reason.trim()} />
      </ScrollView>
    </Modal>
  );
}
```

`mobile/src/components/staff/ActionsPanel.tsx`:

```tsx
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { confirmAsync } from '../../lib/confirm';
import { errorMessage } from '../../lib/errors';
import { formatDate } from '../../lib/i18n';
import { decideApprove } from '../../lib/staff/actions';
import type { StaffCase } from '../../lib/staff/case';
import { availableActions } from '../../lib/staff/permissions';
import type { StaffKind } from '../../lib/staff/roles';
import { colors, fonts, shadow } from '../../theme';
import { Badge, Button, ErrorText } from '../ui';
import { RECOMMENDATION_COLORS } from './QueueCard';
import { RejectForm } from './RejectForm';
import { RequestEvidenceForm } from './RequestEvidenceForm';
import { ReviewForm } from './ReviewForm';

export function ActionsPanel({ caseData, kind, userId, onDone }: { caseData: StaffCase; kind: StaffKind; userId: string; onDone: () => void }) {
  const { t } = useTranslation();
  const { app, reviews, files } = caseData;
  const actions = availableActions(kind, app, userId);
  const [open, setOpen] = useState<'request' | 'review' | 'reject' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!actions.requestEvidence && !actions.review && !actions.decide) return null;

  const latest = reviews[0];
  const assessed = files.filter((f) => f.status === 'accepted' || f.status === 'rejected').length;

  const approve = async () => {
    const ok = await confirmAsync(t('staff.actions.decide.approveTitle'), t('staff.actions.decide.approveText'), t('staff.actions.decide.approveOk'), t('common.cancel'));
    if (!ok) return;
    setBusy(true);
    setError(null);
    try { await decideApprove(app.id); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); onDone(); }
  };

  return (
    <View style={{ gap: 12 }}>
      <Text style={{ fontFamily: fonts.heading, fontSize: 15, color: colors.navy }}>{t('staff.actions.title')}</Text>
      {actions.decide && latest && (
        <View style={{ backgroundColor: colors.white, borderRadius: 18, padding: 16, gap: 8, ...shadow }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <Text style={{ fontFamily: fonts.bold, fontSize: 14, color: colors.navy }}>{t('staff.case.review')}</Text>
            <Badge label={t(`staff.recommendation.${latest.recommendation}`)} {...RECOMMENDATION_COLORS[latest.recommendation]} />
          </View>
          <Text style={{ fontFamily: fonts.regular, fontSize: 12, color: colors.muted }}>{formatDate(latest.created_at)}</Text>
          <Text numberOfLines={4} style={{ fontFamily: fonts.regular, fontSize: 14, lineHeight: 21, color: colors.navy }}>{latest.assessment}</Text>
        </View>
      )}
      <View style={{ backgroundColor: colors.white, borderRadius: 18, padding: 16, gap: 10, ...shadow }}>
        {actions.review && <Text style={{ fontFamily: fonts.regular, fontSize: 12, color: colors.muted }}>{t('staff.evidenceProgress', { done: assessed, total: files.length })}</Text>}
        {actions.decide && <Button title={t('staff.actions.approve')} kind="red" onPress={approve} loading={busy} />}
        {actions.decide && <Button title={t('staff.actions.reject')} kind="ghost" onPress={() => setOpen('reject')} />}
        {actions.review && <Button title={t('staff.actions.review.open')} kind="navy" onPress={() => setOpen('review')} />}
        {actions.requestEvidence && <Button title={t('staff.actions.request.open')} kind="ghost" onPress={() => setOpen('request')} />}
        <ErrorText>{error}</ErrorText>
      </View>
      <RequestEvidenceForm appId={app.id} visible={open === 'request'} onClose={() => setOpen(null)} onDone={onDone} />
      <ReviewForm appId={app.id} visible={open === 'review'} onClose={() => setOpen(null)} onDone={onDone} />
      <RejectForm appId={app.id} visible={open === 'reject'} onClose={() => setOpen(null)} onDone={onDone} />
    </View>
  );
}
```

In `mobile/src/app/staff/case/[id].tsx` replace `{/* ACTIONS */}` with `{kind && userId && <ActionsPanel caseData={data} kind={kind} userId={userId} onDone={load} />}` and import `ActionsPanel`.

Keys (en / ru):
- `staff.actions.title` "Actions" / "Действия"; `staff.actions.approve` "Approve and issue the certificate" / "Одобрить и выпустить сертификат"; `staff.actions.reject` "Reject" / "Отклонить"
- `staff.actions.request.open` "Request evidence" / "Запросить доказательства"; `.title` "Request evidence" / "Запросить доказательства"; `.message` "What the applicant needs to provide" / "Что нужно от заявителя"; `.due` "Due" / "Срок"; `.days` "{{count}} days" / "{{count}} дней" (only 7, 14 and 30 are offered); `.noDue` "No deadline" / "Без срока"; `.hint` "The applicant is notified and the case moves to “Waiting for applicant”." / "Заявитель получит уведомление, дело перейдёт в «Ждут заявителя»."; `.send` "Send the request" / "Отправить запрос"
- `staff.actions.review.open` "Submit a review" / "Дать заключение"; `.title` "Expert review" / "Заключение эксперта"; `.assessment` "Assessment" / "Оценка"; `.recommendation` "Recommendation" / "Рекомендация"; `.option.approve` "Approve" / "Одобрить"; `.option.reject` "Reject" / "Отклонить"; `.option.committee` "Refer to the committee" / "Передать комиссии"; `.adminHint` "The super admin makes the decision" / "Решение примет супер-админ"; `.committeeHint` "The case moves to the committee" / "Дело перейдёт к комиссии"; `.send` "Submit the review" / "Отправить заключение"
- `staff.actions.decide.approveTitle` "Approve the application?" / "Одобрить заявку?"; `.approveText` "A Record ID and a signed certificate will be issued. This can't be undone." / "Будет присвоен Record ID и выпущен подписанный сертификат. Отменить это нельзя."; `.approveOk` "Approve" / "Одобрить"; `.rejectTitle` "Reject the application" / "Отклонить заявку"; `.reason` "Reason (the applicant will see it)" / "Причина (увидит заявитель)"; `.rejectHint` "The reason is kept in the audit log and sent to the applicant as a message from GBR." / "Причина сохранится в журнале и придёт заявителю сообщением от GBR."; `.rejectConfirm` "The applicant will be notified. This can't be undone." / "Заявитель получит уведомление. Отменить это нельзя."; `.rejectOk` "Reject" / "Отклонить"
- `errors.REASON_REQUIRED` "Enter the reason." / "Укажите причину."; `errors.REASON_TOO_LONG` "The reason is too long." / "Причина слишком длинная."; `errors.MESSAGE_REQUIRED` "Write what the applicant needs to provide." / "Напишите, что нужно от заявителя."; `errors.ASSESSMENT_REQUIRED` "Write the assessment." / "Напишите оценку."

- [ ] **Step 6: Run tests and checks**

Run: `cd mobile && npm test && npx tsc --noEmit && npx expo export --platform web --output-dir /tmp/gbr-web-export`
Expected: all PASS.

Manual (with `npm run fn:serve`): expert → "Request evidence" (14 days) → the case goes to "Waiting for applicant"; the applicant sees the request; after resubmission the expert → "Submit a review" → Approve → the super admin finds it under "Awaiting decision" → "Approve and issue the certificate" → confirmation → status "Certificate issued", and on the applicant's case "Download certificate (PDF)" opens a real PDF. On another case "Reject" with a reason → the applicant gets the reason as a message.

- [ ] **Step 7: Commit**

```bash
git add mobile && git commit -m "feat(mobile): staff actions — evidence requests, expert review, approve and reject"
```

---
### Task 7: Messages for staff

**Files:**
- Modify: `mobile/src/lib/messages.ts`, `mobile/src/app/application/[id]/messages.tsx`, locale files
- Create: `mobile/src/lib/__tests__/messages.test.ts`

**Interfaces:**
- Consumes: `Message`, `loadMessages`, `sendMessage` (3b).
- Produces: `markMessagesRead(appId: string, userId: string, onlyFrom?: string): Promise<void>`; `type SenderKind = 'me' | 'applicant' | 'gbr'`; `senderLabel(senderId: string, me: string, applicantId: string): SenderKind`.

- [ ] **Step 1: Write the failing test** — `mobile/src/lib/__tests__/messages.test.ts`:

```ts
import { markMessagesRead, senderLabel } from '../messages';

const mockCalls: [string, unknown[]][] = [];
function mockChain(result: unknown) {
  const chain: Record<string, unknown> = {};
  for (const m of ['update', 'eq', 'neq', 'is']) chain[m] = (...args: unknown[]) => { mockCalls.push([m, args]); return chain; };
  chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve);
  return chain;
}
jest.mock('../supabase', () => ({ supabase: { from: () => mockChain({ error: null }) } }));

beforeEach(() => { mockCalls.length = 0; });
const filters = () => mockCalls.filter(([m]) => m !== 'update');

test('applicants mark every message from others as read', async () => {
  await markMessagesRead('app', 'me');
  expect(filters()).toEqual([['eq', ['application_id', 'app']], ['neq', ['sender_id', 'me']], ['is', ['read_at', null]]]);
});

test('staff mark only the applicant’s messages, never other staff messages meant for the applicant', async () => {
  await markMessagesRead('app', 'expert', 'applicant');
  expect(filters()).toEqual([['eq', ['application_id', 'app']], ['eq', ['sender_id', 'applicant']], ['is', ['read_at', null]]]);
});

test('senderLabel', () => {
  expect(senderLabel('a', 'a', 'a')).toBe('me');
  expect(senderLabel('s', 'a', 'a')).toBe('gbr');
  expect(senderLabel('a', 'e', 'a')).toBe('applicant');
  expect(senderLabel('e', 'e', 'a')).toBe('me');
  expect(senderLabel('x', 'e', 'a')).toBe('gbr');
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd mobile && npx jest lib/__tests__/messages`
Expected: FAIL — the staff filter test fails (`neq` is used) and `senderLabel` is not a function.

- [ ] **Step 3: Implement** — in `mobile/src/lib/messages.ts` replace `markMessagesRead` and add `senderLabel`:

```ts
/**
 * read_at is shared by every reader. Staff therefore mark only the applicant's messages: marking
 * a colleague's message to the applicant as read would hide the applicant's unread badge.
 */
export async function markMessagesRead(appId: string, userId: string, onlyFrom?: string): Promise<void> {
  const q = supabase.from('messages').update({ read_at: new Date().toISOString() }).eq('application_id', appId);
  await (onlyFrom ? q.eq('sender_id', onlyFrom) : q.neq('sender_id', userId)).is('read_at', null);
}

export type SenderKind = 'me' | 'applicant' | 'gbr';

export function senderLabel(senderId: string, me: string, applicantId: string): SenderKind {
  if (senderId === me) return 'me';
  return senderId === applicantId ? 'applicant' : 'gbr';
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd mobile && npx jest lib/__tests__/messages`
Expected: PASS (3 tests).

- [ ] **Step 5: Messages screen** — replace `mobile/src/app/application/[id]/messages.tsx`:

```tsx
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../../../components/ScreenHeader';
import { Button, ErrorText } from '../../../components/ui';
import { errorMessage } from '../../../lib/errors';
import { formatDate } from '../../../lib/i18n';
import { loadMessages, markMessagesRead, sendMessage, senderLabel, type Message } from '../../../lib/messages';
import { useSession } from '../../../lib/session';
import { supabase } from '../../../lib/supabase';
import { colors, fonts, radii } from '../../../theme';

interface Meta { applicantId: string; holder: string | null; number: string | null }

export default function MessagesScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTranslation();
  const { session } = useSession();
  const me = session?.user.id;
  const [meta, setMeta] = useState<Meta | null>(null);
  const [list, setList] = useState<Message[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scroll = useRef<ScrollView>(null);
  const staffView = !!meta && !!me && meta.applicantId !== me;

  useEffect(() => {
    supabase.from('applications').select('applicant_id, holder_name, application_number').eq('id', id).maybeSingle()
      .then(({ data, error: e }) => {
        if (e) setError(errorMessage(e));
        else if (data) setMeta({ applicantId: data.applicant_id, holder: data.holder_name, number: data.application_number });
      });
  }, [id]);

  const load = useCallback(async () => {
    if (!me || !meta) return;
    try {
      setList(await loadMessages(id));
      await markMessagesRead(id, me, staffView ? meta.applicantId : undefined);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [id, me, meta, staffView]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 10000);
    return () => clearInterval(timer);
  }, [load]);

  const send = async () => {
    if (!text.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await sendMessage(id, text);
      setText('');
      await load();
      scroll.current?.scrollToEnd({ animated: true });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const label = (m: Message): string | null => {
    if (!me || !meta) return null;
    const kind = senderLabel(m.sender_id, me, meta.applicantId);
    if (kind === 'me') return staffView ? t('messages.you') : null;
    if (kind === 'applicant') return meta.holder ?? t('messages.applicant');
    return t('messages.fromGbr');
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={{ padding: 20, paddingBottom: 8, gap: 4 }}>
          <ScreenHeader title={t('case.messages')} />
          {staffView && <Text style={{ fontFamily: fonts.bold, fontSize: 12, color: colors.muted }}>{[meta?.number, meta?.holder].filter(Boolean).join(' · ')}</Text>}
        </View>
        <ScrollView ref={scroll} contentContainerStyle={{ padding: 20, gap: 10 }} onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}>
          {list.length === 0 && <Text style={{ fontFamily: fonts.regular, fontSize: 14, color: colors.muted }}>{t('messages.empty')}</Text>}
          {list.map((m) => {
            const mine = m.sender_id === me;
            const who = label(m);
            return (
              <View key={m.id} style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '85%', gap: 4 }}>
                {who && <Text style={{ fontFamily: fonts.bold, fontSize: 11, color: colors.muted, alignSelf: mine ? 'flex-end' : 'flex-start' }}>{who}</Text>}
                <View style={{ backgroundColor: mine ? colors.navy : colors.white, borderRadius: radii.card, padding: 12 }}>
                  <Text style={{ fontFamily: fonts.regular, fontSize: 15, lineHeight: 21, color: mine ? colors.white : colors.navy }}>{m.body}</Text>
                </View>
                <Text style={{ fontFamily: fonts.regular, fontSize: 11, color: colors.mutedLight, alignSelf: mine ? 'flex-end' : 'flex-start' }}>{formatDate(m.created_at)}</Text>
              </View>
            );
          })}
        </ScrollView>
        <View style={{ padding: 12, gap: 8, borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.white }}>
          <ErrorText>{error}</ErrorText>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
            <TextInput value={text} onChangeText={setText} multiline maxLength={5000} placeholder={t('messages.placeholder')} placeholderTextColor={colors.mutedLight}
              accessibilityLabel={t('messages.placeholder')}
              style={{ flex: 1, minHeight: 44, maxHeight: 120, borderRadius: radii.button, borderWidth: 1, borderColor: colors.line2, paddingHorizontal: 12, paddingVertical: 10, fontFamily: fonts.medium, fontSize: 15, color: colors.navy }} />
            <View style={{ width: 110 }}><Button title={t('messages.send')} onPress={send} loading={busy} disabled={!text.trim()} height={44} /></View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
```

Keys (en / ru): `messages.you` "You" / "Вы"; `messages.applicant` "Applicant" / "Заявитель".

- [ ] **Step 6: Run tests and checks**

Run: `cd mobile && npm test && npx tsc --noEmit && npx expo export --platform web --output-dir /tmp/gbr-web-export`
Expected: all PASS.

Manual: the expert writes to the applicant; the super admin opens the same conversation (sees "GBR" for the expert, "You" for own messages, the applicant's name); the applicant's case still shows the unread badge for the expert's message (`select read_at from messages …` stays null for it).

- [ ] **Step 7: Commit**

```bash
git add mobile && git commit -m "feat(mobile): staff view of case messages without stealing the applicant's unread state"
```

---
### Task 8: Remove the demo approval

**Files:**
- Delete: `mobile/src/lib/demo.ts`
- Modify: `mobile/src/app/application/[id]/status.tsx`, `mobile/scripts/write-env.sh`, `mobile/.env.example`, `supabase/demo/02_demo_flow.sql`, locale files (`case.demoApprove` removed)

**Interfaces:**
- Consumes: nothing new.
- Produces: no `demo_*` functions in the database after `npm run demo:setup`; no `EXPO_PUBLIC_DEMO_TOOLS`.

- [ ] **Step 1: App** — in `status.tsx` delete the `DEMO_TOOLS` constant, the `demoRpc` import and the `{DEMO_TOOLS && (…)}` button block. Delete `mobile/src/lib/demo.ts`. Remove `case.demoApprove` from both locale files. `grep -rn "demo\|DEMO_TOOLS" mobile/src mobile/scripts mobile/.env.example` must find nothing except unrelated words (e.g. none in code paths).

- [ ] **Step 2: Env** — remove the `EXPO_PUBLIC_DEMO_TOOLS=1` line from `mobile/scripts/write-env.sh` and `EXPO_PUBLIC_DEMO_TOOLS=` from `mobile/.env.example`.

- [ ] **Step 3: Demo SQL** — replace `supabase/demo/02_demo_flow.sql` with:

```sql
-- DEMO CLEANUP (not a migration). Idempotent.
-- Plan 3c replaced the demo decision with staff mode (expert review + the decide Edge Function).
-- This file only removes the demo functions from local databases created before that.

drop function if exists public.demo_decide(uuid);
drop function if exists public.demo__as_admin(uuid, public.application_status, text);
drop function if exists public.demo__as_system(uuid, public.application_status, text);
drop function if exists public.demo_pay(uuid);
drop function if exists public.demo_submit(uuid);
```

Run `npm run demo:setup` (repo root) and check `docker exec -i supabase_db_GBR psql -U postgres -d postgres -tAc "select proname from pg_proc where proname like 'demo%'"` prints nothing.

- [ ] **Step 4: Run tests and checks**

Run: `cd mobile && npm test && npx tsc --noEmit && npx expo export --platform web --output-dir /tmp/gbr-web-export`
Expected: all PASS. Regenerate `mobile/.env` with `mobile/scripts/write-env.sh` and confirm it has no `EXPO_PUBLIC_DEMO_TOOLS`.

- [ ] **Step 5: Commit**

```bash
git add -A mobile supabase/demo && git commit -m "chore: remove the demo approval now that staff mode decides cases"
```

---
### Task 9: Documentation and full verification

**Files:**
- Modify: `mobile/README.md`, `docs/superpowers/notes/2026-10-05-applicant-app-handoff.md` (point to the new note)
- Create: `docs/superpowers/notes/2026-10-08-staff-mode-handoff.md`

- [ ] **Step 1: `mobile/README.md`** — remove every mention of `EXPO_PUBLIC_DEMO_TOOLS` and "Demo: approve"; add a section:

````markdown
## Staff mode

Experts and super admins get a fifth tab, **Work**, behind TOTP MFA.

1. The staff member signs up in the app as usual.
2. Grant the role in Studio's SQL editor (as postgres):
   `insert into public.staff_roles (user_id, role) select id, 'expert' from auth.users where email = '<email>';` (`'super_admin'` for a super admin; a user may have both).
3. In the app, Work → "Set up the authenticator" → scan the QR code with an authenticator app → enter the code. Verifying a factor signs the user out of their other sessions. Later sign-ins ask for a code when Work is opened.

Lost authenticator: delete the user's factor in Studio (Authentication → Users → the user → MFA factors); the next visit to Work enrols a new one.

What each role sees: an expert sees only cases assigned to them (To do / Waiting for applicant / Finished), assesses and comments evidence, requests evidence and submits a review. A super admin sees every submitted case (Unassigned / Awaiting decision / In review / Waiting for applicant / Finished), assigns experts and approves or rejects through the `decide` function (needs `npm run fn:serve` with `CERT_SIGNING_KEY`).

Testing without a phone authenticator — print the current code for a key shown in the app:

```bash
python3 -c "import base64,hmac,struct,sys,time;s=sys.argv[1].replace(' ','').upper();k=base64.b32decode(s+'='*(-len(s)%8));h=hmac.new(k,struct.pack('>Q',int(time.time())//30),'sha1').digest();o=h[-1]&15;print('%06d'%((struct.unpack('>I',h[o:o+4])[0]&0x7fffffff)%1000000))" "<KEY>"
```
````

- [ ] **Step 2: Handoff note** — `docs/superpowers/notes/2026-10-08-staff-mode-handoff.md`:

```markdown
# Staff mode — handoff notes for sub-project 2 (web Expert Portal) and Plan 3d

Plan 3c added an interim staff mode to `mobile/`: Work tab (`app/(tabs)/work.tsx`) behind TOTP MFA (`lib/staff/mfa.ts`, `components/staff/MfaGate.tsx`), queue (`lib/staff/queue.ts`), case view (`app/staff/case/[id].tsx`), evidence viewer (`app/staff/evidence/[fileId].tsx`), actions (`lib/staff/actions.ts`). No backend changes. The pure rules worth porting to the web portal: `bucketOf`, `availableActions`, `canAssess`, staff `markMessagesRead` (mark only the applicant's messages — `read_at` is shared).

## Known gaps

- No notification to an expert when a case is assigned, no SLA or deadline view in the queue — `notifications` are only created on status changes.
- The queue loads at most 200 non-draft cases ordered by submission date; a large backlog needs server-side paging and filters.
- Only the current version of an evidence file is shown; version history needs a viewer.
- PDFs open in the in-app browser, not a native viewer.
- Committee voting, country officer and finance roles, appeals — sub-project 2.
- MFA recovery codes are not used (experimental in Supabase); a super admin resets a lost factor in Studio.
- Deleting a draft still leaves its Storage objects (from 3b).
- Measurement units are stored as display text in the applicant's language (from 3b).
```

In `docs/superpowers/notes/2026-10-05-applicant-app-handoff.md` replace the first bullet under "Plan 3c must" with "Done in Plan 3c — see `2026-10-08-staff-mode-handoff.md`."

- [ ] **Step 3: Full verification**

```bash
cd mobile && npm test && npx tsc --noEmit && npx expo export --platform web --output-dir /tmp/gbr-web-export
cd .. && npm run demo:setup
```

Expected: every Jest suite passes (report the count), tsc clean, export succeeds, no `demo%` functions.

End-to-end on Expo web (port 8090, loopback Supabase, `npm run fn:serve`), with three new users — applicant, expert, super admin (roles granted by the README SQL; MFA enrolled through the UI; codes from the README one-liner). Use Playwright for file uploads (files must sit inside the repo, e.g. `.playwright-mcp/`, removed afterwards):

1. Applicant: sign up, full wizard with video, two photos, PDF protocol, two witnesses, rules, paid via the README SQL, submit → "Under review".
2. Super admin: Work → enrol MFA → the case is under "Unassigned" → assign the expert → it moves to "In review".
3. Expert: Work → enrol MFA → the case is under "To do"; a second, unassigned case is **not** visible. Play the video, reject one photo with a comment, accept the rest, "Request evidence" (14 days).
4. Applicant: the case shows the request, "Rejected" and the GBR comment on the photo; upload a new photo, "Send for review again".
5. Expert: accept the new photo, "Submit a review" → Approve.
6. Super admin: the case is under "Awaiting decision" with "Recommends approval" → approve → "Certificate issued"; the applicant downloads the PDF; the record is in Registry and Verify.
7. A second applicant case: the super admin assigns, the expert reviews "Reject", the super admin rejects with a reason → the applicant sees "Rejected" and the reason in Messages with the unread badge.
8. Messages: the super admin opens the first case's conversation → the expert's message to the applicant is still unread for the applicant.

Report every step's result; anything failing is fixed before committing (use superpowers:systematic-debugging).

- [ ] **Step 4: Commit**

```bash
git add mobile/README.md docs/superpowers/notes && git commit -m "docs: staff mode README and handoff for the web portal"
```
