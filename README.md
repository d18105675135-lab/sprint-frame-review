# 弹力绳抗阻起跑 · 逐帧判读 —— GitHub + Cloudflare Pages + Supabase 免费部署方案

把原始单文件页面 `preview.html`（弹力绳抗阻起跑 · 逐帧判读）原样保留功能，补上 Supabase 云端批注，并部署为一个可公开访问的静态网站。**全程只使用免费服务**：GitHub 托管代码、Cloudflare Pages 托管前端、Supabase 免费版提供 Postgres 数据库与 REST API。

| 项目 | 值 |
| --- | --- |
| 在线地址 | https://sprint-frame-review.pages.dev |
| GitHub 仓库 | https://github.com/d18105675135-lab/sprint-frame-review |
| Supabase 项目 | `https://fwcuwotkqmigiqkbzftj.supabase.co`（表 `public.sprint_frame_notes`） |
| 原始页面 | `preview.html`（7,653,527 字节，含 840 帧测量数据与 7 张事件图） |

> 本文档中所有需要你替换的占位符统一写成 `<尖括号>` 形式，并在「§7 占位符与环境变量清单」集中列出。

---

## 1. 方案总览

```
访客浏览器
   │  HTTPS（静态资源 + 1080p 代理视频，Cloudflare 全球边缘节点，静态请求/带宽不限量）
   ▼
Cloudflare Pages ◄──── git push 自动构建（npm run build → dist/）──── GitHub 仓库
   │  HTTPS REST（只携带公开的 Publishable / anon key）
   ▼
Supabase（Postgres + Row Level Security）
   └─ public.sprint_frame_notes：按帧号归档的访客批注，所有人可读、可新增，不可改/删
```

### 免费额度对照（官方口径，2026-12）

| 服务 | 免费额度 | 对本站的含义 |
| --- | --- | --- |
| GitHub | 公开/私有仓库免费 | 存代码；单文件 < 100 MB |
| Cloudflare Pages | 500 次构建/月；单站 20,000 文件；**单文件 25 MiB**；静态请求与带宽不限 | 643 KB 的 `index.html`、7 张事件帧图片与 4.69 MiB 的代理视频均在限额内；频繁推送才会碰到构建次数上限 |
| Supabase Free | 500 MB 数据库；5 GB 出站流量/月；无限 API 请求；最多 2 个活跃项目；**1 周无请求自动暂停** | 批注表每行 < 1 KB，远低于上限；暂停后控制台一键 Restore |
| 域名 | `*.pages.dev` 子域免费 | 自定义域名可选，不花钱也能公开访问 |

### 关键约束与处理

1. **原片 `source.MOV` 为 93.6 MB（4K HEVC 10-bit HLG，120 fps，7.000 s），超过 Cloudflare Pages 单文件 25 MiB 上限**，不能直接放进仓库部署。
2. 处理方式：转码为 **1920×1080 / 120 fps / H.264 High / yuv420p / BT.709 的 4.69 MiB 代理视频** `src/media/source-1080p.mp4`（840 帧、7.000 s），随站点一起托管；原页面「选择原片」按钮仍可在本地载入 4K `source.MOV`（Safari，或支持 HEVC 硬解的 Chrome）。
3. 代理视频与页面判读叠加层同为 **1920×1080 坐标系**，逐帧 seek 由原脚本按帧号计算时间，实测 840 帧逐帧对齐（见 §2.3）。
4. 原始 `preview.html` 有 7.66 MB，其中约 7 MB 是 7 张内嵌 base64 事件图。构建时把这 7 张图导出为 `src/media/frame_*.jpg`，并用 `src/photos.js` 提供 `window.__PHOTOS__` 映射，`index.html` 降到约 643 KB（页面加载更快、图片可被 CDN 缓存，渲染逻辑不变）。
5. `index.html` 内联脚本需要 `'unsafe-inline'`，因此 CSP 的 `script-src` 不是最严格形态；批注内容全部用 `textContent` 渲染，不接受 HTML 注入。

---

## 2. 仓库目录结构

```text
sprint-frame-review/
├── .env.example              # 环境变量模板（复制为 .env.local 使用）
├── .gitignore                # 忽略 node_modules/、dist/、.env.local
├── .nvmrc                    # Node 22
├── package.json              # 零依赖；scripts: build / dev / serve
├── README.md                 # 本方案文档
├── scripts/
│   ├── build.mjs             # 构建：复制 src/ → dist/，按环境变量生成 dist/config.js
│   ├── serve.mjs             # 本地静态服务器（支持 HTTP Range，视频 seek 必需）
│   └── patch_preview.py      # 可选：从原始 preview.html 可复现地生成 src/index.html、photos.js 与 media/frame_*.jpg
├── supabase/
│   └── schema.sql            # 建表 + 索引 + 授权 + RLS 策略（幂等，可重复执行）
└── src/
    ├── index.html            # 原 preview.html + 10 处最小补丁（约 640 KB，含 840 帧测量数据与内联主脚本）
    ├── photos.js             # 7 张事件帧图片的映射 window.__PHOTOS__（由原 #pictures 数据块导出）
    ├── cloud.js              # 云端批注逻辑（Supabase 读写、本帧列表、错误降级）
    ├── favicon.svg           # 站点图标
    ├── _headers              # Cloudflare Pages 响应头：CSP、安全头、缓存策略
    ├── vendor/
    │   └── supabase.js       # @supabase/supabase-js 2.120.1 UMD 构建（223 KB，本地托管，不依赖 CDN）
    └── media/
        ├── source-1080p.mp4  # 1080p / 120 fps / 7.000 s 代理视频（4.69 MiB，H.264）
        ├── frame_000.jpg     # 事件帧静态图（原始 1920×1080 JPEG，来自原 preview.html 内嵌 base64）
        ├── frame_330.jpg     # F330 预备位
        ├── frame_389.jpg     # F389 蹬离起跑器
        ├── frame_391.jpg     # F391 第一步触地
        ├── frame_422.jpg     # F422 第一步离地
        ├── frame_426.jpg     # F426 第二步触地
        └── frame_450.jpg     # F450 第二步离地
```

构建产物 `dist/`（已 gitignore，由 `npm run build` 生成）：

```text
dist/
├── index.html
├── photos.js
├── cloud.js
├── config.js                 # 由环境变量生成：window.__APP_CONFIG__ = {...}
├── favicon.svg
├── _headers
├── vendor/supabase.js
└── media/
    ├── source-1080p.mp4
    └── frame_000.jpg … frame_450.jpg
```

`package.json` 没有任何第三方依赖，`npm install` 只用于生成 lockfile；构建只需要 Node ≥ 20（Pages 上通过 `NODE_VERSION=22` 指定）。

### 2.1 核心小文件完整内容

**`package.json`**

```json
{
  "name": "sprint-frame-review",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "description": "弹力绳抗阻起跑 · 逐帧判读：GitHub + Cloudflare Pages + Supabase 免费静态站",
  "engines": { "node": ">=20" },
  "scripts": {
    "build": "node scripts/build.mjs",
    "dev": "node scripts/build.mjs && node scripts/serve.mjs",
    "serve": "node scripts/serve.mjs"
  }
}
```

**`.env.example`**

```bash
# ── 复制为 .env.local 后填写真实值（.env.local 已被 .gitignore 忽略）──
# Supabase 控制台 → Project Settings → Data API → Project URL
SUPABASE_URL=https://<your-project-ref>.supabase.co
# Supabase 控制台 → Project Settings → API Keys → Publishable key（推荐，sb_publishable_...）
# 或旧版 anon public key。切勿填写 service_role / secret key。
SUPABASE_ANON_KEY=<your-publishable-or-anon-key>

# 可选：批注表名（默认 sprint_frame_notes）
# NOTES_TABLE=sprint_frame_notes
# 可选：在线视频地址（默认 ./media/source-1080p.mp4，可改为外部 URL）
# VIDEO_URL=./media/source-1080p.mp4
```

**`.gitignore`**

```gitignore
node_modules/
dist/
.env
.env.local
.env.*.local
.DS_Store
*.log
.wrangler/
```

**`.nvmrc`**：`22`

**`src/photos.js`**

```js
/* 由 scripts/patch_preview.py 从原始 preview.html 的 #pictures 数据块导出；事件帧图片见 media/frame_*.jpg */
window.__PHOTOS__ = {
  "0": "./media/frame_000.jpg",
  "330": "./media/frame_330.jpg",
  "389": "./media/frame_389.jpg",
  "391": "./media/frame_391.jpg",
  "422": "./media/frame_422.jpg",
  "426": "./media/frame_426.jpg",
  "450": "./media/frame_450.jpg"
};
```

**`src/_headers`**（Cloudflare Pages 原生响应头配置）

```text
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: DENY
  Permissions-Policy: fullscreen=(self), camera=(), microphone=(), geolocation=()
  Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' https://*.supabase.co wss://*.supabase.co; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'

/config.js
  Cache-Control: no-store

/media/*
  Cache-Control: public, max-age=86400
```

**`dist/config.js` 生成结果示例**（由 `scripts/build.mjs` 写入，不要提交）

```js
/* 由 scripts/build.mjs 依据环境变量自动生成，请勿手动修改；改环境变量后重新构建即可。 */
window.__APP_CONFIG__ = {
  "supabaseUrl": "https://<your-project-ref>.supabase.co",
  "supabaseAnonKey": "<your-publishable-or-anon-key>",
  "notesTable": "sprint_frame_notes",
  "videoUrl": "./media/source-1080p.mp4"
};
```

其余文件（`src/cloud.js`、`scripts/build.mjs`、`scripts/serve.mjs`、`scripts/patch_preview.py`、`supabase/schema.sql`）的完整内容见仓库对应路径；`schema.sql` 全文也贴在 §3.2。

### 2.2 对原 `preview.html` 的 10 处补丁（保留原功能）

原始页面的逐帧步进、播放/暂停/倍速、全屏、键盘快捷键、事件定位、骨骼/胫骨角/参考线/触离地/弹力绳开关、GCT 指标、关键帧报告、打印/存 PDF、选择本地原片、六张事件图回退——全部保留。新增的只有右侧「云端批注」区块与其最小挂钩：

| # | 位置 | 原文 → 改后 | 目的 |
| --- | --- | --- | --- |
| 0 | `<script id="pictures" type="application/json">…</script>` | 整个移除，7 张 base64 JPEG 导出为 `media/frame_*.jpg`，生成 `photos.js` | `index.html` 从 7.66 MB 降到 643 KB；图片可独立缓存 |
| 1 | `</style></head>` | 追加 `.cloud*` / `.proxy-note` 样式，并加 `<link rel="icon" href="./favicon.svg">` | 新面板样式与图标 |
| 2 | `<div class="desc" id="reading"></div>` 后 | 插入 `<section class="cloud" id="cloud">…</section>` | 云端批注 UI |
| 3 | 底部 `.note` | 状态文案改为「正在加载视频…」，追加代理视频说明 | 如实说明在线播放的是 1080p 代理 |
| 4 | 主脚本前 | 依次加 `<script src="./photos.js">`、`./config.js`、`./vendor/supabase.js` | 注入事件图映射、运行时配置与 SDK |
| 5 | `paint()` 末尾 | 加 `window.dispatchEvent(new CustomEvent('framechange',{detail:n}))` | 帧切换时通知 `cloud.js` 刷新本帧批注 |
| 6 | `chromium` 声明 / `seek()` / `byTime()` | 增加 `legacy` 变量：仅 Chromium 播放 4K 原片时沿用原来的时间偏移补偿；代理片按均匀 120 fps 时间轴定位 | 代理片逐帧精确定位 |
| 7 | `onloadedmetadata` / `v.src` | 尺寸校验同时接受 3840×2160（原片）与 1920×1080（代理片）；`v.src` 优先读 `__APP_CONFIG__.videoUrl` | 代理视频可播放，原片仍可本地载入 |
| 8 | `</script></body></html>` | 追加 `<script src="./cloud.js"></script>` | 加载云端批注逻辑 |
| 9 | 主脚本内 `photos=JSON.parse($('pictures').textContent)` | 改为 `photos=window.__PHOTOS__\|\|{}` | 事件帧图片改由 `photos.js` 提供 URL |
| 10 | `seek(391);v.src=D.source;` | `const vsrc=(window.__APP_CONFIG__&&window.__APP_CONFIG__.videoUrl)||D.source; if(vsrc===D.source\|\|/^(blob:\|data:)/.test(vsrc)){v.src=vsrc}else{fetch(vsrc).then(r=>{if(!r.ok)throw new Error(r.status);return r.blob()}).then(b=>{v.src=URL.createObjectURL(b)}).catch(()=>{v.src=vsrc})}` | **Cloudflare Pages 以 `200` 全量返回视频且无 `Accept-Ranges`，实测直接播放时 `video.seekable` 恒为 `[0,0]`，设置 `currentTime` 会被钳制为 0，无法逐帧定位。** 先把视频 fetch 成 Blob 再交给 `<video>`，内存对象可任意 seek；fetch 失败自动回退直连播放 |

> **关于 Range 与逐帧 seek**：本地 `scripts/serve.mjs` 完整支持 `206 Partial Content`，本地逐帧定位即时生效；Cloudflare Pages 对静态资源的 Range 支持不稳定（实测 `pages.dev` 返回 `200` + 完整文件、无 `Accept-Ranges`，`video.seekable` 为 `[0,0]`）。因此补丁 #10 先用 `fetch()` 取回 4.69 MiB 的代理视频并生成 Blob URL，再由 `<video>` 播放——Blob 在内存中可任意定位，逐帧 seek、倍速、全屏与本地行为一致；代价是首次需等待整段视频下载完成（正常网络 1–2 秒），状态栏在加载期间显示「正在加载视频…」。若把 `VIDEO_URL` 指向支持 Range + CORS 的外部地址，该方式同样适用；fetch 失败时自动回退为 `<video src>` 直连。
>
> 补丁脚本 `scripts/patch_preview.py` 对每一处都做「原文必须恰好出现 1 次」的断言，对原始 `preview.html` 运行后与仓库内 `src/index.html` **逐字节一致**，并同时导出 `photos.js` 与 `media/frame_*.jpg`，可复现、可审计：
> `python3 scripts/patch_preview.py <原始 preview.html 路径> src/index.html`

### 2.3 代理视频的生成与逐帧对齐

```bash
ffmpeg -y -i source.MOV -an \
  -vf "tpad=start=1:start_mode=clone,setpts=N/(120*TB),scale=1920:1080:flags=lanczos,zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p" \
  -c:v libx264 -preset slow -crf 26 -profile:v high -level 5.2 -pix_fmt yuv420p \
  -g 120 -keyint_min 120 -sc_threshold 0 -r 120 -frames:v 840 -movflags +faststart \
  -metadata:s:v:0 handler_name="Sprint Review 1080p proxy" \
  src/media/source-1080p.mp4
```

- 原片为 HLG（BT.2020 / `arib-std-b67`）10-bit，经 `zscale + tonemap=hable` 转为 BT.709 SDR，避免直接转换导致的发灰/过曝。
- ffmpeg 按原片剪辑表只解出 839 帧（分析数据为 840 帧，分析帧 k 对应 ffmpeg 解码帧 k−1）；`tpad=start=1:start_mode=clone` 在最前克隆 1 帧后，代理帧号与分析帧号一一对应。已用页面内嵌的 6 张事件帧（F330/389/391/422/426/450）做高通相关性比对验证：每个事件帧均与代理同帧号最相似。
- 成品：1920×1080、120 fps、840 帧、时长 7.000 s、H.264 High yuv420p、4,913,784 字节（4.69 MiB），`faststart` 已写入。
- 代理片第 0 帧为第 1 帧的克隆（原片片头静态预备位，视觉无差别）；分析第 839 帧（末帧）在代理片中同样存在。

---

## 3. Supabase 项目与数据表配置

### 3.1 创建项目（两种方式任选）

**方式 A：新建一个免费项目（推荐用于全新部署）**

1. 打开 https://supabase.com/dashboard → **New project**，选择组织，填写项目名（如 `sprint-frame-review`）与数据库密码，Region 选 Singapore / Tokyo（国内访问更稳），Plan 选 **Free** → **Create new project**，等待 1–2 分钟初始化。
2. 左侧 **SQL Editor → New query**，粘贴 `supabase/schema.sql` 全文（或 §3.2）→ **Run**。脚本幂等，重复执行无副作用。
3. 项目设置 **Data API** 复制 **Project URL**（形如 `https://<your-project-ref>.supabase.co`）；**API Keys** 复制 **Publishable key**（`sb_publishable_…`，推荐）或旧版 **anon public** key。这两者本身就是公开密钥，安全边界由 RLS 保证。
4. **绝对不要**把 `service_role` / `secret` key 写进前端或环境变量——构建脚本会主动检测并拒绝构建。

**方式 B：复用已有项目**

本演示站点直接复用了已连接的 Supabase 项目（`fwcuwotkqmigiqkbzftj`），在 **SQL Editor** 执行同一份 `supabase/schema.sql` 即可。表名统一带 `sprint_` 前缀，不会与项目内其他业务表冲突；授权语句只作用于 `public.sprint_frame_notes`。

### 3.2 `supabase/schema.sql` 全文

```sql
-- ============================================================================
-- 弹力绳抗阻起跑 · 逐帧判读 —— 云端批注表（Supabase / PostgreSQL）
-- 在 Supabase 控制台 → SQL Editor 中整段执行；可重复执行（幂等）。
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
```

### 3.3 表结构与权限设计

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `bigint identity` | 主键 |
| `frame_index` | `smallint` | 帧号 0–839；`cloud.js` 自动写入当前帧 |
| `event_code` | `text` | 事件帧自动写入 `Set / 出块 / TD / TO`，非事件帧为 `general` |
| `side` | `text` | 事件帧自动写入 `left / right / both`，非事件帧为 `both` |
| `author` | `text` | 署名 1–24 字，留空时数据库默认 `匿名教练` |
| `content` | `text` | 批注正文 1–280 字，前后空白会被数据库约束拒绝（前端已 trim） |
| `created_at` | `timestamptz` | 服务器时间 `now()` |

| 角色 | 可做 | 不可做 |
| --- | --- | --- |
| 游客（anon / Publishable key） | `SELECT` 全部批注；`INSERT` 合规批注（受 CHECK 约束） | `UPDATE`、`DELETE`、`TRUNCATE`、改表结构（无授权 + 无策略，实测返回 401 `42501 permission denied`） |
| 服务端（`service_role`，仅控制台/SQL Editor） | 清理测试数据、审核删除 | 不应出现在前端 |

已实测（发布前自检）：

```text
POST   /rest/v1/sprint_frame_notes            → 201，返回插入行
GET    /rest/v1/sprint_frame_notes?select=…   → 200
PATCH  /rest/v1/sprint_frame_notes?id=gt.0    → 401 permission denied for table sprint_frame_notes
DELETE /rest/v1/sprint_frame_notes?id=gt.0    → 401 permission denied for table sprint_frame_notes
POST   frame_index=900                        → 400 violates check constraint "sprint_frame_notes_frame_range"
```

---

## 4. 本地预览

```bash
# 1) 准备环境变量（.env.local 已被 gitignore）
cp .env.example .env.local
#    编辑 .env.local：SUPABASE_URL=https://<your-project-ref>.supabase.co
#                    SUPABASE_ANON_KEY=<your-publishable-or-anon-key>

# 2) 构建并启动本地服务器（Node ≥ 20，无需 npm install）
npm run dev
#    [build] 在线视频：media/source-1080p.mp4（4.69 MiB）
#    [build] dist/ 已生成 · Supabase：已配置（https://<your-project-ref>.supabase.co）
#    [serve] http://localhost:4173  →  …/sprint-frame-review/dist
```

- 本地服务器 `scripts/serve.mjs` 支持 HTTP Range（206），视频逐帧 seek 必需；不要用不支持 Range 的简易静态服务器替代。
- 只想构建：`npm run build`；已构建后只启动服务：`npm run serve`；换端口：`PORT=8080 npm run serve`。
- 未配置环境变量时也能运行：页面全部判读功能正常，云端批注区显示「云端未配置」并给出提示，不影响原页面。

**本地验证清单（已在 Chrome 无头模式实测通过）**

1. 打开 `http://localhost:4173`，底部状态显示「已载入1080p 代理视频 · 840 帧 · 全程本地播放」。
2. 右侧「云端批注」状态为「已连接」；输入署名与内容点「保存到云端」→ 列表立即出现新批注，提示「已保存到云端 · 所有访客可见」。
3. 逐帧按钮 / ← → / 帧号输入框 / 事件列表 / 倍速 / 全屏 / 5 个叠加层开关均正常；切帧时批注列表按帧过滤；Network 面板中 `media/frame_*.jpg` 均 200（用于关键帧报告与无视频时的静态图回退）。
4. 顶部「关键帧报告」页签显示 2 页报告、6 张带标注的关键帧，可点击任意图跳回逐帧视图；「打印报告 / 存为 PDF」可唤起打印。
5. 控制台无报错、无失败请求。

---

## 5. 推送到 GitHub

```bash
cd sprint-frame-review
git init -b main
git add .
git commit -m "feat: sprint frame review with Supabase cloud notes and Cloudflare Pages deploy"

# 方式一：GitHub CLI（已登录 gh auth login）
gh repo create sprint-frame-review --public --source=. --remote=origin --push

# 方式二：手动
# 先在 https://github.com/new 创建空仓库 <github-user>/sprint-frame-review（不要勾选 README/.gitignore）
git remote add origin https://github.com/<github-user>/sprint-frame-review.git
git push -u origin main
```

`.gitignore` 已忽略 `node_modules/`、`dist/`、`.env.local`；仓库里不会出现任何密钥（前端使用的 Publishable key 由 Cloudflare 构建时注入）。

---

## 6. Cloudflare Pages 连接 GitHub 部署

> 本仓库对应的 Pages 项目 `sprint-frame-review` 已按下面 1–5 步创建并完成生产部署（Production branch `main`、构建命令 `npm run build`、输出目录 `dist`、Production/Preview 环境变量均已配置）。若你是在自己的账号下从零复现，请按步骤操作；若复用本仓库，把 Project name 改成你自己的子域即可。

1. 登录 https://dash.cloudflare.com → 左侧 **Workers & Pages** → **Create** → **Pages** → **Connect to Git**。
2. 授权 Cloudflare 访问 GitHub，选择仓库 `sprint-frame-review` → **Begin setup**。
3. 填写构建配置：

   | 字段 | 值 |
   | --- | --- |
   | Project name | `sprint-frame-review`（决定 `https://sprint-frame-review.pages.dev`） |
   | Production branch | `main` |
   | Framework preset | `None`（或任意，构建命令手动填写） |
   | Build command | `npm run build` |
   | Build output directory | `dist` |
   | Root directory | 留空 |

4. **Environment variables**（Production 与 Preview 两个环境都添加）：

   | 变量 | 值 | 说明 |
   | --- | --- | --- |
   | `SUPABASE_URL` | `https://<your-project-ref>.supabase.co` | 必填；`build.mjs` 写入 `dist/config.js` |
   | `SUPABASE_ANON_KEY` | `<your-publishable-or-anon-key>` | 必填；Publishable key 或 legacy anon key |
   | `NODE_VERSION` | `22` | 建议；满足 Node ≥ 20 |
   | `NOTES_TABLE` | `sprint_frame_notes` | 可选，默认即此值 |
   | `VIDEO_URL` | `./media/source-1080p.mp4` | 可选，默认即此值；也可填外部视频 URL |

5. **Save and Deploy**。构建日志应出现：
   `[build] 在线视频：media/source-1080p.mp4（4.69 MiB）` 与 `[build] dist/ 已生成 · Supabase：已配置（https://…supabase.co）`。
   完成后得到 `https://sprint-frame-review.pages.dev`；此后每次 push 到 `main` 自动生产部署，其他分支 / PR 生成独立预览地址。
6. **修改环境变量后必须重新部署才生效**：Deployments → 最新部署右侧 `…` → **Retry deployment**（或再 push 一次）。`/config.js` 已设为 `no-store`，不会被浏览器缓存旧值。
7. **自定义域名（可选、免费）**：Pages 项目 → **Custom domains** → 添加域名；DNS 托管在 Cloudflare 时自动加 CNAME 并签发证书，否则在域名商处添加 CNAME 指向 `sprint-frame-review.pages.dev`。
8. **CSP 提醒**：若把 `VIDEO_URL` 换成外部域名，需同步在 `src/_headers` 的 `media-src` 中加入该域名；若更换 Supabase 自定义域名，需在 `connect-src` 中加入对应 `https://…` 与 `wss://…`。

> 备选：不用控制台时，可在已安装 Cloudflare GitHub App 的账号下用 API 创建同配置项目（`POST /accounts/<account_id>/pages/projects`，`source.type=github`，`build_config={build_command:"npm run build", destination_dir:"dist"}`，`deployment_configs.production.env_vars` 填上述变量），效果与上面 1–5 步一致。

---

## 7. 占位符与环境变量清单

| 占位符 | 出现位置 | 替换为 |
| --- | --- | --- |
| `<your-project-ref>` | `.env.example`、本文档示例 | Supabase 项目 Ref（Project URL 中 `https://` 与 `.supabase.co` 之间的字符串） |
| `<your-publishable-or-anon-key>` | `.env.example`、本文档示例 | Supabase Publishable key（`sb_publishable_…`）或 legacy anon key |
| `<github-user>` | §5 手动推送命令 | 你的 GitHub 用户名（本仓库为 `d18105675135-lab`） |
| `<account_id>` | §6 备选 API 说明 | Cloudflare 账户 ID（控制台 URL 或 API `/accounts` 返回） |

| 环境变量 | 必填 | 本地来源 | 线上来源 | 作用 |
| --- | --- | --- | --- | --- |
| `SUPABASE_URL` | 是 | `.env.local` | Pages 环境变量 | Supabase 项目 URL |
| `SUPABASE_ANON_KEY` | 是 | `.env.local` | Pages 环境变量 | 公开 Publishable / anon key（构建脚本检测到 service_role 会拒绝构建） |
| `NODE_VERSION` | 建议 | 不适用 | Pages 环境变量 | 固定 Node 22 |
| `NOTES_TABLE` | 否 | `.env.local` | Pages 环境变量 | 批注表名，默认 `sprint_frame_notes` |
| `VIDEO_URL` | 否 | `.env.local` | Pages 环境变量 | 在线视频地址，默认 `./media/source-1080p.mp4` |

---

## 8. 上线验证

把下面命令中的 `https://sprint-frame-review.pages.dev` 换成你的实际域名：

```bash
# 1) 首页与安全响应头（应看到 200、content-security-policy、x-content-type-options）
curl -sSI https://sprint-frame-review.pages.dev/ | grep -iE "HTTP/|content-security-policy|content-type|x-content-type|referrer-policy"

# 2) 运行时配置已注入（supabaseUrl / supabaseAnonKey 非 null，且不含 service_role）
curl -sS https://sprint-frame-review.pages.dev/config.js

# 3) 代理视频可访问且支持 Range（应返回 206 与 content-range: bytes 0-99/4913784）
curl -sS -r 0-99 -o /dev/null -w "status=%{http_code} range=%header{content-range}\n" \
  https://sprint-frame-review.pages.dev/media/source-1080p.mp4

# 3b) 事件帧图片与 photos.js 可访问（应返回 200）
curl -sSI https://sprint-frame-review.pages.dev/media/frame_391.jpg | head -1
curl -sS  https://sprint-frame-review.pages.dev/photos.js | head -3

# 4) Supabase 匿名读（应返回 200 与 JSON 数组）
curl -sS "https://<your-project-ref>.supabase.co/rest/v1/sprint_frame_notes?select=id,frame_index,author,content,created_at&order=created_at.desc&limit=3" \
  -H "apikey: <your-publishable-or-anon-key>" -w "\nHTTP %{http_code}\n"

# 5) Supabase 匿名改/删应被拒绝（应返回 401 permission denied）
curl -sS -X PATCH "https://<your-project-ref>.supabase.co/rest/v1/sprint_frame_notes?id=gt.0" \
  -H "apikey: <your-publishable-or-anon-key>" -H "Content-Type: application/json" -d '{"content":"x"}' -w "\nHTTP %{http_code}\n"
```

**2026-12-19 上线实测记录（Chrome 无头模式 + curl，针对 https://sprint-frame-review.pages.dev）**

- 首页 `200`，643,561 字节；响应头含 `content-security-policy`、`x-content-type-options: nosniff`、`x-frame-options: DENY`、`referrer-policy`。
- `config.js` 返回注入后的 `supabaseUrl` / `supabaseAnonKey` / `notesTable` / `videoUrl`（`Cache-Control: no-store`）。
- `media/source-1080p.mp4` 返回 `200`，4,913,784 字节（4.69 MiB）；`media/frame_391.jpg`、`photos.js` 均 `200`。
- 页面自动加载视频并以 Blob URL 播放：F391 定位 `currentTime = 3.2621`、`buffered = [0, 7]`、`seekable` 完整；连按两次「下一帧」→ F393 `3.2788`；点击事件 F426 → `3.5542`；← 键回到 F392。
- 云端批注状态「已连接」，写入 Supabase 成功并立即回显，刷新后仍在；随后已在 SQL Editor 清理测试批注，表当前为空。
- 关键帧报告页签渲染 2 页、6 张关键帧图；全程无控制台报错、无失败请求。
- GitHub `main` 指向 `7fafb3f`，Cloudflare Pages 最近一次生产部署（同一 commit）状态 `success`。

**浏览器验证清单**

- [ ] 打开首页：标题「弹力绳抗阻起跑 · 逐帧判读」，底部显示「已载入1080p 代理视频 · 840 帧 · 全程本地播放」，视频可播放、可拖动。
- [ ] 首次打开时状态栏短暂显示「正在加载视频…」（fetch 4.69 MiB 代理视频为 Blob），随后变为「已载入1080p 代理视频 · 840 帧 · 全程本地播放」，画面自动定位到 F391「第一步触地」。
- [ ] 逐帧按钮、← → 键、帧号输入 391 → 画面与叠加层同步切换到「第一步触地」，时间显示 `3.258 s`，左/右胫骨角 `−67.9° / −54.5°`、躯干角 `33.7°`、GCT `258.3 ms`。
- [ ] 5 个叠加层开关（骨骼 / 胫骨角 / 参考线 / 触离地 / 弹力绳）逐个开关有效；倍速 0.125×–1×、全屏正常。
- [ ] 右侧「云端批注」状态「已连接」；写一条批注保存后立即出现在本帧列表；刷新页面后仍存在；切换帧后列表只显示该帧批注。
- [ ] 事件帧批注自动带 `TD · 右腿` 等标签，非事件帧显示 `逐帧 · F<帧号>`。
- [ ] 新开无痕窗口访问：能看到刚才的批注（公开可读），并能继续新增。
- [ ] 「关键帧报告」页签：2 页报告、6 张带标注关键帧、胫骨角曲线图、GCT 对比条；点击关键帧跳回逐帧视图；「打印报告 / 存为 PDF」正常。
- [ ] 点击「选择原片」选择本地 4K `source.MOV`（Safari 或支持 HEVC 的 Chrome）：状态变为「已载入原片 · 840 帧 · 全程本地播放」，4K 逐帧定位与原页面一致。
- [ ] 在未配置 Supabase 的环境（如删除环境变量后本地构建）打开页面：原判读功能正常，批注区显示「云端未配置」，不报错阻断。
- [ ] 上线自检后清理测试批注（在 Supabase SQL Editor 以 postgres 身份执行）：
      `delete from public.sprint_frame_notes where author in ('部署自检', '自检员');`

---

## 9. 常见问题排查

| 现象 | 原因与处理 |
| --- | --- |
| 页面显示「云端未配置」 | 环境变量未注入或未重新部署。核对 Pages 环境变量名拼写；修改后必须 Retry deployment 或再 push。本地检查 `.env.local` 后重新 `npm run dev`。 |
| 批注区显示「读取批注失败：relation … does not exist」 | 未执行 `supabase/schema.sql`，或 `NOTES_TABLE` 写错。在 SQL Editor 执行脚本。 |
| 保存时报 `row-level security policy` / `permission denied` | `schema.sql` 的 `revoke/grant` 与策略未完整执行；整段重跑一次即可（幂等）。 |
| 构建日志出现 `[build] 拒绝构建：检测到 service_role / secret key` | 误填了 `service_role` / `sb_secret_…`。换成 Publishable key 或 anon key。 |
| 构建失败：`视频 … 超过 Cloudflare Pages 单文件 25 MiB 上限` | 替换了更大的视频文件。重新按 §2.3 生成 < 25 MiB 的代理视频。 |
| 线上视频停在第一帧、点逐帧后画面不跳 | 说明 `fetch(videoUrl)` 失败后回退到了直连模式，而 Cloudflare Pages 直连不返回 `Accept-Ranges`，浏览器无法 seek。检查 `/media/source-1080p.mp4` 是否 200、`_headers` 的 `connect-src` 是否包含 `'self'`；本地 `npm run serve` 支持 206，可直接验证页面逻辑本身。 |
| 页面能打开但视频黑屏/报「原片未载入」 | `dist/media/source-1080p.mp4` 未进入构建产物（确认在 `src/media/` 下且未被 `.gitignore` 忽略）；或本地服务器不支持 Range（用 `npm run serve`）。 |
| 4K 原片点「选择原片」无法播放 | 浏览器不支持 HEVC 10-bit：改用 Safari，或继续使用 1080p 代理片。 |
| 视频画幅校验失败提示 | 上传的视频不是 3840×2160 或 1920×1080，或时长偏离 7.000 s 超过 0.02 s。 |
| `npm run build` 报 Node 版本/语法错误 | Node < 20；在 Pages 环境变量设置 `NODE_VERSION=22`。 |
| 推送后 Pages 没有自动部署 | 检查 Pages 项目 Production branch 是否为 `main`；或查看 Deployments 里最新构建日志。 |
| 修改环境变量后线上仍是旧配置 | Pages 不会自动重构建，需手动 Retry deployment；`/config.js` 已 `no-store`。 |
| 超过 1 周没访问后批注报错 | Supabase 免费项目闲置暂停，控制台 Restore project 即可恢复。 |

---

## 10. 安全、成本与已知限制

1. **密钥边界**：前端只持有 Publishable / anon key，这是设计上可公开的密钥；所有权限由 RLS 与表级授权约束。`service_role` / secret key 永远不进前端、不进仓库、不进 Pages 环境变量。
2. **匿名写入滥用**：当前任何访客都可新增批注（无登录、无验证码）。公开运营前建议二选一：① Cloudflare Turnstile + Pages Function 代理写入；② Supabase Edge Function 里做频率限制（如按 IP 每 10 秒 1 条）并吊销前端直接 INSERT 权限。当前表约束已把单条限制在 280 字、帧号 0–839，且不可改/删。
3. **XSS**：批注以 `textContent` 渲染，不解析 HTML；CSP 禁止外域脚本与对象嵌入。
4. **CSP 取舍**：原页面主脚本为内联 `<script>`，故 `script-src` 含 `'unsafe-inline'`；如需更严格可改为对主脚本计算 SHA-256 哈希列入 `script-src`（代价是每次改主脚本都要更新 `_headers`）。
5. **视频**：线上托管的是 1080p/120fps 代理（4.69 MiB）；4K 原片 93.6 MB 不随仓库分发，访客可在本地通过「选择原片」载入。代理片第 0 帧为第 1 帧克隆，用于对齐分析帧号。Cloudflare Pages 的 Range 支持不稳定，页面通过 `fetch → Blob URL` 加载视频以获得完整 seek 能力（见 §2.2 补丁 #10），首次播放需等待整段 4.69 MiB 下载完成。
6. **免费额度**：Pages 每月 500 次构建——把实验放到分支走预览部署；Supabase 数据库 500 MB、出站 5 GB/月——批注表远低于上限；GitHub 单文件 < 100 MB——仓库最大文件为 `src/media/source-1080p.mp4`（4.69 MiB）。
7. **数据清理**：匿名访客不能删批注；需要删除时在 Supabase SQL Editor 以 postgres 身份执行 `delete from public.sprint_frame_notes where id = …;`。

---

## 11. 可扩展方向

- **Realtime 实时批注**：`alter publication supabase_realtime add table public.sprint_frame_notes;` 后在 `cloud.js` 订阅 `postgres_changes`（CSP 已允许 `wss://*.supabase.co`）。
- **批注时间轴标记**：在进度条 `#rail` 上为有批注的帧加小圆点，点击跳转。
- **管理员审核**：Supabase Edge Function 使用 `service_role` 做删除/隐藏，前端不持有高权限 key。
- **导出报告含批注**：在 `initReport()` 生成报告时按事件帧插入批注列表。
- **多项目/多视频**：表加 `clip_id` 列，`NOTES_TABLE`/`VIDEO_URL` 已支持通过环境变量切换。
