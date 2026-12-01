-- platform_metrics row 2 = finance snapshot from the platform (same data as the admin «الحسابات» page)
alter table public.platform_metrics drop constraint if exists platform_metrics_id_check;
alter table public.platform_metrics add constraint platform_metrics_id_check check (id in (1, 2));
