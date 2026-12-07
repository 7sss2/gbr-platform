# Brand restyle handoff (2026-10-20)

Spec: `docs/superpowers/specs/2026-10-20-gbr-brand-restyle-design.md`. Plan: `docs/superpowers/plans/2026-10-20-gbr-brand-restyle.md`.

## What changed

- One source of brand values: `shared/brand.ts` (palette, font family and weights, product name, radii). `mobile/src/theme.ts` and `web/src/theme.ts` derive from it.
- Light "clean registry" look: navy `#233C59` as the single accent, white cards with a 1 px border, no shadows. Red appears only for danger (errors, rejected, declined, revoked, destructive actions).
- Montserrat (400 to 800, Latin and Cyrillic), bundled: `@expo-google-fonts/montserrat` in the app, `@fontsource/montserrat` in the portal. Nothing is fetched from Google at runtime.
- Real logo: `docs/design/brand/*.png` (cut from the two JPGs the owner supplied). In the app: `Logo` component on home, sign-in, sign-up and the witness screen; app icon, splash, Android adaptive icons and favicon regenerated. In the portal: `Logo` in the header, sign-in, MFA and welcome pages, plus a favicon.
- Name: "Global Best of Records" (app display name, permission texts, portal title and locale strings, READMEs).
- Mobile: heroes on home, record card and witness screen are light; navy call-out cards remain (certificate, amount to pay, QR camera box) with white controls on them.
- Web: Mantine `navy` and `danger` scales are computed from the brand colours (`gbrRed` renamed to `danger`); shade 8 is the exact brand value.
- A guard test, `shared/__tests__/brand-guard.test.ts`, fails if a colour literal, an old font name, or an old product name reappears.

## How to change a brand value

Edit `shared/brand.ts`. The contrast test (`shared/__tests__/brand.test.ts`) must stay green (4.5:1 for text pairs). The apps pick the change up; `mobile/app.json` (splash and Android adaptive background, white) is the only place that holds a literal colour, and the guard test checks it against the brand.

## Rulings made while building

- Fonts live in `mobile/src/fonts.ts` so tests do not import the whole layout.
- The home, record and witness headers are white with a 1 px bottom line; step and timeline "done" markers use `onNavyMuted`, the current one `navy` (red was the old "current").
- Removed the broken `ios.icon` reference in `app.json` (`assets/expo.icon` never existed); iOS uses the top-level icon.
- App display name was "Global Best of Records", later shortened to `GBR` for the launcher; the Expo `slug` is still `mobile`.
- `mobile/app.json` forces `userInterfaceStyle: light` (the app has no dark palette). The portal keeps the dark scheme it already had.

## Not done on purpose

- ~~Certificate PDF and e-mail templates~~: done in the follow-up branch `feat/brand-certificate-emails` (see "Certificate and e-mails" below).
- No vector logo exists; PNGs are enough for the screens, not for print.
- Public site `globalbestrecords.com` could not be seen (the domain has expired); matching it is a later step. Renew the domain.

## Known local-only noise seen during checks

- Verify-by-ID and application submit show `HTTP_503` on the local stack because Edge Functions are not served there. Error cards render correctly; not a regression.

## Final review (fresh reviewer, Opus) and what is left

Verdict: ready to merge with fixes. Fixed in the last commit, each with a test that failed first: the welcome page showed the logo twice (`WelcomePage.test.tsx`), and the wizard header could push the save indicator off screen in Russian at 360 to 375 px (`StepHeaderRow.test.tsx`).

Minors fixed after the review (owner's choice):
- Guard test: legacy names are matched case-insensitively, `hsl()`/`hsla()` are caught, `shared/` (except `brand.ts`) is scanned for colours, `app.json` is checked for any hex length, and named colours in mobile styles (`color: 'red'`) fail. The portal is not checked for named colours, because there words like `'teal'` are Mantine scale names. A self-test pins what each pattern catches.
- Wizard progress: "done" segments use `muted` (4.09:1 against `line`, was 1.3:1).
- Leftovers: `dark` prop removed from `ScreenHeader`, unused locale keys `app.title` and `app.brand` removed, app copies of `logo-light.png` downscaled to 272x360 (60 KB, enough for 96 pt at @3x; the full-size original stays in `docs/design/brand`).

Not done, with reason:
- Tab bar inactive colour stays `muted`. `mutedLight` on white is 3.0:1, below the 4.5:1 the spec requires for text (tab labels are 11 px text).

Deferred (owner decides later):
- ~~Launcher name~~: done, `app.json` `name` is `GBR` (owner's choice). Logo, permission texts, certificate and e-mails keep the full name.
- Certificate card on navy: both buttons are identical white ghosts, the primary action does not stand out.
- Dark scheme of the portal (pre-existing): filled danger buttons and the overdue date have lowish contrast in dark.

Not verified by the reviewer (needs a device): Android 12+ splash masking of the portrait logo, text clipping at font scale 1.3 and above, tab label truncation at 320 px with five staff tabs.

## Certificate and e-mails (follow-up, 2026-10-20)

Owner's rulings: all navy (no red frame or heading), slogan "EVERY RECORD IS A HISTORY" removed, PNG logo is fine for now.

- Edge Functions cannot import `shared/`, so `supabase/functions/_shared/brand.ts` is a copy; `npm run brand:sync` refreshes it and the guard test fails if the two differ.
- Certificate (`_shared/certificate.ts`): the logo (it carries the product name) replaces the "GBR" wordmark and the old subtitle; frames and heading are navy, secondary text is `muted`; Montserrat Regular and Bold replace Noto Sans. Assets live in `_shared/certificate-assets/` (fonts, OFL licence, `logo.png` at 420 px tall, about 300 dpi at the printed size); `decide` and `record-manage` ship them via `static_files`. `loadFonts` became `loadCertificateAssets`, the dependency `loadFonts` became `loadAssets`.
- E-mails: the header is the product name in navy capitals; body text in `ink`, Montserrat with Arial fallback (most mail clients will show Arial). Staff invite and access e-mails name "Global Best of Records Expert Portal" ("портал эксперта Global Best of Records").
- Guard test now covers `supabase/functions` for legacy names and colour literals.
- Already issued certificates keep the old look until reissued from the Control Center.
- Long record titles: `fitLines` now picks the largest size at which the title wraps into two lines (from 20 pt down to 10 pt) and truncates only at 10 pt; a 200-character title fits on two lines at about 13 pt.

## App logo: round mark, centred (2026-10-20)

Owner's choice: in the mobile app the logo is the round mark only (no wordmark, no frame), centred, on home, sign-in/sign-up and the witness screen (`Logo variant="mark" centered`). On home the language badge is pinned to the right. The full logo stays for the app icon, splash, the portal and the certificate. `mark-navy.png` and `mark-white.png` had a near-transparent navy haze (alpha 1-3) that showed as a pale square on iOS; their background is now fully transparent and the mark fully opaque (originals in `docs/design/brand` updated too).
