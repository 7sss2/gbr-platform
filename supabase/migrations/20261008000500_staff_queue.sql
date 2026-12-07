-- Sub-project 2a: server-side staff queue for the web Expert Portal.
-- staff_bucket is the SQL twin of mobile bucketOf (mobile/src/lib/staff/queue.ts) plus committee buckets.
-- A user with several roles gets the first match in the order expert -> admin -> committee.
create or replace function public.staff_bucket(
  p_status public.application_status, p_assigned uuid, p_uid uuid, p_latest public.review_recommendation,
  p_voted boolean, p_is_admin boolean, p_is_expert boolean, p_is_committee boolean
) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_status in ('draft', 'submitted', 'pre_check') then null
    when p_is_expert and p_assigned = p_uid and p_status = 'under_review' then 'todo'
    when p_status in ('approved', 'rejected', 'certified') then 'finished'
    when p_is_admin then case
      when p_status in ('under_review', 'additional_evidence') and p_assigned is null then 'unassigned'
      when p_status = 'committee_review' then 'decision'
      when p_status = 'under_review' and p_latest in ('approve', 'reject') then 'decision'
      when p_status = 'additional_evidence' then 'waiting'
      else 'review' end
    when p_is_expert and p_assigned = p_uid then
      case when p_status = 'additional_evidence' then 'waiting' else 'finished' end
    when p_is_committee and p_status = 'committee_review' then
      case when p_voted then 'voted' else 'vote' end
    else null end;
$$;

-- Tabs in display order. Committee buckets are not offered to super admins (their committee cases are in "decision").
create or replace function public.staff_buckets_for(p_admin boolean, p_expert boolean, p_committee boolean)
returns text[]
language sql immutable set search_path = '' as $$
  select case
      when p_admin then (case when p_expert then array['todo'] else array[]::text[] end)
                        || array['unassigned', 'decision', 'review', 'waiting', 'finished']
      when p_expert then array['todo', 'waiting', 'finished']
      else array[]::text[] end
    || case when p_committee and not p_admin then array['vote', 'voted'] else array[]::text[] end;
$$;

create or replace function public.staff_queue(
  p_bucket text, p_filters jsonb default '{}'::jsonb, p_limit int default 50, p_offset int default 0
) returns table (
  id uuid, application_number text, status public.application_status, title text, holder_name text,
  country_code char(2), category_name jsonb, assigned_expert_id uuid, expert_name text,
  submitted_at timestamptz, updated_at timestamptz, latest_recommendation public.review_recommendation,
  evidence_total int, evidence_assessed int, next_due_at timestamptz, days_in_review int, total_count bigint
)
language plpgsql stable security invoker set search_path = '' as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_admin boolean := public.has_role('super_admin');
  v_expert boolean := public.has_role('expert');
  v_committee boolean := public.has_role('committee');
  v_q text := nullif(btrim(coalesce(p_filters ->> 'q', '')), '');
  v_like text;
begin
  if not (v_admin or v_expert or v_committee) then
    raise exception 'FORBIDDEN' using errcode = 'P0001';
  end if;
  if v_q is not null then
    v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  return query
  with base as (
    select a.*, lr.recommendation as latest_rec,
           exists (select 1 from public.committee_reviews c
                   where c.application_id = a.id and c.member_id = v_uid) as voted
    from public.applications a
    left join lateral (
      select r.recommendation from public.expert_reviews r
      where r.application_id = a.id order by r.created_at desc limit 1
    ) lr on true
    where a.status not in ('draft', 'submitted', 'pre_check')
      and (v_like is null or a.application_number ilike v_like or a.title ilike v_like)
      and (p_filters ->> 'category_id' is null or a.category_id = (p_filters ->> 'category_id')::uuid)
      and (p_filters ->> 'country_code' is null or a.country_code = upper(p_filters ->> 'country_code'))
      and (p_filters ->> 'expert_id' is null or a.assigned_expert_id = (p_filters ->> 'expert_id')::uuid)
      and (p_filters ->> 'submitted_from' is null or a.submitted_at >= (p_filters ->> 'submitted_from')::date)
      and (p_filters ->> 'submitted_to' is null or a.submitted_at < (p_filters ->> 'submitted_to')::date + 1)
  ), picked as (
    select b.* from base b
    where public.staff_bucket(b.status, b.assigned_expert_id, v_uid, b.latest_rec, b.voted,
                              v_admin, v_expert, v_committee) = p_bucket
  )
  select p.id, p.application_number, p.status, p.title, p.holder_name, p.country_code,
         rc.name, p.assigned_expert_id, pr.full_name, p.submitted_at, p.updated_at, p.latest_rec,
         (select count(*)::int from public.evidence_files f
          where f.application_id = p.id and f.status <> 'superseded'),
         (select count(*)::int from public.evidence_files f
          where f.application_id = p.id and f.status in ('accepted', 'rejected')),
         (select min(er.due_at) from public.evidence_requests er
          where er.application_id = p.id and er.resolved_at is null),
         case when p.submitted_at is null then 0
              else greatest(0, floor(extract(epoch from now() - p.submitted_at) / 86400))::int end,
         count(*) over ()
  from picked p
  left join public.record_categories rc on rc.id = p.category_id
  left join public.profiles pr on pr.id = p.assigned_expert_id
  order by p.submitted_at asc nulls last, p.id
  limit greatest(1, least(coalesce(p_limit, 50), 100)) offset greatest(coalesce(p_offset, 0), 0);
end $$;

create or replace function public.staff_queue_counts()
returns table (bucket text, count bigint)
language plpgsql stable security invoker set search_path = '' as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_admin boolean := public.has_role('super_admin');
  v_expert boolean := public.has_role('expert');
  v_committee boolean := public.has_role('committee');
begin
  if not (v_admin or v_expert or v_committee) then
    raise exception 'FORBIDDEN' using errcode = 'P0001';
  end if;
  return query
  with tabs as (
    select t.bucket, t.ord
    from unnest(public.staff_buckets_for(v_admin, v_expert, v_committee)) with ordinality as t(bucket, ord)
  ), counted as (
    select public.staff_bucket(a.status, a.assigned_expert_id, v_uid, lr.recommendation,
             exists (select 1 from public.committee_reviews c where c.application_id = a.id and c.member_id = v_uid),
             v_admin, v_expert, v_committee) as bucket,
           count(*) as n
    from public.applications a
    left join lateral (
      select r.recommendation from public.expert_reviews r
      where r.application_id = a.id order by r.created_at desc limit 1
    ) lr on true
    where a.status not in ('draft', 'submitted', 'pre_check')
    group by 1
  )
  select t.bucket, coalesce(c.n, 0)::bigint
  from tabs t left join counted c on c.bucket = t.bucket
  order by t.ord;
end $$;

create index if not exists applications_status_submitted_idx on public.applications (status, submitted_at);

revoke execute on function
  public.staff_bucket(public.application_status, uuid, uuid, public.review_recommendation, boolean, boolean, boolean, boolean),
  public.staff_buckets_for(boolean, boolean, boolean),
  public.staff_queue(text, jsonb, int, int),
  public.staff_queue_counts()
from public, anon;
grant execute on function
  public.staff_bucket(public.application_status, uuid, uuid, public.review_recommendation, boolean, boolean, boolean, boolean),
  public.staff_buckets_for(boolean, boolean, boolean),
  public.staff_queue(text, jsonb, int, int),
  public.staff_queue_counts()
to authenticated, service_role;
