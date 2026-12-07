-- New policy version for the consent text of 20261022000100 (Law 94-V art. 8 p. 4: operator and IIN, data list,
-- publication in the registry, transfer abroad, term, withdrawal) and the guardian of applicants under 18.
-- Everyone who accepted 2026-10-17-draft sees the consent screen again and accepts this version.
-- Published here rather than through policy_version_publish: that needs a super admin JWT, and the super admin's
-- own has_role needs a current consent. The policy page itself is still the lawyer's placeholder, hence sha256 'draft'.
insert into public.policy_versions (version, published_at, url, sha256)
values ('2026-10-25-consent-v2', '2026-10-25T00:00:00Z', '<PORTAL>/privacy', 'draft')
on conflict (version) do nothing;
