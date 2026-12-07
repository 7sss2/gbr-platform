-- DEMO ONLY (not a migration). Idempotent: safe to run repeatedly.
-- Creates demo applicant users, approved applications, then registers records and certificates
-- through the real create_record / issue_certificate functions.
-- Demo applicants cannot sign in (no password); they only own the demo records.

insert into public.countries (code, name) values
  ('KE', '{"en":"Kenya","ru":"Кения"}')
on conflict (code) do nothing;

do $$
declare
  d record;
  v_app uuid;
  v_rec public.records;
  v_status public.application_status;
begin
  for d in
    select * from (values
      -- idx, user id, name, app id, category slug, cc, title, value, unit, result text, date, city, venue, registered offset (minutes ago)
      (1, '10000000-0000-4000-8000-000000000001'::uuid, 'Айгерим Нурланова',
          '30000000-0000-4000-8000-000000000001'::uuid, 'sport', 'KZ',
          'Больше всего отжиманий за один час', 2806::numeric, 'раз', '2 806 раз',
          date '2026-08-14', 'Алматы', 'Центральный стадион', 5),
      (2, '10000000-0000-4000-8000-000000000002'::uuid, 'Chinedu Okafor',
          '30000000-0000-4000-8000-000000000002'::uuid, 'culture-arts', 'NG',
          'Самый длинный непрерывный барабанный марафон', 122.67::numeric, 'ч', '122 ч 40 мин',
          date '2026-07-30', 'Лагос', 'Культурный центр', 60),
      (3, '10000000-0000-4000-8000-000000000003'::uuid, 'Ташкентский центр плова',
          '30000000-0000-4000-8000-000000000003'::uuid, 'mass-participation', 'UZ',
          'Самый большой казан плова', 7360::numeric, 'кг', '7 360 кг',
          date '2026-06-21', 'Ташкент', 'Площадь Независимости', 180),
      (4, '10000000-0000-4000-8000-000000000004'::uuid, 'Wanjiru Kamau',
          '30000000-0000-4000-8000-000000000004'::uuid, 'mass-participation', 'KE',
          'Больше всего деревьев, посаженных за один день', 41200::numeric, 'деревьев', '41 200 деревьев',
          date '2026-05-18', 'Найроби', 'Лес Нгонг', 600),
      (5, '10000000-0000-4000-8000-000000000005'::uuid, 'Mehmet Yıldız',
          '30000000-0000-4000-8000-000000000005'::uuid, 'sport', 'TR',
          'Самая долгая стойка в планке на одной руке', 38.4::numeric, 'мин', '38 мин 24 с',
          date '2026-04-09', 'Стамбул', 'Спорткомплекс Ататюрк', 1200),
      (6, '10000000-0000-4000-8000-000000000006'::uuid, 'Данияр Сатыбалды',
          '30000000-0000-4000-8000-000000000006'::uuid, 'sport', 'KZ',
          'Больше всего прыжков через скакалку за одну минуту', 412::numeric, 'раз', '412 раз',
          date '2026-03-02', 'Астана', 'Дворец спорта', 2400)
    ) as t(idx, uid, full_name, app_id, cat_slug, cc, title, val, unit, result_txt, rdate, city, venue, mins_ago)
  loop
    insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data,
                            created_at, updated_at, is_anonymous, confirmation_token, recovery_token,
                            email_change_token_new, email_change, email_change_token_current, phone_change,
                            phone_change_token, reauthentication_token)
    values ('00000000-0000-0000-0000-000000000000', d.uid, 'authenticated', 'authenticated',
            format('demo-applicant-%s@demo.gbr.invalid', d.idx),
            '{"provider":"email","providers":["email"]}'::jsonb,
            jsonb_build_object('full_name', d.full_name, 'locale', 'ru'),
            now(), now(), false, '', '', '', '', '', '', '', '')
    on conflict (id) do nothing;

    select status into v_status from public.applications where id = d.app_id;
    if not found then
      insert into public.applications (id, applicant_id, category_id, status, title, description,
                                       measurement_value, measurement_unit, record_date, city,
                                       country_code, venue, current_step, holder_name, submitted_at)
      values (d.app_id, d.uid,
              (select id from public.record_categories where slug = d.cat_slug),
              'approved', d.title, 'Демонстрационная заявка.', d.val, d.unit, d.rdate, d.city,
              d.cc, d.venue, 13, d.full_name, now());
    end if;

    v_rec := public.create_record(d.app_id);
    perform public.issue_certificate(v_rec.id);

    update public.records
       set result = d.result_txt,
           registered_at = now() - make_interval(mins => d.mins_ago)
     where id = v_rec.id
       and (result is distinct from d.result_txt
            or registered_at is distinct from now() - make_interval(mins => d.mins_ago)) 
       and not exists (select 1 from public.record_history h where h.record_pk = v_rec.id);

    update public.applications set status = 'certified'
     where id = d.app_id and status = 'approved';
  end loop;
end $$;
