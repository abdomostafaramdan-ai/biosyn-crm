-- صفحة السوشيال ميديا: بوستات / ستوري / ريلز تُنشر أو تُجدول على فيسبوك وإنستجرام وتيك توك وX وسناب شات (عبر Zernio)
-- + جروبات واتساب (مشاركة بنقرة لكل جروب لأن واتساب لا يسمح بالنشر الآلي على الجروبات).
alter table public.channel_secrets add column if not exists zernio_key text;

create table if not exists public.social_posts (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'post' check (kind in ('post', 'story', 'reel')),
  caption text not null default '',
  media jsonb not null default '[]',          -- [{url, path, type: image|video, name}]
  nets text[] not null default '{}',          -- facebook, instagram, tiktok, twitter, snapchat, whatsapp
  wa_groups uuid[] not null default '{}',
  when_at timestamptz,                        -- null = نشر فوري
  status text not null default 'draft' check (status in ('draft', 'scheduled', 'publishing', 'published', 'partial', 'failed', 'cancelled')),
  zid text,                                   -- رقم البوست في Zernio
  results jsonb not null default '{}',        -- {platform: {status, url, error}}
  manual jsonb not null default '{}',         -- {"wa:<group id>": "2026-11-27T..", "snapchat": ".."}
  task_done boolean not null default false,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists social_posts_when on public.social_posts (status, when_at);

create table if not exists public.wa_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 80),
  link text not null default '' check (link = '' or link ~ '^https://chat\.whatsapp\.com/[A-Za-z0-9]+$'),
  members int,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.social_posts enable row level security;
alter table public.wa_groups enable row level security;
create policy social_posts_camp on public.social_posts for all to authenticated using (public.has_perm('camp')) with check (public.has_perm('camp'));
create policy wa_groups_camp on public.wa_groups for all to authenticated using (public.has_perm('camp')) with check (public.has_perm('camp'));

-- الوسائط لازم تكون روابط عامة HTTPS عشان المنصات تسحبها
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('social', 'social', true, 52428800, array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
create policy social_upload on storage.objects for insert to authenticated with check (bucket_id = 'social' and public.has_perm('camp'));
create policy social_remove on storage.objects for delete to authenticated using (bucket_id = 'social' and public.has_perm('camp'));

-- متابعة حالة النشر كل 5 دقائق + تذكير بمهام الواتساب/السناب اليدوية في موعدها
select cron.schedule('biosyn-social-sync', '*/5 * * * *', $$
  select net.http_post(
    url := 'https://vscfjvpccgkgojuktvjn.supabase.co/functions/v1/social',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', (select cron_key from public.channel_secrets where id = 1)),
    body := '{"op":"sync"}'::jsonb
  )
$$);
