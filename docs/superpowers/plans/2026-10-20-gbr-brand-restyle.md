# GBR brand restyle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the mobile app and the web portal (expert portal and Control Center) one visual identity, the light "clean registry" look in the Global Best of Records navy, with the real logo.

**Architecture:** One file, `shared/brand.ts`, holds every brand value (palette, font names, product name, radii). `mobile/src/theme.ts` and `web/src/theme.ts` derive from it; nothing else may contain a colour literal or a font name. Mobile is migrated by removing old token keys so `tsc` lists every usage to fix; web by re-pointing the Mantine theme and renaming the `gbrRed` colour to `danger`. A guard test fails the build if a hex literal, old font name, or old product name reappears.

**Tech Stack:** TypeScript, Expo / React Native (Jest), Vite + React + Mantine 8 (Vitest), `@expo-google-fonts/montserrat`, `@fontsource/montserrat`.

**Spec:** `docs/superpowers/specs/2026-10-20-gbr-brand-restyle-design.md`

Work on a new branch `feat/brand-restyle` cut from `main`. The first commit carries the spec, this plan and `docs/design/brand/`.

## Global Constraints

- Palette (spec section 4): navy `#233C59`, navyDark `#1B2F46`, ink `#262626`, muted `#5B6B7F`, line `#D9E0E8`, chip `#EAF0F6`, bg `#F6F8FB`, surface `#FFFFFF`, success `#1F6B45` on `#E5F2EA`, warning `#7A4A00` on `#FFF1D6`, danger `#B3261E` on `#FCE8E6`.
- Plan's own additions (my calls, not in the spec): line2 `#C3CDD9`, mutedLight `#8A96A8` (placeholders only), dangerBorder `#F0B8B3`, onNavy `#FFFFFF`, onNavyMuted `#B7C6D9`, overlay `rgba(35,60,89,0.45)`.
- Typeface: Montserrat 400, 500, 600, 700, 800, Latin and Cyrillic, bundled, never fetched from a CDN (Kazakhstan data residency).
- Shape: cards radius 12, buttons 10, chips pill; 1 px `line` borders; no shadows.
- Name: "Global Best of Records"; short "GBR". "GBR Records" and "The World Book of Records" must not remain anywhere.
- Red appears only for danger states (error, rejected, declined, revoked, destructive actions).
- No new features; no change to flows, copy meaning, data or permissions. Logo files are the PNGs in `docs/design/brand/`.
- Gates that must stay green: `cd mobile && npx tsc --noEmit -p . && npm test`; `npm --prefix web run typecheck && npm --prefix web test && npm --prefix web run build`.
- Visual checks run the mobile web build on local demo data: restore the file `mobile/.env.local.staging-paused` to `mobile/.env.local` only at the end of Task 8; the `gbr-mobile-web-loopback` entry of `.claude/launch.json` points the app at local Supabase.

## Review Focus

1. Russian strings are longer and Montserrat is wider than Manrope: buttons, tab labels, chips and the 13-step wizard headers must wrap or shorten, never clip or overflow at 375 px width.
2. A font weight missing from the loaded set falls back to a system font, and Cyrillic would look wrong: every `fonts.*` value must be a font that `useFonts` loads.
3. A phone in dark mode or with large text: the app must stay legible (light palette forced, text scaled to 1.3 without clipping).
4. Red leaking back as decoration: an accent usage left as danger colour would look like an error.
5. Contrast: muted text on `bg` and white on `navy` must meet 4.5:1; status chips must stay readable.

---

### Task 1: Brand tokens

**Files:**
- Create: `shared/brand.ts`
- Test: `shared/__tests__/brand.test.ts` (the web Vitest config already includes `shared/**/*.test.ts`)

**Interfaces:**
- Produces: `export const brand: { name: 'Global Best of Records'; shortName: 'GBR'; colors: BrandColors; fonts: { family: 'Montserrat'; weights: readonly [400, 500, 600, 700, 800] }; radii: { card: 12; button: 10; pill: 18 } }` and `export type BrandColors` with exactly the keys: `navy, navyDark, ink, muted, mutedLight, line, line2, chip, bg, surface, success, successBg, warning, warningBg, danger, dangerBg, dangerBorder, onNavy, onNavyMuted, overlay`.

- [ ] **Step 1: Write the failing tests** in `shared/__tests__/brand.test.ts`: `exposes the approved palette` (assert every spec value from Global Constraints, character for character); `uses the full product name`; `lists Montserrat weights 400 to 800`; `body text and white-on-navy meet 4.5:1` (compute WCAG contrast for ink on surface, ink on bg, muted on bg, surface on navy, onNavyMuted on navy, success on successBg, warning on warningBg, danger on dangerBg; each >= 4.5).
- [ ] **Step 2: Run** `npm --prefix web test -- brand` → fails (module missing).
- [ ] **Step 3: Implement** `shared/brand.ts` with the values above, as a `const` object with `as const`; no logic.
- [ ] **Step 4: Run** `npm --prefix web test -- brand` → all pass. If a contrast pair fails, adjust only the plan's own additions (`onNavyMuted`, `muted`'s neighbours), never navy or the spec values, and say so in the commit body.
- [ ] **Step 5: Commit** `feat(brand): shared brand tokens` (also `git add docs/superpowers/specs/2026-10-20-gbr-brand-restyle-design.md docs/superpowers/plans/2026-10-20-gbr-brand-restyle.md docs/design/brand` in this first commit).

### Task 2: Mobile theme, fonts and logo component

**Files:**
- Modify: `mobile/src/theme.ts`, `mobile/src/app/_layout.tsx`, `mobile/package.json`
- Create: `mobile/src/components/Logo.tsx`, `mobile/assets/images/brand/` (copy `logo-light.png`, `mark-navy.png`, `mark-white.png` from `docs/design/brand/`)
- Test: `mobile/src/__tests__/theme.test.ts`, `mobile/src/components/__tests__/Logo.test.tsx`

**Interfaces:**
- Consumes: `brand` from `../../shared/brand` (relative import, as `mobile/src/lib/staff/actions.ts` does for `shared/staff`).
- Produces: `colors` with the `BrandColors` keys plus unchanged names `white` (= surface); old keys `red`, `redDark`, `accentOnNavy`, `onNavySoft`, `navyLine` are **removed** so `tsc` flags every usage. `fonts = { heading, headingMedium, regular, medium, semibold, bold }` mapping to Montserrat 800, 700, 400, 500, 600, 700 (`Montserrat_800ExtraBold` etc.). `radii = { card, cardLg, button, pill }` from brand. `shadow` is **removed** and replaced by `edge: { borderWidth: 1, borderColor: string }`. `export function Logo({ variant, height }: { variant: 'full' | 'mark' | 'markWhite'; height: number }): JSX.Element`.

- [ ] **Step 1: Write failing tests.** `theme.test.ts`: `colors mirror the brand palette`; `every fonts value is loaded by the root layout` (import the exported `appFonts` map from `_layout.tsx`, assert each `fonts.*` value is a key of it); `theme has no shadow export`. `Logo.test.tsx`: renders an `Image` with accessibility label `Global Best of Records` for each variant and the right aspect ratio (full 794:1050, mark 1:1).
- [ ] **Step 2: Run** `cd mobile && npm test -- theme Logo` → fail.
- [ ] **Step 3: Implement.** Install `@expo-google-fonts/montserrat`, remove `@expo-google-fonts/manrope` and `@expo-google-fonts/unbounded`. In `_layout.tsx` export `appFonts` (the six Montserrat weights used) and pass it to `useFonts`. Rewrite `theme.ts` from `brand`. Add `Logo.tsx` using `expo-image` or `Image` with `require` of the copied PNGs; label from `brand.name`.
- [ ] **Step 4: Run** the two tests → pass. `npx tsc --noEmit -p .` is expected to **fail** now, listing every use of a removed key; this list drives Tasks 3 and 4. Do not commit a red `tsc`: commit after Task 4. Commit tests and theme together with Task 3 only if `tsc` passes; otherwise keep working tree and continue.

### Task 3: Mobile colour migration (red to accent or danger)

**Files:** every file `tsc` reports after Task 2; the usages today are in `mobile/src/app/(tabs)/{_layout,cabinet,index,records,verify}.tsx`, `application/[id]/{status.tsx,wizard/[step].tsx}`, `consent.tsx`, `how-it-works.tsx`, `notifications.tsx`, `profile.tsx`, `record/[recordId].tsx`, `staff/case/[id].tsx`, `witness/[token].tsx`, `components/{AuthForm,EvidenceUploader,ui}.tsx`, `components/staff/{QueueCard,WitnessCard}.tsx`, `components/wizard/steps.tsx`, `lib/{applications,assessment}.ts`.
- Test: `mobile/src/lib/__tests__/status-tones.test.ts` (new)

**Interfaces:**
- Consumes: Task 2 `colors`, `edge`.
- Produces: no new exports; behaviour rule below.

Rule (classification of the old `colors.red`):
- **Accent → `colors.navy`:** primary buttons (`Button kind="red"` becomes `kind="navy"`, and the `'red'` kind is removed from `ui.tsx`), text links, "continue", "see all", active tab tint, how-it-works step numbers, record result numbers, upload progress bar, unread dot, unread-message badge, current step in the wizard progress bar and status timeline, scan laser and scan button, notification left border.
- **Danger → `colors.danger` with `dangerBg` / `dangerBorder`:** verify "not found" and "error" cards, invalid-certificate tone, "not saved", declined and rejected badges, evidence upload error, delete and destructive links ("Delete", "Delete my account" section), failed timeline step, "no expert assigned".
- The `'#2E8B57'`, `'#FBE4E8'`, `'#F2C4CC'`, `'#BFE5CF'` literals become `colors.success`, `colors.dangerBg`, `colors.dangerBorder`, `colors.successBg`.
- Every `...shadow` becomes `...edge`.

- [ ] **Step 1: Write the failing test** `status-tones.test.ts`: for `applications.ts` status tones and `assessment.ts` outcomes, `rejected` returns `fg === colors.danger` and `bg === colors.dangerBg`; `approved`/verified returns success tones; no tone returns navy for a failure.
- [ ] **Step 2: Run** `cd mobile && npm test -- status-tones` → fails.
- [ ] **Step 3: Migrate** file by file following the rule, driven by `npx tsc --noEmit -p .` until it is clean.
- [ ] **Step 4: Run** `cd mobile && npx tsc --noEmit -p . && npm test` → pass.
- [ ] **Step 5: Commit** `refactor(mobile): brand palette, Montserrat, red only for danger` (Tasks 2 and 3 together).

### Task 4: Mobile layout: light heroes, logo placement, name

**Files:**
- Modify: `mobile/src/app/(tabs)/index.tsx`, `mobile/src/app/record/[recordId].tsx`, `mobile/src/app/witness/[token].tsx`, `mobile/src/components/ScreenHeader.tsx`, `mobile/src/components/AuthForm.tsx`, `mobile/src/app/(tabs)/verify.tsx`, `mobile/app.json`, `mobile/assets/images/{icon,splash-icon,android-icon-foreground,android-icon-background,android-icon-monochrome,favicon}.png`
- Test: `mobile/src/app/__tests__/brand-strings.test.tsx` (new)

**Interfaces:**
- Consumes: `Logo`, `colors`, `brand.name`.

Behaviour:
- Home, record card and witness headers become light (`colors.bg` or `surface`, navy text, `Logo variant="full"` small in the home header, replacing the "GBR" square and "GBR Records"). The eyebrow "THE WORLD BOOK OF RECORDS" is removed. The record result number (48 px) is navy on the light header.
- Navy is kept for call-out cards: certificate card in `status.tsx`, "to pay" card in `wizard/steps.tsx`, the camera box in `verify.tsx`. Text on them uses `onNavy` / `onNavyMuted`.
- `ScreenHeader` dark variant uses `onNavyMuted` border; sign-in and sign-up show `Logo variant="full"` at about 140 px above the form.
- Camera and photo permission texts in `app.json` name "Global Best of Records". Icon and splash: `logo-light` centred on white; Android adaptive foreground `mark-navy` on white; monochrome `mark-white`. Set `"userInterfaceStyle": "light"` (light palette only).

- [ ] **Step 1: Write the failing test** `brand-strings.test.tsx`: home screen renders an element with accessibility label `Global Best of Records` and no text `GBR Records` or `THE WORLD BOOK OF RECORDS`; `app.json` contains no `GBR Records` and has `userInterfaceStyle: "light"`.
- [ ] **Step 2: Run** `cd mobile && npm test -- brand-strings` → fails.
- [ ] **Step 3: Implement** the layout changes and regenerate the six icon PNGs from `docs/design/brand/` (scale and centre with `sips`; keep the existing file names and pixel sizes).
- [ ] **Step 4: Run** `cd mobile && npx tsc --noEmit -p . && npm test` → pass.
- [ ] **Step 5: Commit** `feat(mobile): light headers, real logo, full product name`.

### Task 5: Mobile visual pass

**Files:** any mobile file where a defect is found; screenshots go to `docs/design/brand/screens/` (not committed unless the owner asks).

- [ ] **Step 1:** Start `gbr-mobile-web-loopback` (needs `mobile/.env.local` absent; local Supabase and demo data up: `npm run db:reset && npm run demo:setup`), emulate 375x812.
- [ ] **Step 2:** In English and Russian capture: home, registry, record card, verify, sign-in, sign-up, consent, profile, cabinet, wizard steps 1, 2, payment and submit, application status, notifications, witness screen. For Review Focus 1 and 3, also load the Russian build with browser zoom 130% and confirm no clipped or overlapping text.
- [ ] **Step 3:** Fix every defect found (overflow, red leftovers, low contrast); re-capture those screens. A defect fix that needs no new test needs none; a logic change needs one.
- [ ] **Step 4: Run** `cd mobile && npx tsc --noEmit -p . && npm test` → pass; send the owner the screenshots.
- [ ] **Step 5: Commit** `fix(mobile): visual pass for the new identity`.

### Task 6: Web theme, fonts and logo

**Files:**
- Modify: `web/src/theme.ts`, `web/index.html`, `web/src/main.tsx`, `web/package.json`, `web/src/components/HeaderControls.tsx`, `web/src/locales/{en,ru}.json`
- Create: `web/src/components/Logo.tsx`, `web/public/favicon.png` (from `mark-navy.png`), `web/src/assets/brand/` (`logo-light.png`, `mark-navy.png`)
- Rename colour: every `gbrRed` in `web/src/**` becomes `danger` (about 70 usages across components and pages; mechanical).
- Test: `web/src/__tests__/theme.test.ts`, `web/src/components/__tests__/Logo.test.tsx`

**Interfaces:**
- Consumes: `brand` via the `@shared/brand` alias.
- Produces: Mantine `theme` with `primaryColor: 'navy'`, `colors: { navy, danger, steel }` where `navy[8] === brand.colors.navy` and `danger[8] === brand.colors.danger`, `primaryShade: { light: 8, dark: 4 }`, `fontFamily` and `headings.fontFamily` both `'Montserrat, system-ui, sans-serif'`, `defaultRadius: 'md'`; `export function Logo({ variant, height }: { variant: 'full' | 'mark'; height: number }): JSX.Element` (alt text from `brand.name`).

- [ ] **Step 1: Write failing tests.** `theme.test.ts`: `navy shade 8 is the brand navy`; `danger shade 8 is the brand danger`; `no colour called gbrRed remains` (theme colour keys); `font is Montserrat`. `Logo.test.tsx`: renders an `img` with alt `Global Best of Records`.
- [ ] **Step 2: Run** `npm --prefix web test -- theme Logo` → fail.
- [ ] **Step 3: Implement.** Install `@fontsource/montserrat`, import weights 400, 500, 600, 700, 800 (latin and cyrillic subsets) in `main.tsx`; delete the Google Fonts `<link>` and `preconnect` lines from `index.html`, set its title to `Global Best of Records · Expert Portal` and the favicon link. Rebuild the theme from `brand`; hand-write the 10-shade `navy` and `danger` tuples (light tints to dark) with shade 8 pinned. Replace the text brand in `HeaderControls.tsx` with `Logo variant="full"` (height about 40) and use it on `LoginPage`, `MfaPage`, `WelcomePage`. Update locale strings: `GBR Expert Portal` becomes `Global Best of Records · Expert Portal` (and the Russian equivalents), `app.brand` becomes `Global Best of Records`.
- [ ] **Step 4: Run** `npm --prefix web run typecheck && npm --prefix web test && npm --prefix web run build` → pass; fix any test that asserted the old titles.
- [ ] **Step 5: Commit** `feat(web): brand theme, bundled Montserrat, logo`.

### Task 7: Web visual pass

**Files:** any web file where a defect is found.

- [ ] **Step 1:** Start `gbr-web-portal` (`npm run web:env` first), sign in as a demo staff user (`npm run demo:staff`).
- [ ] **Step 2:** Capture at desktop width: sign-in and MFA, queue, case card with each tab, evidence viewer, notifications, privacy page, and every Control Center page (categories, a category, rules, staff, countries and settings, payments with a drawer, audit log, records with a drawer). Check the light and dark colour schemes if the header offers the toggle (Review Focus 3, 5).
- [ ] **Step 3:** Fix defects (status badges, alerts, buttons colour roles) and re-capture; red must appear only on danger alerts, reject and cancel buttons, and error toasts.
- [ ] **Step 4: Run** `npm --prefix web run typecheck && npm --prefix web test && npm --prefix web run build` → pass; send the owner the screenshots.
- [ ] **Step 5: Commit** `fix(web): visual pass for the new identity`.

### Task 8: Guard test, name sweep and final gate

**Files:**
- Create: `shared/__tests__/brand-guard.test.ts`
- Modify: any file the guard flags; restore `mobile/.env.local` from `mobile/.env.local.staging-paused`.

**Interfaces:**
- Consumes: the repo file tree (read with `fs` from the repo root, like the Vitest `include` already scans from root).

- [ ] **Step 1: Write the failing test** `brand-guard.test.ts` with three tests over `mobile/src`, `web/src`, `mobile/app.json`, `web/index.html` (skip `*.test.*`, `node_modules` and `shared/brand.ts`; locale JSON files are scanned by the name test): `no colour literals outside shared/brand.ts` (regex `#[0-9a-fA-F]{3,8}\b` and `rgba?\(`; allow-list only the two theme files for non-literal derivations, none for literals); `no legacy font names` (`Unbounded`, `Manrope`); `no legacy product names` (`GBR Records`, `World Book of Records`, `GBR Expert Portal`) across `mobile`, `web`, `shared`, `supabase/functions` (excluding `docs/`).
- [ ] **Step 2: Run** `npm --prefix web test -- brand-guard` → fails if anything slipped through; fix every hit (known candidates: `Icon.tsx` default colour `'#000'` and the SVG `stroke="#FFFFFF"` in `verify.tsx`, which become `colors.*` values; web locale strings).
- [ ] **Step 3: Run** the full gate: `cd mobile && npx tsc --noEmit -p . && npm test`; `npm --prefix web run typecheck && npm --prefix web test && npm --prefix web run build`; `npm run fn:check` (the notify function must be untouched) → all green. Restore `mobile/.env.local`.
- [ ] **Step 4:** Set the spec's `Status` line to "implemented", add `docs/superpowers/notes/2026-10-20-brand-restyle-handoff.md` (what changed, how to change a brand value, deferred: certificate PDF and e-mails, expired domain). Offer the owner to copy the handoff to `~/Desktop/VSC Settings/GBR/`.
- [ ] **Step 5: Commit** `test(brand): guard against stray colours, fonts and names` and `docs: brand restyle handoff`.
