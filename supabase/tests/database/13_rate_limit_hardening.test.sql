begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

select set_config('request.jwt.claims', '{"role":"service_role"}', true);
set local role service_role;
select throws_ok($$select public.hit_rate_limit('h:k', 1, 0)$$, 'P0001', 'INVALID_WINDOW', 'zero window rejected');
select throws_ok($$select public.hit_rate_limit('h:k', 1, -5)$$, 'P0001', 'INVALID_WINDOW', 'negative window rejected');
select throws_ok($$select public.hit_rate_limit('h:k', -1, 60)$$, 'P0001', 'INVALID_WINDOW', 'negative limit rejected');
select is(public.hit_rate_limit('h:count', 2, 3600), true, 'first hit allowed');
select is(public.hit_rate_limit('h:count', 2, 3600), true, 'second hit allowed');
select is(public.hit_rate_limit('h:count', 2, 3600), false, 'third hit blocked');

select * from finish();
rollback;
