-- profiles.locale references languages: without this row a French choice cannot be saved on the profile.
insert into public.languages (code, name) values ('fr', 'Français')
on conflict (code) do nothing;
