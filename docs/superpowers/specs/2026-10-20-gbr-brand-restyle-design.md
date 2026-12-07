# GBR: one visual identity across the product (design)

Date: 2026-10-20. Status: implemented.

## 1. Why

The product (mobile app, expert portal, Control Center) was built with a placeholder look: dark navy `#0B1F3A`, red `#C8102E` as the main accent, Unbounded headings, Manrope text, a "GBR" square instead of the logo. The real brand is the Global Best of Records logo: a globe mark, a frame, near-black "GB" and navy "R", set in a Montserrat-like face, on navy `#233C59`. The owner wants the product to look like that brand, and to look the same everywhere. A later step (not in this work) may align it further with the public GBR site, whose domain has expired and which we could not see.

## 2. Direction (chosen by the owner)

Variant A, "clean registry": light and airy, close to an official document. Near-white page, white cards with a thin border, no shadows. One accent colour, the logo navy. Red leaves the interface as a brand colour.

The owner also chose how the logo is used: the framed light logo in headers and on sign-in, and the globe mark alone in small places. The owner did not pick the navy "card" logo for the app icon.

## 3. Goals, non-goals, anti-goals

Goals
- Mobile app, expert portal and Control Center share one palette, one typeface, one logo set, one name.
- Every screen reads as the Global Best of Records brand at first glance.
- One source of truth for brand values, so the three surfaces cannot drift apart.

Non-goals
- No new features (no "record of the day", sharing, dark theme).
- No change to flows, screens' structure, copy meaning, data, or permissions.
- No vector redraw of the logo (only PNGs exist, see section 6).
- No alignment with the public website yet.

Anti-goals (a failure even if it technically works)
- Hard-coded colours or font names reappearing outside the shared brand file.
- Red used as decoration. Red stays only for danger states (error, revoked certificate, destructive action).
- Text that stops being readable (contrast) or Cyrillic that falls back to a system font.
- A restyle that quietly changes behaviour or breaks tests.

## 3a. Constraints

- Mobile is Expo / React Native (`mobile/src/theme.ts`, StyleSheets, ~35 literal hex values elsewhere). Web is Vite + React + Mantine (`web/src/theme.ts`, ~4 literal hex values).
- Shared code lives in `shared/` (TypeScript, imported by both). The mobile app must keep building under Expo and the React Compiler.
- The UI is English and Russian; the typeface must include Cyrillic.
- Data residency work (Kazakhstan) is in progress: the web portal must not load fonts from a third-party CDN. Fonts are bundled.
- Existing tests must keep passing (`npm --prefix web test`, `cd mobile && npm test`).

## 4. Brand tokens

One file, `shared/brand.ts`, exports the palette, type scale and name. `mobile/src/theme.ts` and `web/src/theme.ts` read from it and add only platform specifics (React Native style objects, Mantine theme).

Palette. Values below are my calls derived from the logo's `#233C59`; tune by eye on screens.

| Role | Value | Use |
| --- | --- | --- |
| navy | `#233C59` | primary buttons, headings, links, active tab, result numbers |
| navyDark | `#1B2F46` | pressed state, rare dark surfaces |
| ink | `#262626` | body text (the logo's "GB" colour) |
| muted | `#5B6B7F` | secondary text |
| line | `#D9E0E8` | card and input borders |
| chip | `#EAF0F6` | filter chips, neutral fills |
| bg | `#F6F8FB` | page background |
| surface | `#FFFFFF` | cards, sheets |
| success / successBg | `#1F6B45` / `#E5F2EA` | "Verified", approved |
| warning / warningBg | `#7A4A00` / `#FFF1D6` | needs attention |
| danger / dangerBg | `#B3261E` / `#FCE8E6` | errors, revoked certificate, destructive |

Typeface: Montserrat, weights 400, 500, 600, 700, 800, Latin and Cyrillic. Headings 700 to 800, body 400 to 500. Bundled with the apps (mobile via `@expo-google-fonts/montserrat`, web via self-hosted `@fontsource` files), never fetched from Google at runtime.

Shape: cards 12 px radius, buttons 10 px, chips pill; 1 px `line` borders; no shadows.

Name: the full name is "Global Best of Records", the short form "GBR". "GBR Records" and "The World Book of Records" are retired everywhere, including the camera and photo permission texts in `mobile/app.json`.

## 5. Where it applies

Mobile app (all screens): home, registry, record card, verify, cabinet, sign-in and sign-up, consent, profile, notifications, the 13-step wizard, application status, witness screen, staff "Work" tab, info screens. Tab bar uses navy for active.

Web: sign-in and MFA, queue, case card, evidence viewer, notifications, privacy page, and all Control Center pages (categories, rules, staff, countries and settings, payments, audit log, records). Mantine theme rebuilt around `navy`; the red Mantine palette is removed or limited to danger.

Brand assets: app icon, splash screen, favicon, in-app logo, web header logo.

Deferred by the owner (not in this work): the certificate PDF and the e-mail templates. They touch signed-PDF generation and the notify function and get their own pass after the screens.

## 6. Logo files

The owner has only two JPG images (light version with frame, navy version with white card). Cut into transparent PNGs in `docs/design/brand/`: `logo-light.png` (794x1050), `logo-card.png` (737x992), `mark-navy.png` and `mark-white.png` (582x582), plus the two source JPGs. They are raster, adequate for headers and icons, not for large print.

Use, as chosen by the owner: `logo-light` in headers and on sign-in, `mark-navy` for small spots (tab icon, favicon, avatars). My calls: the app icon and splash use `logo-light` on a white background; `mark-white` is available for any dark surface; Android adaptive icon foreground is `mark-navy`. If a vector original appears later, swap the files without touching code.

## 7. Done means

- `shared/brand.ts` is the only place with brand hex values and font names; a search of `mobile/src` and `web/src` finds none elsewhere (status colours come from the same file).
- Every mobile screen listed above and every web page checked visually at phone width (mobile) and desktop width (web), before and after screenshots kept for the owner.
- Red appears only in danger states.
- Cyrillic renders in Montserrat on both platforms.
- All existing tests pass; type checks and web build are clean.
- Strings "GBR Records" and "World Book of Records" no longer appear in the repo.

## 8. Left to the builder

Exact tints for Mantine's 10-shade `navy` scale; how to map `shared/brand.ts` into Mantine and React Native; icon and splash export sizes; hover and pressed states; fine spacing; which of the ~35 literal colours map to which token.

## 9. Open items for the owner

1. Check the palette values in section 4 on the first screens; they are derived, not provided.
2. Certificate PDF and e-mails: separate follow-up (decided: later).
3. The expired domain `globalbestrecords.com`: renew it, and send screenshots or a brand book if the site's style should be matched later.
