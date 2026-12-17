import { parseTransitCard, transitCards } from '../src/engine/transitCard.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { DEFAULT_NOTICES } from '../src/services/defaultNotices.js';
import { executeChat } from '../netlify/functions/chat.js';
import { executeCommunityAdmin } from '../netlify/functions/community-admin.js';
import { createAdminToken } from '../netlify/functions/_lib/adminAuth.js';
import {
  backupPrivateKey, decryptMessage, encryptMessage, generateIdentity, generateRoomKey, unwrapRoomKey, wrapRoomKey,
} from '../src/engine/e2eeCrypto.js';

const origin = 'https://localhost';
const pin = '236918';
const chatTables = ['chat_rooms', 'chat_room_members', 'chat_room_keys', 'chat_messages'];
const plaintext = '검증용 종단간 암호화 원문 ' + randomUUID();
const event = (token, body, method = 'POST') => ({
  httpMethod: method,
  headers: { origin, authorization: token ? 'Bearer ' + token : '' },
  queryStringParameters: method === 'GET' ? body : {},
  body: method === 'GET' ? undefined : JSON.stringify(body),
});

async function fixture(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    grant usage on schema auth to authenticated;
    create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid stable language sql as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    create publication supabase_realtime;
    create table public.notice_boards(id text primary key, notices jsonb not null, revision uuid default gen_random_uuid());
    insert into public.notice_boards(id,notices) values ('main','[{"id":"existing"}]');
  `);
  const schema = (await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
  await db.exec(schema);
  const board = async () => (await db.query('select notices from public.notice_boards')).rows[0].notices;
  assert.deepEqual(await board(), [DEFAULT_NOTICES[0], { id: 'existing' }]);
  await db.exec('update public.notice_boards set notices = notices - 0');
  await db.exec(schema);
  assert.deepEqual(await board(), [{ id: 'existing' }]);
  const { rows: replicas } = await db.query(`
    select relname, pg_get_indexdef(indexrelid) as definition
    from pg_index join pg_class on indrelid=oid
    where indisreplident and relname in ('chat_room_members','chat_room_keys')`);
  assert.equal(replicas.length, 2);
  for (const row of replicas) assert.match(row.definition, /\(event_id\)$/);
  const accounts = new Map();
  const adminPassword = randomUUID();
  const deps = {
    adminPassword,
    communityStore: {
      database: () => ({
        async list(table, _filters, offset) {
          assert.ok(['user_reports', 'profiles'].includes(table));
          return (await db.query('select * from public.' + table + ' limit 200 offset $1', [offset])).rows;
        },
      }),
      verify: async token => accounts.get(token),
      async profile(id) {
        return (await db.query('select * from public.profiles where id=$1', [id])).rows[0];
      },
    },
    chatStore: {
      execute: ({ action, body, me }) => db.transaction(async tx => {
        await tx.exec('set local role service_role');
        const { rows: [row] } = await tx.query(
          'select public.bundang_chat_action($1::uuid,$2::text,$3::jsonb) as data',
          [me.id, action, JSON.stringify(body)],
        );
        return row.data;
      }),
    },
  };
  async function call(user, body, expected = 200) {
    const response = await executeChat(event(user?.token, body), deps);
    assert.equal(response.headers['Access-Control-Allow-Origin'], origin);
    assert.match(response.headers['Cache-Control'], /no-store/);
    assert.equal(response.statusCode, expected, JSON.stringify({ action: body.action, response: response.body }));
    return JSON.parse(response.body).data;
  }
  async function account(nickname) {
    const { privateKey, publicKey } = await generateIdentity();
    const user = { nickname, id: randomUUID(), token: randomUUID(), privateKey, publicKey };
    const backup = await backupPrivateKey(privateKey, pin);
    await db.query('insert into auth.users (id, raw_user_meta_data) values ($1, $2)', [user.id, JSON.stringify({ nickname })]);
    accounts.set(user.token, { id: user.id });
    await call(user, { action: 'register', public_key: publicKey, backup, previous_key: null });
    return user;
  }
  return { call, account, adminPassword, db, deps };
}

const keysFor = (key, people) => Promise.all(people.map(async user => ({
  user_id: user.id, encrypted_room_key: await wrapRoomKey(key, user.publicKey),
})));

async function createRoom(call, members, roomType = 'group') {
  const key = await generateRoomKey();
  const keys = await keysFor(key, members);
  const { id } = await call(members[0], { action: 'create', room_type: roomType, ...(roomType === 'group' && { title: '검증방' }), keys });
  return { id, key };
}

test('PGlite v4.10 스키마 재적용, 방별 RLS, 저장된 암호문, 강퇴와 키 교체, 양방향 차단, 관리자 격리', async t => {
  const { call, account, adminPassword, db, deps } = await fixture(t);
  const [a, b, c] = await Promise.all([account('채팅검증A'), account('채팅검증B'), account('채팅검증C')]);
  const group = await createRoom(call, [a, b, c]);
  const dm = await createRoom(call, [a, b], 'dm');
  const aGroup = await createRoom(call, [a, c]);
  const bGroup = await createRoom(call, [b, c]);

  const res = await db.query("select tablename from pg_publication_tables where pubname='supabase_realtime' order by tablename");
  const published = res.rows.map(row => row.tablename);
  assert.equal(new Set(published).size, published.length);
  for (const name of ['chat_messages', 'chat_room_members', 'chat_room_keys']) assert.ok(published.includes(name), name);
  const { rows: enabled } = await db.query("select tablename from pg_tables where schemaname='public' and rowsecurity");
  for (const name of chatTables) assert.ok(enabled.some(row => row.tablename === name), name);

  const message = await encryptMessage(group.key, plaintext, 1, group.id, a.id);
  await call(a, { action: 'send', room_id: group.id, ...message });
  const { rows: [stored] } = await db.query('select * from public.chat_messages where room_id=$1', [group.id]);
  assert.ok(stored);
  assert.equal(stored.ciphertext, message.ciphertext);
  assert.equal(stored.iv, message.iv);
  assert.equal(stored.key_version, 1);
  assert.doesNotMatch(JSON.stringify(Object.keys(stored)), /plain.?text|content|body/i);
  assert.ok(!JSON.stringify(stored).includes(plaintext));
  assert.ok(!Buffer.from(stored.ciphertext, 'base64').includes(Buffer.from(plaintext)));
  assert.equal(await decryptMessage(group.key, stored, group.id, a.id), plaintext);

  const as = (role, user, fn) => db.transaction(async tx => {
    await tx.exec('set local role ' + role);
    if (user) await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [user.id]);
    return fn(tx);
  });
  await assert.rejects(as('anon', null, tx => tx.query('select * from public.chat_messages')), { code: '42501' });
  await assert.rejects(
    as('authenticated', b, tx => tx.query("select public.bundang_chat_action($1::uuid,'rooms','{}'::jsonb)", [a.id])),
    { code: '42501' },
  );
  await assert.rejects(as('authenticated', b, tx => tx.query('delete from public.chat_messages where room_id=$1', [group.id])),
    { code: '42501' });
  const { rows: readable } = await as('authenticated', b, tx => tx.query('select id from public.chat_messages where room_id=$1', [group.id]));
  assert.deepEqual(readable.map(row => row.id), [stored.id]);
  const { rows: readableKeys } = await as('authenticated', b, tx => tx.query('select user_id from public.chat_room_keys where room_id=$1', [group.id]));
  assert.deepEqual(readableKeys.map(row => row.user_id), [b.id]);
  await assert.rejects(as('authenticated', b, tx => tx.query('select encrypted_key_backup from public.profiles')), { code: '42501' });

  const { keys: cKeys } = await call(c, { action: 'messages', room_id: group.id });
  assert.ok(cKeys.length && cKeys.every(key => key.user_id === c.id));
  const cVersionOne = await unwrapRoomKey(cKeys.find(key => key.key_version === 1).encrypted_room_key, c.privateKey);
  const cards = transitCards({ routeName: '380', companyName: '성남시내버스', startStationName: '검증용시점', endStationName: '검증용종점' },
    { stationName: '검증정류장', directionLabel: '검증방면' });
  assert.equal(cards.length, 2);
  for (const card of cards) {
    const payload = JSON.stringify(card);
    const cipher = await encryptMessage(group.key, payload, 1, group.id, a.id);
    await call(a, { action: 'send', room_id: group.id, ...cipher });
    const { rows: [record] } = await db.query('select * from public.chat_messages where ciphertext=$1', [cipher.ciphertext]);
    assert.equal(record.ciphertext, cipher.ciphertext);
    assert.doesNotMatch(JSON.stringify(record), /bundang\.transit|검증정류장|검증용시점/);
    assert.deepEqual(parseTransitCard(await decryptMessage(cVersionOne, record, group.id, a.id)), card);
  }
  await call(a, { action: 'role', room_id: group.id, user_id: b.id, role: 'vice_owner' });
  const { rooms } = await call(a, { action: 'rooms' });
  const roles = Object.fromEntries(rooms.find(room => room.id === group.id).members.map(member => [member.user_id, member.role]));
  assert.deepEqual(roles, { [a.id]: 'owner', [b.id]: 'vice_owner', [c.id]: 'member' });

  async function kick(actor, target, remaining, expected) {
    const next = await generateRoomKey();
    const keys = await keysFor(next, remaining);
    const { iv, ciphertext } = await encryptMessage(next, '멤버가 방에서 나갔습니다.', 2, group.id, actor.id);
    await call(actor, { action: 'kick', room_id: group.id, user_id: target.id, key_version: 2, keys, system: { iv, ciphertext } }, expected);
    return next;
  }
  await kick(c, b, [a, c], 403);
  await kick(b, a, [b, c], 403);
  const rotated = await kick(b, c, [a, b], 200);

  const afterRotation = await encryptMessage(rotated, plaintext + ' 다음 버전', 2, group.id, a.id);
  await call(a, { action: 'send', room_id: group.id, ...afterRotation });
  const bHistory = await call(b, { action: 'messages', room_id: group.id });
  assert.deepEqual([...new Set(bHistory.keys.map(key => key.key_version))].sort(), [1, 2]);
  assert.ok(bHistory.keys.every(key => key.user_id === b.id));
  const bVersionTwo = await unwrapRoomKey(bHistory.keys.find(key => key.key_version === 2).encrypted_room_key, b.privateKey);
  const newRow = bHistory.messages.find(row => row.ciphertext === afterRotation.ciphertext);
  assert.ok(newRow);
  assert.equal(await decryptMessage(bVersionTwo, newRow, group.id, a.id), plaintext + ' 다음 버전');
  await assert.rejects(decryptMessage(cVersionOne, newRow, group.id, a.id));
  await call(c, { action: 'send', room_id: group.id, ...message }, 403);
  await call(c, { action: 'messages', room_id: group.id }, 403);
  const { rooms: cRooms } = await call(c, { action: 'rooms' });
  assert.ok(!cRooms.some(room => room.id === group.id));
  const { rows: cRealtime } = await as('authenticated', c, tx => tx.query('select id from public.chat_messages where room_id=$1', [group.id]));
  assert.deepEqual(cRealtime, []);
  const { rows: cRotatedKeys } = await db.query('select * from public.chat_room_keys where room_id=$1 and user_id=$2 and key_version=2', [group.id, c.id]);
  assert.deepEqual(cRotatedKeys, []);

  await as('authenticated', a, tx => tx.query('insert into public.user_blocks(blocker_id,blocked_id) values ($1,$2)', [a.id, b.id]));
  for (const [actor, blocked, room] of [[a, b, aGroup], [b, a, bGroup]]) {
    const dmKeys = await keysFor(dm.key, [actor, blocked]);
    await call(actor, { action: 'create', room_type: 'dm', keys: dmKeys }, 403);
    const dmMessage = await encryptMessage(dm.key, plaintext, 1, dm.id, actor.id);
    await call(actor, { action: 'send', room_id: dm.id, ...dmMessage }, 403);
    await call(actor, { action: 'invite', room_id: room.id, keys: await keysFor(room.key, [blocked]), key_version: 1 }, 403);
  }

  const adminToken = createAdminToken(adminPassword);
  const reason = '연락 채널 오용';
  await call(a, { action: 'report', room_id: group.id, user_id: b.id, reason });
  await call(c, { action: 'report', room_id: group.id, user_id: b.id, reason }, 403);
  const moderation = await executeCommunityAdmin(event(adminToken, { action: 'reports' }, 'GET'), deps);
  assert.equal(moderation.statusCode, 200);
  const { reports, users } = JSON.parse(moderation.body).data;
  assert.deepEqual(reports.map(r => [r.chat_room_id, r.target_user_id, r.reason]), [[group.id, b.id, reason]]);
  assert.ok(users.every(user => !('encrypted_key_backup' in user) && !('public_key' in user)));
  assert.ok(!moderation.body.includes(plaintext) && !moderation.body.includes(stored.ciphertext));
  for (const body of [{ action: 'rooms' }, { action: 'messages', room_id: group.id }, { action: 'identity' }]) {
    const response = await executeChat(event(adminToken, body), deps);
    assert.equal(response.statusCode, 401);
  }
  const unauthorizedAdmin = await executeCommunityAdmin(event(a.token, { action: 'reports' }, 'GET'), deps);
  assert.equal(unauthorizedAdmin.statusCode, 401);
});
