-- The owner approved the privacy policy text on 2026-11-08: the page drops the "draft, not reviewed by a lawyer"
-- banner and the current version gets a real fingerprint instead of 'draft'. The text is unchanged, so the version
-- stays the same and nobody is asked to consent again.
-- sha256 = SHA-256 of the "privacy" block of web/src/locales/ru.json serialised as compact JSON with sorted keys
-- (Python: json.dumps(block, ensure_ascii=False, sort_keys=True, separators=(',', ':'))).
update public.policy_versions
set sha256 = 'ba4ce71ebba963f4cf71c579d57a9cc02b51c8f7088490d8ce4d770604af5e65'
where version = '2026-10-25-consent-v2' and sha256 = 'draft';
