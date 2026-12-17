-- 분당 버스 알리미 v4.10 Beta. Run as project owner in the Supabase SQL Editor.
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

-- Seed existing nonempty boards once. Later administrator deletions must survive re-runs.
alter table public.notice_boards add column if not exists seeded_release text;
update public.notice_boards set
  notices = case when jsonb_array_length(notices) > 0 and not notices @> '[{"id":"release-v5.0"}]'::jsonb
    then jsonb_build_array(jsonb_build_object(
      'id', 'release-v5.0', 'tag', 'v5.0', 'pinned', true,
      'title', '🎉 분당 버스 알리미 v5.0 정식 출시 및 갤럭시 스토어·마이크로소프트 스토어 출시 준비 안내',
      'content', $notice$여러분과 함께한 시험 운영을 마치고 정식 버전을 출시합니다. 태블릿에서는 넓어진 지도 옆에서 도착 정보와 경로를 확인할 수 있습니다.
성남시 운수사와 성남시 인가 노선에 집중합니다. 다른 지역까지 이어지는 구간도 안내하며, 공항버스 안내는 종료합니다.
이동에 맞춰 안내 단계가 바뀌고, 직접 넘길 때도 현재 위치를 확인합니다. 중간에 안내를 끝내면 지금까지 탄 버스만 가계부에 저장할 수 있습니다.
저장한 등하교·출퇴근 경로에서 바로 안내를 시작하세요. 하차 1~2정거장 전 알림과 비밀 채팅의 암호화된 버스·정류장 카드 공유도 추가했습니다.
갤럭시 스토어와 마이크로소프트 스토어 출시를 준비하고 있습니다. 등록이 완료되면 설치 방법을 안내하겠습니다.$notice$
    )) || notices else notices end,
  seeded_release = '5.0', revision = gen_random_uuid()
where id = 'main' and (seeded_release is null or seeded_release in ('4.9','4.10'));
alter table public.notice_boards alter column seeded_release set default '5.0';

-- Encrypted user chat. The API performs mutations through one transaction per request.
create table if not exists public.chat_rooms (
  id uuid primary key default gen_random_uuid(),
  room_type text not null check (room_type in ('dm', 'group')),
  dm_pair_key text unique,
  title text check (title is null or char_length(btrim(title)) between 1 and 100),
  created_by uuid references public.profiles(id) on delete set null,
  current_key_version integer not null default 1 check (current_key_version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((room_type = 'group' and dm_pair_key is null and title is not null) or
    (room_type = 'dm' and title is null))
);
create table if not exists public.chat_room_members (
  room_id uuid not null references public.chat_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null check (role in ('owner', 'vice_owner', 'member')),
  joined_at timestamptz not null default now(),
  last_read_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
create table if not exists public.chat_room_keys (
  room_id uuid not null references public.chat_rooms(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  key_version integer not null check (key_version > 0),
  encrypted_room_key text not null check (char_length(encrypted_room_key) = 344),
  wrapped_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (room_id, user_id, key_version),
  foreign key (room_id, user_id) references public.chat_room_members(room_id, user_id) on delete cascade
);
create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.chat_rooms(id) on delete cascade,
  sender_id uuid references public.profiles(id) on delete set null,
  key_version integer not null check (key_version > 0),
  ciphertext text not null check (char_length(ciphertext) between 24 and 16000),
  iv text not null check (char_length(iv) = 16),
  message_type text not null default 'text' check (message_type in ('text', 'system')),
  created_at timestamptz not null default now()
);
create index if not exists chat_messages_room_created on public.chat_messages(room_id, created_at desc, id desc);
create index if not exists chat_members_user_rooms on public.chat_room_members(user_id, room_id);
create unique index if not exists chat_room_single_owner on public.chat_room_members(room_id) where role = 'owner';
-- Realtime cannot evaluate RLS on a deleted row. Log only an opaque random
-- identity for DELETE, retaining the composite primary keys for normal access.
alter table public.chat_room_members add column if not exists event_id uuid not null default gen_random_uuid();
alter table public.chat_room_keys add column if not exists event_id uuid not null default gen_random_uuid();
create unique index if not exists chat_member_event on public.chat_room_members(event_id);
create unique index if not exists chat_key_event on public.chat_room_keys(event_id);
alter table public.chat_room_members replica identity using index chat_member_event;
alter table public.chat_room_keys replica identity using index chat_key_event;
alter table public.user_reports add column if not exists chat_room_id uuid;

alter table public.chat_rooms enable row level security;
alter table public.chat_room_members enable row level security;
alter table public.chat_room_keys enable row level security;
alter table public.chat_messages enable row level security;
revoke all on public.chat_rooms, public.chat_room_members, public.chat_room_keys, public.chat_messages
  from public, anon, authenticated, service_role;
grant select on public.chat_rooms, public.chat_room_members, public.chat_room_keys, public.chat_messages
  to authenticated, service_role;

-- Avoid a recursive membership policy and bind checks to the request's authenticated user.
create or replace function public.bundang_chat_can_read(p_room uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.bundang_active() and exists (
    select 1 from public.chat_room_members m where m.room_id = p_room and m.user_id = auth.uid()
  )
$$;
revoke all on function public.bundang_chat_can_read(uuid) from public, anon, authenticated;
grant execute on function public.bundang_chat_can_read(uuid) to authenticated;

drop policy if exists chat_rooms_read on public.chat_rooms;
create policy chat_rooms_read on public.chat_rooms for select to authenticated
  using (public.bundang_chat_can_read(id));
drop policy if exists chat_members_read on public.chat_room_members;
create policy chat_members_read on public.chat_room_members for select to authenticated
  using (public.bundang_chat_can_read(room_id));
drop policy if exists chat_keys_read on public.chat_room_keys;
create policy chat_keys_read on public.chat_room_keys for select to authenticated
  using (user_id = auth.uid() and public.bundang_chat_can_read(room_id));
drop policy if exists chat_messages_read on public.chat_messages;
create policy chat_messages_read on public.chat_messages for select to authenticated
  using (public.bundang_chat_can_read(room_id));

create or replace function public.bundang_chat_check_recipients(p_existing uuid[], p_added uuid[]) returns void
language plpgsql set search_path = '' as $$
begin
  if exists (
    select 1 from unnest(p_added) as recipient(id) left join public.profiles p on p.id = recipient.id
    where p.id is null or p.is_banned or p.public_key is null
  ) then
    raise exception using errcode = 'PT409', message = '암호화 채팅에 참여할 수 없는 사용자가 있습니다.';
  end if;
  if exists (
    select 1 from public.user_blocks b
    where b.blocker_id = any(p_existing || p_added) and b.blocked_id = any(p_existing || p_added)
      and (b.blocker_id = any(p_added) or b.blocked_id = any(p_added))
  ) then
    raise exception using errcode = 'PT403', message = '채팅방에 대한 권한이 없습니다.';
  end if;
end $$;
revoke all on function public.bundang_chat_check_recipients(uuid[], uuid[]) from public, anon, authenticated;

create or replace function public.bundang_chat_rooms(p_actor uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'rooms', coalesce((
      select jsonb_agg(to_jsonb(r) || jsonb_build_object(
        'unread', (select count(*) from public.chat_messages msg where msg.room_id = r.id
          and msg.sender_id is distinct from p_actor and msg.created_at > membership.last_read_at),
        'members', (select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'role', m.role,
          'nickname', p.nickname, 'public_key', p.public_key) order by m.joined_at, m.user_id)
          from public.chat_room_members m join public.profiles p on p.id = m.user_id where m.room_id = r.id)
      ) order by r.updated_at desc, r.id desc)
      from public.chat_room_members membership join public.chat_rooms r on r.id = membership.room_id
      where membership.user_id = p_actor
    ), '[]'::jsonb),
    'blocked', coalesce((
      select jsonb_agg(b.blocked_id order by b.blocked_id) from public.user_blocks b where b.blocker_id = p_actor
    ), '[]'::jsonb)
  )
$$;
revoke all on function public.bundang_chat_rooms(uuid) from public, anon, authenticated;

create or replace function public.bundang_chat_messages(p_actor uuid, p_room uuid, p_before uuid) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_cursor timestamptz;
begin
  if p_before is not null then
    select msg.created_at into v_cursor from public.chat_messages msg where msg.id = p_before and msg.room_id = p_room;
    if not found then raise exception using errcode = 'PT404', message = '메시지를 찾을 수 없습니다.'; end if;
  end if;
  return (
    with page as (
      select msg.*, row_number() over (order by msg.created_at desc, msg.id desc) as position
      from public.chat_messages msg where msg.room_id = p_room
        and (v_cursor is null or (msg.created_at, msg.id) < (v_cursor, p_before))
      order by msg.created_at desc, msg.id desc limit 51
    )
    select jsonb_build_object(
      'messages', coalesce(jsonb_agg(to_jsonb(page) - 'position' order by position)
        filter (where position <= 50), '[]'::jsonb),
      'keys', coalesce((select jsonb_agg(to_jsonb(k) order by k.key_version)
        from public.chat_room_keys k where k.room_id = p_room and k.user_id = p_actor), '[]'::jsonb),
      'more', count(*) > 50
    ) from page
  );
end $$;
revoke all on function public.bundang_chat_messages(uuid, uuid, uuid) from public, anon, authenticated;

create or replace function public.bundang_chat_promote_successor(p_room uuid) returns void
language sql set search_path = '' as $$
  update public.chat_room_members set role = 'owner' where room_id = p_room and user_id = (
    select m.user_id from public.chat_room_members m where m.room_id = p_room
    order by (m.role = 'vice_owner') desc, m.joined_at, m.user_id limit 1
  )
$$;
revoke all on function public.bundang_chat_promote_successor(uuid) from public, anon, authenticated;

-- Account deletion cascades without a browser able to wrap a new key. Invalidate the old
-- send version and let a remaining member rekey before the room accepts any more messages.
create or replace function public.bundang_chat_account_deleted() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.profiles p where p.id = old.user_id) then return old; end if;
  perform 1 from public.chat_rooms r where r.id = old.room_id for update;
  if not found then return old; end if;
  if not exists (select 1 from public.chat_room_members m where m.room_id = old.room_id) then
    delete from public.chat_rooms where id = old.room_id;
    return old;
  end if;
  if old.role = 'owner' then perform public.bundang_chat_promote_successor(old.room_id); end if;
  update public.chat_rooms set current_key_version = current_key_version + 1, dm_pair_key = null,
    updated_at = clock_timestamp() where id = old.room_id;
  return old;
end $$;
revoke all on function public.bundang_chat_account_deleted() from public, anon, authenticated;
drop trigger if exists chat_account_deleted on public.chat_room_members;
create trigger chat_account_deleted after delete on public.chat_room_members
  for each row execute function public.bundang_chat_account_deleted();

create or replace function public.bundang_chat_action(p_actor uuid, p_action text, p_body jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_room public.chat_rooms%rowtype;
  v_message public.chat_messages%rowtype;
  v_profile public.profiles%rowtype;
  v_member_role text;
  v_target uuid;
  v_target_role text;
  v_ids uuid[];
  v_current uuid[];
  v_pair text;
  v_version integer;
  v_now timestamptz;
  v_conflict constant text := '채팅방 또는 암호화 키가 갱신되었습니다. 다시 시도하세요.';
  v_denied constant text := '채팅방에 대한 권한이 없습니다.';
begin
  select * into v_profile from public.profiles p where p.id = p_actor and not p.is_banned;
  if not found then raise exception using errcode = 'PT403', message = v_denied; end if;

  if p_action = 'identity' then
    return jsonb_build_object('public_key', v_profile.public_key, 'backup', v_profile.encrypted_key_backup::jsonb);
  elsif p_action = 'register' then
    update public.profiles p set public_key = p_body->>'public_key', encrypted_key_backup = (p_body->'backup')::text
    where p.id = p_actor and not p.is_banned and p.public_key is not distinct from p_body->>'previous_key';
    if not found then raise exception using errcode = 'PT409', message = v_conflict; end if;
    return jsonb_build_object('public_key', p_body->>'public_key', 'backup', p_body->'backup');
  elsif p_action = 'search' then
    return jsonb_build_object('users', coalesce((
      select jsonb_agg(to_jsonb(results) order by results.nickname, results.id) from (
        select p.id, p.nickname, p.public_key from public.profiles p
        where p.id <> p_actor and not p.is_banned and p.public_key is not null and p_body->>'q' <> ''
          and strpos(lower(p.nickname), lower(p_body->>'q')) > 0
          and not exists (select 1 from public.user_blocks b where
            (b.blocker_id = p_actor and b.blocked_id = p.id) or (b.blocked_id = p_actor and b.blocker_id = p.id))
        order by p.nickname, p.id limit 20
      ) results
    ), '[]'::jsonb));
  elsif p_action = 'rooms' then
    return public.bundang_chat_rooms(p_actor);
  end if;

  if p_action in ('create', 'invite', 'kick', 'leave', 'rekey') then
    select coalesce(array_agg(rec.user_id order by rec.user_id), array[]::uuid[])
    into v_ids from jsonb_to_recordset(p_body->'keys') as rec(user_id uuid, encrypted_room_key text);
    if cardinality(v_ids) > 50 or exists (
      select 1 from unnest(v_ids) as item(id) group by item.id having item.id is null or count(*) > 1
    ) then raise exception using errcode = 'PT400', message = '입력 내용을 확인하세요.'; end if;
  end if;

  if p_action = 'create' then
    if (p_actor = any(v_ids)) is not true or (p_body->>'room_type' = 'dm' and cardinality(v_ids) <> 2) then
      raise exception using errcode = 'PT400', message = '입력 내용을 확인하세요.';
    end if;
    perform public.bundang_chat_check_recipients(array[]::uuid[], v_ids);
    if p_body->>'room_type' = 'dm' then v_pair := array_to_string(v_ids, ':'); end if;
    insert into public.chat_rooms(room_type, dm_pair_key, title, created_by)
    values (p_body->>'room_type', v_pair, p_body->>'title', p_actor)
    on conflict (dm_pair_key) do nothing returning * into v_room;
    if not found then
      select * into v_room from public.chat_rooms r where r.dm_pair_key = v_pair;
      if not found then raise exception using errcode = 'PT409', message = v_conflict; end if;
      return jsonb_build_object('id', v_room.id);
    end if;
    insert into public.chat_room_members(room_id, user_id, role)
    select v_room.id, recipient.id, case when recipient.id = p_actor then 'owner' else 'member' end
    from unnest(v_ids) as recipient(id);
    insert into public.chat_room_keys(room_id, user_id, key_version, encrypted_room_key, wrapped_by)
    select v_room.id, rec.user_id, 1, rec.encrypted_room_key, p_actor
    from jsonb_to_recordset(p_body->'keys') as rec(user_id uuid, encrypted_room_key text);
    return jsonb_build_object('id', v_room.id);
  end if;

  -- The room row serializes all membership, message, and key changes.
  select * into v_room from public.chat_rooms r where r.id = (p_body->>'room_id')::uuid for update;
  select m.role into v_member_role from public.chat_room_members m where m.room_id = v_room.id and m.user_id = p_actor;
  if not found then raise exception using errcode = 'PT403', message = v_denied; end if;
  v_version := (p_body->>'key_version')::integer;
  v_target := (p_body->>'user_id')::uuid;
  select m.role into v_target_role from public.chat_room_members m where m.room_id = v_room.id and m.user_id = v_target;
  v_now := clock_timestamp();

  if p_action = 'messages' then
    return public.bundang_chat_messages(p_actor, v_room.id, (p_body->>'before')::uuid);
  elsif p_action = 'read' then
    update public.chat_room_members set last_read_at = v_now where room_id = v_room.id and user_id = p_actor;
  elsif p_action = 'send' then
    if v_version is distinct from v_room.current_key_version or not exists (
      select 1 from public.chat_room_keys k where k.room_id = v_room.id and k.user_id = p_actor and k.key_version = v_version
    ) then raise exception using errcode = 'PT409', message = v_conflict; end if;
    if v_room.room_type = 'dm' then
      select array_agg(m.user_id) into v_current from public.chat_room_members m where m.room_id = v_room.id;
      if v_room.dm_pair_key is null or cardinality(v_current) <> 2 or exists (
        select 1 from public.profiles p where p.id = any(v_current) and p.is_banned
      ) then
        raise exception using errcode = 'PT403', message = v_denied;
      end if;
      perform public.bundang_chat_check_recipients(array[]::uuid[], v_current);
    end if;
    insert into public.chat_messages(room_id, sender_id, key_version, ciphertext, iv, message_type, created_at)
    values (v_room.id, p_actor, v_version, p_body->>'ciphertext', p_body->>'iv', 'text', v_now) returning * into v_message;
    update public.chat_rooms set updated_at = v_now where id = v_room.id;
    return to_jsonb(v_message);
  elsif p_action = 'invite' then
    if v_room.room_type <> 'group' or v_member_role = 'member' then
      raise exception using errcode = 'PT403', message = v_denied;
    end if;
    select array_agg(m.user_id) into v_current from public.chat_room_members m where m.room_id = v_room.id;
    if v_version is distinct from v_room.current_key_version or cardinality(v_ids) = 0 or v_ids && v_current
      or cardinality(v_ids) + cardinality(v_current) > 50 then
      raise exception using errcode = 'PT409', message = v_conflict;
    end if;
    perform public.bundang_chat_check_recipients(v_current, v_ids);
    insert into public.chat_room_members(room_id, user_id, role, joined_at, last_read_at)
    select v_room.id, recipient.id, 'member', v_now, v_now from unnest(v_ids) as recipient(id);
    insert into public.chat_room_keys(room_id, user_id, key_version, encrypted_room_key, wrapped_by, created_at)
    select v_room.id, rec.user_id, v_version, rec.encrypted_room_key, p_actor, v_now
    from jsonb_to_recordset(p_body->'keys') as rec(user_id uuid, encrypted_room_key text);
    update public.chat_rooms set updated_at = v_now where id = v_room.id;
  elsif p_action = 'role' then
    if v_room.room_type <> 'group' or v_member_role <> 'owner' or v_target_role is null or v_target = p_actor then
      raise exception using errcode = 'PT403', message = v_denied;
    end if;
    if p_body->>'role' = 'owner' then
      update public.chat_room_members set role = 'member' where room_id = v_room.id and user_id = p_actor;
    end if;
    update public.chat_room_members set role = p_body->>'role' where room_id = v_room.id and user_id = v_target;
    update public.chat_rooms set updated_at = v_now where id = v_room.id;
  elsif p_action = 'rename' then
    if v_room.room_type <> 'group' or v_member_role <> 'owner' then
      raise exception using errcode = 'PT403', message = v_denied;
    end if;
    update public.chat_rooms set title = p_body->>'title', updated_at = v_now where id = v_room.id;
  elsif p_action = 'report' then
    if v_target_role is null or v_target = p_actor then raise exception using errcode = 'PT403', message = v_denied; end if;
    insert into public.user_reports(reporter_id, target_type, target_id, target_user_id, chat_room_id, reason)
    values (p_actor, 'user', v_target, v_target, v_room.id, p_body->>'reason');
  elsif p_action in ('kick', 'leave', 'rekey') then
    if (p_action = 'kick' and (v_room.room_type <> 'group' or v_target_role is null or v_target = p_actor
      or not (v_member_role = 'owner' or (v_member_role = 'vice_owner' and v_target_role = 'member'))))
      or (p_action = 'leave' and v_target is distinct from p_actor) then
      raise exception using errcode = 'PT403', message = v_denied;
    end if;
    select coalesce(array_agg(m.user_id order by m.user_id), array[]::uuid[]) into v_current
    from public.chat_room_members m where m.room_id = v_room.id and (p_action = 'rekey' or m.user_id <> v_target);
    if v_version is distinct from v_room.current_key_version::bigint + 1 or v_ids is distinct from v_current then
      raise exception using errcode = 'PT409', message = v_conflict;
    end if;
    if cardinality(v_current) = 0 then
      delete from public.chat_rooms where id = v_room.id;
      return '{}'::jsonb;
    end if;
    if p_action <> 'rekey' then
      delete from public.chat_room_members where room_id = v_room.id and user_id = v_target;
      if v_target_role = 'owner' then perform public.bundang_chat_promote_successor(v_room.id); end if;
    end if;
    update public.chat_rooms set current_key_version = v_version, updated_at = v_now,
      dm_pair_key = case when p_action = 'rekey' then dm_pair_key else null end where id = v_room.id;
    insert into public.chat_room_keys(room_id, user_id, key_version, encrypted_room_key, wrapped_by, created_at)
    select v_room.id, rec.user_id, v_version, rec.encrypted_room_key, p_actor, v_now
    from jsonb_to_recordset(p_body->'keys') as rec(user_id uuid, encrypted_room_key text);
    insert into public.chat_messages(room_id, sender_id, key_version, ciphertext, iv, message_type, created_at)
    values (v_room.id, p_actor, v_version, p_body->'system'->>'ciphertext', p_body->'system'->>'iv', 'system', v_now);
  else
    raise exception using errcode = 'PT400', message = '지원하지 않는 요청입니다.';
  end if;
  return '{}'::jsonb;
end $$;
revoke all on function public.bundang_chat_action(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.bundang_chat_action(uuid, text, jsonb) to service_role;

do $$
declare
  v_table text;
begin
  if exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime') then
    foreach v_table in array array['chat_messages', 'chat_room_members', 'chat_room_keys'] loop
      if not exists (
        select 1 from pg_catalog.pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = v_table
      ) then
        execute format('alter publication supabase_realtime add table public.%I', v_table);
      end if;
    end loop;
  end if;
end $$;

commit;
