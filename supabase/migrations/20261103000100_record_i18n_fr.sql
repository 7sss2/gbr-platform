-- Record titles and summaries can be stored in French too.
create or replace function public.record_i18n(p jsonb, p_max int) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v jsonb := '{}'::jsonb;
  k text;
  s text;
begin
  if jsonb_typeof(p) is distinct from 'object' then
    raise exception 'BAD_REQUEST' using errcode = 'P0001';
  end if;
  for k in select jsonb_object_keys(p) loop
    if k not in ('en', 'ru', 'fr') or jsonb_typeof(p -> k) <> 'string' then
      raise exception 'BAD_REQUEST' using errcode = 'P0001';
    end if;
    s := btrim(p ->> k);
    if char_length(s) > p_max then
      raise exception 'BAD_REQUEST' using errcode = 'P0001';
    end if;
    if s <> '' then
      v := v || jsonb_build_object(k, s);
    end if;
  end loop;
  return v;
end $$;
