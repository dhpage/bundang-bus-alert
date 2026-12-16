import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

test('v4.9 SQL을 PostgreSQL에 두 번 적용하고 실제 역할별 RLS·컬럼 권한·연쇄 삭제를 검증한다', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const sql = await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    grant usage on schema auth to authenticated;
    create table auth.users (id uuid primary key, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid stable language sql as $$
      select current_setting('request.jwt.claim.sub', true)::uuid
    $$;
  `);
  await db.exec(sql);
  await db.exec(sql);
  const query = async sql => (await db.query(sql)).rows;
  const [meta] = await query("select count(*) as total from pg_tables where schemaname='public' and rowsecurity");
  assert.equal(Number(meta.total), 5);
  const a = randomUUID(), b = randomUUID();
  await db.exec(`
    insert into auth.users values ('${a}','{"nickname":"작성자","role":"admin"}'), ('${b}','{"nickname":"신고자"}');
    set role authenticated;
    set request.jwt.claim.sub = '${a}';
    update public.profiles set bio = '소개' where id = '${a}';
  `);
  const denied = statement => assert.rejects(db.exec(statement), e => e.code === '42501');
  await denied("update public.profiles set role='admin'");
  await denied('select encrypted_key_backup, public_key from public.profiles');
  await denied('select * from public.user_reports');
  const insert = id => "insert into public.community_posts(author_id,title,content) values ('" + id + "','제목','내용') returning *";
  await denied(insert(b));
  const [post] = await query(insert(a));
  await db.exec(`insert into public.community_comments(author_id,post_id,content) values ('${a}','${post.id}','댓글')`);
  for (const table of ['community_posts','community_comments']) {
    const [row] = await query("update public." + table + " set content='수정' returning *");
    assert.ok(row.is_edited && row.edited_at);
    await denied('delete from public.' + table);
  }
  await db.exec(`set request.jwt.claim.sub = '${b}';
    insert into public.user_blocks(blocker_id,blocked_id) values ('${b}','${a}');
    insert into public.user_reports(reporter_id,target_type,target_id,target_user_id,reason)
    values ('${b}','post','${post.id}','${a}','사유');`);
  assert.equal((await query("update public.community_posts set content='도용' returning *")).length, 0);
  await db.exec(`set role service_role; update public.profiles set is_banned=true where id='${a}';
    set role authenticated; set request.jwt.claim.sub = '${a}'`);
  await denied(insert(a));
  assert.deepEqual(await query('select * from public.user_blocks'), []);
  await db.exec('set role anon');
  assert.equal((await query('select * from public.community_posts')).length, 1);
  await denied(insert(a));
  await db.exec(`reset role; delete from auth.users where id='${a}'`);
  for (const table of ['community_posts','community_comments','user_blocks','user_reports'])
    assert.deepEqual(await query('select * from public.' + table), []);
});
