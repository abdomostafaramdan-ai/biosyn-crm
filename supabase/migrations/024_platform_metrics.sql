-- 024: subscription health from the platform (MRR, churn, renewal rate, LTV…), refreshed nightly by woo-webhook.
-- Only team members with the finance permission can read it; nobody writes it from the app.
create table if not exists public.platform_metrics (
  id int primary key default 1 check (id = 1),
  data jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
alter table public.platform_metrics enable row level security;
revoke all on public.platform_metrics from anon;
grant select on public.platform_metrics to authenticated;
create policy pm_sel on public.platform_metrics for select to authenticated using (public.has_perm('fin'));
