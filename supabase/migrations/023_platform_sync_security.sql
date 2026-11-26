-- 023: security hardening + platform (biosyneg.com) alignment
-- Security
--   * trigger functions and table-check helpers can't be called through the API by anyone
--   * the anonymous role keeps no grant on any table (RLS already denied it; this removes the grant itself)
--   * every security-definer RPC the app uses refuses callers whose team account is inactive
-- Platform alignment
--   * plan names in old transactions and contacts follow the platform's names
--   * contacts that came from the platform can receive email unless they unsubscribed
--   * instructor applications are typed as instructors, not students
--   * the stage rule (member -> renewing soon -> stopped) is turned on; it sends nothing
--   * brand text in message templates and invoice settings: Biosyn Eg / biosyneg.com

-- ---------- security ----------
revoke execute on function public.auto_assign_conversation() from public, anon, authenticated;
revoke execute on function public.guard_self_change() from public, anon, authenticated;
revoke execute on function public.touch_updated_at() from public, anon, authenticated;
revoke execute on function public.audit_row() from public, anon, authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.valid_campaign(jsonb) from public, anon;
revoke execute on function public.valid_contact(jsonb) from public, anon;
revoke execute on function public.valid_perms(jsonb) from public, anon;
revoke execute on function public.valid_txn(jsonb) from public, anon;
-- table checks call these as the writing user, so signed-in team members and the server keep them
grant execute on function public.valid_campaign(jsonb), public.valid_contact(jsonb), public.valid_perms(jsonb), public.valid_txn(jsonb)
  to authenticated, service_role;
revoke all on all tables in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke execute on functions from anon, public;

create or replace function public.restore_deleted(log_id bigint)
returns text
language plpgsql security definer set search_path to 'public'
as $function$
declare r public.audit_log;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and active) then raise exception 'مش عندك صلاحية'; end if;
  select * into r from public.audit_log where id = log_id and action = 'delete';
  if not found then raise exception 'العنصر مش موجود في المحذوفات'; end if;
  if r.restored_at is not null then raise exception 'العنصر ده اترجع قبل كده'; end if;
  if r.tbl = 'contacts' and not public.has_perm('cdel') then raise exception 'مش عندك صلاحية'; end if;
  if r.tbl = 'txns' and not public.has_perm('fin') then raise exception 'مش عندك صلاحية'; end if;
  if r.tbl = 'campaigns' and not public.has_perm('camp') then raise exception 'مش عندك صلاحية'; end if;
  if r.tbl not in ('contacts','txns','campaigns') then raise exception 'النوع ده مش بيترجع'; end if;
  execute format('insert into public.%I (id, data, updated_by) values ($1, $2, $3) on conflict (id) do nothing', r.tbl)
    using r.row_id, r.old->'data', auth.uid();
  update public.audit_log set restored_at = now() where id = log_id;
  return r.row_id;
end $function$;

-- ---------- platform alignment (data) ----------
update public.txns set data = jsonb_set(data, '{item}', to_jsonb(case
    when data->>'item' in ('اشتراك شهري') then 'الباقة الشهرية'
    when data->>'item' in ('اشتراك نصف سنوي') then 'الباقة نصف السنوية'
    when data->>'item' in ('اشتراك سنوي') then 'الباقة السنوية'
    when data->>'item' in ('اشتراك ربع سنوي') then 'الباقة ربع السنوية' end))
 where data->>'item' in ('اشتراك شهري', 'اشتراك نصف سنوي', 'اشتراك سنوي', 'اشتراك ربع سنوي');

update public.contacts set data = jsonb_set(data, '{course}', to_jsonb(case
    when data->>'course' = 'اشتراك شهري' then 'الباقة الشهرية'
    when data->>'course' = 'اشتراك نصف سنوي' then 'الباقة نصف السنوية'
    when data->>'course' = 'اشتراك سنوي' then 'الباقة السنوية'
    when data->>'course' = 'اشتراك ربع سنوي' then 'الباقة ربع السنوية' end))
 where data->>'course' in ('اشتراك شهري', 'اشتراك نصف سنوي', 'اشتراك سنوي', 'اشتراك ربع سنوي');

-- platform customers: they hold an account on biosyneg.com and already receive its emails
update public.contacts set data = data || '{"okM": true}'
 where coalesce((data->>'okM')::boolean, false) = false
   and coalesce((data->>'unsub')::boolean, false) = false
   and coalesce(data->>'email', '') <> ''
   and exists (select 1 from public.txns t where t.data->>'con' = contacts.id and coalesce(t.data->>'note', '') like 'منصة Biosyn%');

update public.contacts set data = data || '{"type": "instructor"}'
 where coalesce(data->>'type', 'student') = 'student'
   and (data->>'course' like 'تقديم محاضر%' or data->>'course' like 'محاضر يحتاج%');

update public.automations set enabled = true, days = 7 where kind = 'stage';
update public.automations set
  subject = replace(replace(subject, 'Biosyn Egypt', 'Biosyn Eg'), 'biosynegypt.com', 'biosyneg.com'),
  msg = replace(replace(replace(msg, 'www.biosynegypt.com', 'biosyneg.com'), 'biosynegypt.com', 'biosyneg.com'), 'Biosyn Egypt', 'Biosyn Eg')
 where coalesce(subject, '') || coalesce(msg, '') ~ 'Biosyn Egypt|biosynegypt';
update public.app_settings set value = jsonb_set(value, '{email}', '"contact@biosyneg.com"') where key = 'invoice' and value->>'email' = 'contact@biosynegypt.com';
