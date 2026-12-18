#!/usr/bin/env node
/*
 * 构建脚本：把 src/ 原样复制到 dist/，并根据环境变量生成 dist/config.js。
 * 环境变量来源：进程环境（Cloudflare Pages 环境变量）优先，其次项目根目录 .env.local（本地开发）。
 * 不依赖任何第三方包，Node >= 20 即可运行。
 */
import { cp, mkdir, readFile, rm, writeFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = path.join(root, 'src');
const distDir = path.join(root, 'dist');
const PAGE_LIMIT_BYTES = 25 * 1024 * 1024; // Cloudflare Pages 单文件上限 25 MiB

// ── 1. 读取 .env.local（若存在），进程环境变量优先 ─────────────────────
const fileEnv = {};
const envFile = path.join(root, '.env.local');
if (existsSync(envFile)) {
  const raw = await readFile(envFile, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    let value = m[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    fileEnv[m[1]] = value;
  }
}
const env = { ...fileEnv, ...process.env };

const supabaseUrl = (env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
const supabaseAnonKey = (env.SUPABASE_ANON_KEY || '').trim();
const notesTable = (env.NOTES_TABLE || 'sprint_frame_notes').trim();
const videoUrl = (env.VIDEO_URL || './media/source-1080p.mp4').trim();

// ── 2. 安全校验：前端只能拿公开 key ──────────────────────────────────
function jwtRole(token) {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).role || null;
  } catch {
    return null;
  }
}
if (/^sb_secret_/.test(supabaseAnonKey) || jwtRole(supabaseAnonKey) === 'service_role') {
  console.error('[build] 拒绝构建：检测到 service_role / secret key。前端只能使用 Publishable key 或 legacy anon key。');
  process.exit(1);
}
if (supabaseUrl && !/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(supabaseUrl)) {
  console.warn('[build] 警告：SUPABASE_URL 应形如 https://<project-ref>.supabase.co，当前值可能无法连接。');
}

// ── 3. 复制静态资源并生成 config.js ──────────────────────────────────
await rm(distDir, { recursive: true, force: true });
await mkdir(distDir, { recursive: true });
await cp(srcDir, distDir, { recursive: true });

const config = {
  supabaseUrl: supabaseUrl || null,
  supabaseAnonKey: supabaseAnonKey || null,
  notesTable,
  videoUrl
};
await writeFile(
  path.join(distDir, 'config.js'),
  '/* 由 scripts/build.mjs 依据环境变量自动生成，请勿手动修改；改环境变量后重新构建即可。 */\n' +
  'window.__APP_CONFIG__ = ' + JSON.stringify(config, null, 2) + ';\n',
  'utf8'
);

// ── 4. 产物自检 ──────────────────────────────────────────────────────
const required = ['index.html', 'cloud.js', 'config.js', 'vendor/supabase.js', '_headers'];
for (const rel of required) {
  if (!existsSync(path.join(distDir, rel))) {
    console.error(`[build] 缺少必要文件：src/${rel}`);
    process.exit(1);
  }
}
const mediaRel = videoUrl.replace(/^\.?\//, '');
if (!/^https?:\/\//i.test(videoUrl)) {
  const mediaPath = path.join(distDir, mediaRel);
  if (!existsSync(mediaPath)) {
    console.warn(`[build] 警告：未找到在线视频 src/${mediaRel}，页面仍可查看六张事件图，但无法播放整段视频。`);
  } else {
    const { size } = await stat(mediaPath);
    if (size > PAGE_LIMIT_BYTES) {
      console.error(`[build] 视频 ${mediaRel} 为 ${(size / 1048576).toFixed(1)} MiB，超过 Cloudflare Pages 单文件 25 MiB 上限，请压缩后再部署。`);
      process.exit(1);
    }
    console.log(`[build] 在线视频：${mediaRel}（${(size / 1048576).toFixed(2)} MiB）`);
  }
}

const configured = Boolean(config.supabaseUrl && config.supabaseAnonKey);
console.log(`[build] dist/ 已生成 · Supabase：${configured ? '已配置（' + config.supabaseUrl + '）' : '未配置'}`);
if (!configured) {
  console.warn('[build] 未注入 SUPABASE_URL / SUPABASE_ANON_KEY：页面可正常判读，但云端批注不可用。');
  console.warn('        本地：cp .env.example .env.local 并填写；线上：Cloudflare Pages → Settings → Environment variables 配置后重新部署。');
}
