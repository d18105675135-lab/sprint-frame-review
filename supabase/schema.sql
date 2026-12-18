-- ============================================================================
-- 弹力绳抗阻起跑 · 逐帧判读 —— 云端批注表（Supabase / PostgreSQL）
--
-- 用法：Supabase 控制台 → SQL Editor → New query → 粘贴本文件全部内容 → Run。
-- 脚本幂等，可重复执行；表名统一使用 sprint_ 前缀，避免与项目内其他业务表冲突。
-- ============================================================================

create table if not exists public.sprint_frame_notes (
  id          bigint generated always as identity primary key,
  frame_index smallint    not null,
  event_code  text        not null default 'general',
  side        text        not null default 'both',
  author      text        not null default '匿名教练',
  content     text        not null,
  created_at  timestamptz not null default now(),
  constraint sprint_frame_notes_frame_range   check (frame_index between 0 and 839),
  constraint sprint_frame_notes_event_code    check (event_code in ('Set', '出块', 'TD', 'TO', 'general')),
  constraint sprint_frame_notes_side          check (side in ('left', 'right', 'both')),
  constraint sprint_frame_notes_author_len    check (char_length(author) between 1 and 24),
  constraint sprint_frame_notes_author_trim   check (author = btrim(author) and char_length(btrim(author)) > 0),
  constraint sprint_frame_notes_content_len   check (char_length(content) between 1 and 280),
  constraint sprint_frame_notes_content_trim  check (content = btrim(content) and char_length(btrim(content)) > 0)
);

comment on table  public.sprint_frame_notes is '逐帧判读页面的访客批注：按帧号归档，仅允许匿名新增与公开读取';
comment on column public.sprint_frame_notes.frame_index is '视频帧号 0–839（120 fps，共 840 帧）';
comment on column public.sprint_frame_notes.event_code  is '事件代码：Set / 出块 / TD / TO / general（非事件帧）';
comment on column public.sprint_frame_notes.side        is '事件涉及侧别：left / right / both';

create index if not exists sprint_frame_notes_frame_idx
  on public.sprint_frame_notes (frame_index, created_at desc);

create index if not exists sprint_frame_notes_created_idx
  on public.sprint_frame_notes (created_at desc);

-- ── 权限：匿名访客（anon / authenticated）只能 SELECT 与 INSERT ──────────
-- Supabase 默认会给 anon / authenticated 授予新表的全部权限，这里先收回再精确授予。
alter table public.sprint_frame_notes enable row level security;

revoke all on table public.sprint_frame_notes from anon, authenticated;
grant select, insert on table public.sprint_frame_notes to anon, authenticated;
grant usage, select on sequence public.sprint_frame_notes_id_seq to anon, authenticated;

-- ── RLS 策略：所有人可读、所有人可新增；没有 UPDATE / DELETE 策略 ─────────
drop policy if exists "sprint_frame_notes_public_read" on public.sprint_frame_notes;
create policy "sprint_frame_notes_public_read"
  on public.sprint_frame_notes
  for select
  to anon, authenticated
  using (true);

drop policy if exists "sprint_frame_notes_public_insert" on public.sprint_frame_notes;
create policy "sprint_frame_notes_public_insert"
  on public.sprint_frame_notes
  for insert
  to anon, authenticated
  with check (true);

-- ============================================================================
-- 验证（取消注释后单独执行）：
--
-- 1) 表结构与约束
--    select column_name, data_type, is_nullable, column_default
--      from information_schema.columns
--     where table_schema = 'public' and table_name = 'sprint_frame_notes'
--     order by ordinal_position;
--
-- 2) 角色权限：anon / authenticated 应只有 SELECT、INSERT
--    select grantee, privilege_type
--      from information_schema.role_table_grants
--     where table_schema = 'public' and table_name = 'sprint_frame_notes'
--     order by grantee, privilege_type;
--
-- 3) RLS 是否启用
--    select relname, relrowsecurity from pg_class where relname = 'sprint_frame_notes';
--
-- 4) 清理测试数据（anon 无 DELETE 权限，需在 SQL Editor 以 postgres 身份执行）
--    delete from public.sprint_frame_notes where content = '测试批注';
-- ============================================================================
