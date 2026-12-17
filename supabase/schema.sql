-- 분당 버스 알리미 v4.9 Beta. Run as project owner in the Supabase SQL Editor.
begin;
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null unique check (nickname ~ '^[가-힣a-zA-Z0-9_-]{2,20}$' and nickname <> '관리자'),
  bio text not null default '' check (char_length(bio) <= 200),
  role text not null default 'user' check (role in ('user','admin')),
  is_banned boolean not null default false, banned_reason text, banned_at timestamptz,
  public_key text, encrypted_key_backup text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index if not exists profiles_nickname_lower on public.profiles(lower(nickname));

-- The shared HMAC administrator has no auth.users row. Only service_role can create such posts.
create table if not exists public.community_posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid references public.profiles(id) on delete cascade,
  category text not null default 'free' check (category in ('free','route_tip','notice_admin')),
  title text not null check (char_length(btrim(title)) between 1 and 100),
  content text not null check (char_length(btrim(content)) between 1 and 5000),
  is_admin_post boolean not null default false, is_edited boolean not null default false,
  edited_at timestamptz, is_deleted_by_admin boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check (is_admin_post = (author_id is null) and (is_admin_post or category <> 'notice_admin'))
);
create table if not exists public.community_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.community_posts(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  content text not null check (char_length(btrim(content)) between 1 and 1000),
  is_edited boolean not null default false, edited_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.user_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  target_type text not null check (target_type in ('post','comment','user')),
  target_id uuid not null, target_user_id uuid not null references public.profiles(id) on delete cascade,
  reason text not null check (char_length(btrim(reason)) between 1 and 500),
  status text not null default 'open' check (status in ('open','resolved','dismissed')),
  admin_note text, created_at timestamptz not null default now(),
  check (reporter_id <> target_user_id)
);
create table if not exists public.user_blocks (
  id uuid primary key default gen_random_uuid(),
  blocker_id uuid not null references public.profiles(id) on delete cascade,
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(), unique(blocker_id, blocked_id), check (blocker_id <> blocked_id)
);
create index if not exists community_posts_created on public.community_posts(created_at desc);
create index if not exists community_comments_post on public.community_comments(post_id,created_at);
create index if not exists user_reports_queue on public.user_reports(status,created_at desc);

-- Create the profile atomically, including when email confirmation is enabled.
create or replace function public.bundang_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles(id,nickname) values(new.id, new.raw_user_meta_data->>'nickname');
  return new;
end $$;
revoke all on function public.bundang_signup() from public, anon, authenticated;
drop trigger if exists bundang_signup on auth.users;
create trigger bundang_signup after insert on auth.users for each row execute function public.bundang_signup();

create or replace function public.bundang_stamp_edit() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if tg_table_name <> 'profiles' then
    new.is_edited := true;
    new.edited_at := new.updated_at;
  end if;
  return new;
end $$;
revoke all on function public.bundang_stamp_edit() from public, anon, authenticated;
drop trigger if exists stamp_edit on public.profiles;
create trigger stamp_edit before update on public.profiles for each row execute function public.bundang_stamp_edit();
drop trigger if exists stamp_edit on public.community_posts;
create trigger stamp_edit before update on public.community_posts for each row execute function public.bundang_stamp_edit();
drop trigger if exists stamp_edit on public.community_comments;
create trigger stamp_edit before update on public.community_comments for each row execute function public.bundang_stamp_edit();

alter table public.profiles enable row level security;
alter table public.community_posts enable row level security;
alter table public.community_comments enable row level security;
alter table public.user_reports enable row level security;
alter table public.user_blocks enable row level security;

grant usage on schema public to anon, authenticated, service_role;
revoke all on public.profiles, public.community_posts, public.community_comments, public.user_reports, public.user_blocks from public, anon, authenticated;
grant select, insert, update, delete on public.profiles, public.community_posts, public.community_comments, public.user_reports, public.user_blocks to service_role;
grant select(id,nickname,bio) on public.profiles to anon, authenticated;
grant update(nickname,bio) on public.profiles to authenticated;
grant select on public.community_posts, public.community_comments to anon, authenticated;
grant insert(author_id,category,title,content), update(category,title,content) on public.community_posts to authenticated;
grant insert(author_id,post_id,content), update(content) on public.community_comments to authenticated;
grant insert(reporter_id,target_type,target_id,target_user_id,reason) on public.user_reports to authenticated;
grant select, insert(blocker_id,blocked_id), delete on public.user_blocks to authenticated;

create or replace function public.bundang_active() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.profiles where id = auth.uid() and not is_banned)
$$;
revoke all on function public.bundang_active() from public, anon;
grant execute on function public.bundang_active() to authenticated;

drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to anon, authenticated using (true);
drop policy if exists profiles_edit on public.profiles;
create policy profiles_edit on public.profiles for update to authenticated
  using (id = auth.uid() and public.bundang_active()) with check (id = auth.uid());

drop policy if exists posts_read on public.community_posts;
create policy posts_read on public.community_posts for select to anon, authenticated using (not is_deleted_by_admin);
drop policy if exists posts_add on public.community_posts;
create policy posts_add on public.community_posts for insert to authenticated
  with check (author_id = auth.uid() and not is_admin_post and public.bundang_active());
drop policy if exists posts_edit on public.community_posts;
create policy posts_edit on public.community_posts for update to authenticated
  using (author_id = auth.uid() and not is_admin_post and public.bundang_active())
  with check (author_id = auth.uid() and not is_admin_post);

drop policy if exists comments_read on public.community_comments;
create policy comments_read on public.community_comments for select to anon, authenticated using (true);
drop policy if exists comments_add on public.community_comments;
create policy comments_add on public.community_comments for insert to authenticated
  with check (author_id = auth.uid() and public.bundang_active());
drop policy if exists comments_edit on public.community_comments;
create policy comments_edit on public.community_comments for update to authenticated
  using (author_id = auth.uid() and public.bundang_active()) with check (author_id = auth.uid());

drop policy if exists reports_add on public.user_reports;
create policy reports_add on public.user_reports for insert to authenticated
  with check (reporter_id = auth.uid() and public.bundang_active() and (
    (target_type = 'user' and target_id = target_user_id) or
    (target_type = 'post' and exists(select 1 from public.community_posts p where p.id = target_id and p.author_id = target_user_id)) or
    (target_type = 'comment' and exists(select 1 from public.community_comments c where c.id = target_id and c.author_id = target_user_id))
  ));
drop policy if exists blocks_read on public.user_blocks;
create policy blocks_read on public.user_blocks for select to authenticated using (blocker_id = auth.uid());
drop policy if exists blocks_add on public.user_blocks;
create policy blocks_add on public.user_blocks for insert to authenticated
  with check (blocker_id = auth.uid() and public.bundang_active());
drop policy if exists blocks_remove on public.user_blocks;
create policy blocks_remove on public.user_blocks for delete to authenticated using (blocker_id = auth.uid());

-- API persistence for feedback chat, the public notice board and GBIS route geometry.
create table if not exists public.feedback_rooms (
  client_id text primary key check (client_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
  room jsonb not null check (jsonb_typeof(room) = 'object'),
  revision uuid not null default gen_random_uuid()
);
create table if not exists public.notice_boards (
  id text primary key check (id = 'main'),
  notices jsonb not null check (jsonb_typeof(notices) = 'array'),
  revision uuid not null default gen_random_uuid()
);
create table if not exists public.gbis_route_shapes (
  route_id text primary key check (route_id ~ '^[0-9]{1,20}$'),
  coordinates jsonb not null check (jsonb_typeof(coordinates) = 'array' and jsonb_array_length(coordinates) >= 2),
  expires_at timestamptz not null
);

alter table public.feedback_rooms enable row level security;
alter table public.notice_boards enable row level security;
alter table public.gbis_route_shapes enable row level security;
revoke all on public.feedback_rooms, public.notice_boards, public.gbis_route_shapes from public, anon, authenticated;
grant select, insert, update, delete on public.feedback_rooms, public.notice_boards, public.gbis_route_shapes to service_role;
grant select(id, notices) on public.notice_boards to anon, authenticated;
grant select on public.gbis_route_shapes to anon, authenticated;

drop policy if exists notice_board_read on public.notice_boards;
create policy notice_board_read on public.notice_boards for select to anon, authenticated using (id = 'main');
drop policy if exists route_shapes_read on public.gbis_route_shapes;
create policy route_shapes_read on public.gbis_route_shapes for select to anon, authenticated using (expires_at > now());

commit;
