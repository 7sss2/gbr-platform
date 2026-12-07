# GBR mobile app

Requirements: OrbStack or Docker (for Supabase), Supabase CLI, Expo Go on the phone, phone and Mac on the same Wi-Fi.

## Run locally on a phone (Expo Go)

1. `supabase start` and `npm run demo:setup` (demo records; re-run after `npm run db:reset`).
2. Functions: `cp supabase/functions/.env.example supabase/functions/.env`, set
   - `APP_LINK_BASE=exp://<your Mac's LAN IP>:8081/--` (witness e-mail links then open Expo Go),
   - `CERT_SIGNING_KEY` / `CERT_PUBLIC_KEY` from `npm run cert:keys`,
   - optional Stripe test keys (see "Payments").
   Then `npm run fn:serve` in a separate terminal. E-mails are printed in that terminal while `RESEND_API_KEY` is empty.
3. `npm run demo:start` and scan the QR code with Expo Go (same Wi-Fi as the Mac).

`mobile/scripts/write-env.sh` writes `mobile/.env`: Supabase URL with the LAN IP, anon key and `EXPO_PUBLIC_LINK_BASE` (Expo Go URL).

## Payments (Stripe test mode)

Put `STRIPE_SECRET_KEY=sk_test_…`, `CHECKOUT_SUCCESS_URL` and `CHECKOUT_CANCEL_URL` (any https page) into `supabase/functions/.env`; run `stripe listen --forward-to http://127.0.0.1:54321/functions/v1/stripe-webhook` and copy the printed `whsec_…` into `STRIPE_WEBHOOK_SECRET`; restart `npm run fn:serve`. Test card: 4242 4242 4242 4242, any future date, any CVC.
Without Stripe, mark a draft as paid for testing in Studio's SQL editor: `insert into public.payments (application_id, amount, currency, status, stripe_session_id) select id, 15000, 'USD', 'paid', 'cs_test_manual_' || id from public.applications where id = '<draft id>';` (amount and currency must equal the category fee).

## Staff mode

Experts and super admins get a fifth tab, **Work**, behind TOTP MFA.

1. The staff member signs up in the app as usual.
2. Grant the role in Studio's SQL editor (as postgres):
   `insert into public.staff_roles (user_id, role) select id, 'expert' from auth.users where email = '<email>';` (`'super_admin'` for a super admin; a user may have both).
3. In the app, Work → "Set up the authenticator" → scan the QR code with an authenticator app → enter the code. Verifying a factor signs the user out of their other sessions. Later sign-ins ask for a code when Work is opened.

Lost authenticator: delete the user's factor in Studio (Authentication → Users → the user → MFA factors); the next visit to Work enrols a new one.

What each role sees: an expert sees only cases assigned to them (To do / Waiting for applicant / Finished), assesses and comments evidence, requests evidence and submits a review. A super admin sees every submitted case (Unassigned / Awaiting decision / In review / Waiting for applicant / Finished), assigns experts and approves or rejects through the `decide` function (needs `npm run fn:serve` with `CERT_SIGNING_KEY`).

Committee members (`committee` role) work in the web Expert Portal (`web/README.md`), not in the app. Experts get an in-app and e-mail notification when a case is assigned to them; tapping it opens the staff case.

Testing without a phone authenticator — print the current code for a key shown in the app:

```bash
python3 -c "import base64,hmac,struct,sys,time;s=sys.argv[1].replace(' ','').upper();k=base64.b32decode(s+'='*(-len(s)%8));h=hmac.new(k,struct.pack('>Q',int(time.time())//30),'sha1').digest();o=h[-1]&15;print('%06d'%((struct.unpack('>I',h[o:o+4])[0]&0x7fffffff)%1000000))" "<KEY>"
```

## Tests

`cd mobile && npm test` (Jest), `npx tsc --noEmit`, `npx expo export --platform web`.

Jest compiles with React Compiler, like Metro does, so memoization bugs show up in tests. `tsc` checks routes against `.expo/types/router.d.ts`, which only `expo start` regenerates: after adding a screen, start the dev server once before `tsc`.

## Languages

English and Russian are complete; Kazakh and Turkish fall back to English. All strings live in `src/locales/{en,ru}.json`; a test fails on Russian text in code.

## Troubleshooting

- **The phone can't reach the app.** Check that the phone and the Mac are on the same Wi-Fi and that `mobile/.env` has the Mac's current LAN IP; re-create it with `mobile/scripts/write-env.sh`.
- **A firewall dialog appears on the Mac.** Allow `node` (the Expo dev server).
- **Sign-in or password reset in a desktop browser.** Use Expo web on port 8090 (`CI=1 npx expo start --web --port 8090` from `mobile/`): only `http://localhost:8090/**` is in the auth redirect allow-list.
