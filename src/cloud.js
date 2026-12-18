/*
 * 云端批注（Supabase）—— 在原有「逐帧判读」页面之上追加的渐进增强层。
 * 依赖：window.__APP_CONFIG__（由 scripts/build.mjs 生成）与 vendor/supabase.js（UMD 全局 supabase）。
 * 原页面所有功能不依赖本文件；未配置 Supabase 或网络失败时，本区块降级为「未配置 / 连接失败」，其余功能照常。
 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var cfg = window.__APP_CONFIG__ || {};
  var table = (cfg.notesTable || 'sprint_frame_notes').trim();
  var stateEl = $('cloud-state');
  var listEl = $('cloud-list');
  var formEl = $('cloud-form');
  var authorEl = $('cloud-author');
  var contentEl = $('cloud-content');
  var countEl = $('cloud-count');
  var saveEl = $('cloud-save');
  var tipEl = $('cloud-tip');

  if (!stateEl || !listEl || !formEl) return;

  var DEFAULT_TIP = tipEl ? tipEl.textContent : '';
  var DEFAULT_AUTHOR = '匿名教练';
  var MAX_CONTENT = 280;
  var MAX_AUTHOR = 24;
  var STORAGE_AUTHOR = 'sprint-review:author';

  // 事件帧 → 事件代码与侧别（与主脚本 tags 顺序一致）
  var EVENT_TAGS = ['Set', '出块', 'TD', 'TO', 'TD', 'TO'];
  var eventByFrame = {};
  try {
    var D = JSON.parse($('measurements').textContent);
    (D.anchors.events || []).forEach(function (e, i) {
      eventByFrame[e.frame_index] = { code: EVENT_TAGS[i] || 'general', side: e.side || 'both' };
    });
  } catch (err) { /* 读不到测量数据时批注仍可用，事件字段保持默认 */ }

  var client = null;
  var notes = [];        // 按 created_at 倒序缓存（最多 500 条）
  var frame = (typeof current === 'number') ? current : 391;
  var busy = false;
  var flashTimer = 0;

  function setState(text, kind) {
    stateEl.textContent = text;
    stateEl.dataset.state = kind || '';
    stateEl.title = text;
  }

  function flash(message, isError) {
    if (!tipEl) return;
    window.clearTimeout(flashTimer);
    tipEl.textContent = message;
    tipEl.style.color = isError ? '#9a3d12' : '#006d67';
    flashTimer = window.setTimeout(function () {
      tipEl.textContent = DEFAULT_TIP;
      tipEl.style.color = '';
    }, 3200);
  }

  function pad(n) { return n < 10 ? '0' + n : '' + n; }

  function formatTime(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function sideLabel(side) {
    return side === 'left' ? '左腿' : side === 'right' ? '右腿' : '双腿';
  }

  function renderList() {
    listEl.textContent = '';
    var rows = notes.filter(function (n) { return n.frame_index === frame; });
    if (!rows.length) {
      var empty = document.createElement('p');
      empty.className = 'cloud-empty';
      empty.textContent = '本帧暂无批注，来写第一条。';
      listEl.appendChild(empty);
      return;
    }
    rows.forEach(function (n) {
      var item = document.createElement('div');
      item.className = 'cloud-item';

      var meta = document.createElement('div');
      meta.className = 'meta-row';
      var who = document.createElement('b');
      who.textContent = n.author || DEFAULT_AUTHOR;
      var tag = document.createElement('span');
      tag.textContent = n.event_code && n.event_code !== 'general'
        ? n.event_code + ' · ' + sideLabel(n.side)
        : '逐帧 · F' + n.frame_index;
      var time = document.createElement('time');
      time.dateTime = n.created_at || '';
      time.textContent = formatTime(n.created_at);
      meta.appendChild(who);
      meta.appendChild(tag);
      meta.appendChild(time);

      var body = document.createElement('p');
      body.textContent = n.content;

      item.appendChild(meta);
      item.appendChild(body);
      listEl.appendChild(item);
    });
  }

  function updateCount() {
    countEl.textContent = contentEl.value.length + ' / ' + MAX_CONTENT;
  }

  function setBusy(on) {
    busy = on;
    saveEl.disabled = on || !client;
    saveEl.textContent = on ? '保存中…' : '保存到云端';
  }

  function describeError(error) {
    var msg = (error && (error.message || error.error_description || error.hint)) || String(error);
    if (/does not exist|schema cache|PGRST205|42P01/i.test(msg)) return '数据表 ' + table + ' 不存在：请先在 Supabase SQL Editor 执行 supabase/schema.sql';
    if (/row-level security|permission denied|42501/i.test(msg)) return '数据库权限拒绝：请确认已执行 supabase/schema.sql 的授权与 RLS 策略';
    if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) return '网络不可达：请检查 SUPABASE_URL 或网络';
    return msg;
  }

  function disable(reason) {
    client = null;
    setState('云端未配置', 'off');
    saveEl.disabled = true;
    saveEl.textContent = '保存到云端';
    listEl.textContent = '';
    var p = document.createElement('p');
    p.className = 'cloud-empty';
    p.textContent = reason;
    listEl.appendChild(p);
  }

  // ── 初始化 ──────────────────────────────────────────────────────────
  if (!cfg.supabaseUrl || !cfg.supabaseAnonKey) {
    disable('未注入 SUPABASE_URL / SUPABASE_ANON_KEY。本地请写入 .env.local 后重新 npm run dev；线上请在 Cloudflare Pages 环境变量中配置后重新部署。');
    return;
  }
  if (!window.supabase || typeof window.supabase.createClient !== 'function') {
    disable('supabase-js 未加载：请确认 src/vendor/supabase.js 已随构建复制到 dist/vendor/。');
    return;
  }

  try {
    client = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });
  } catch (err) {
    disable('Supabase 客户端初始化失败：' + describeError(err));
    setState('连接失败', 'error');
    return;
  }

  // 记住署名（仅本地浏览器）
  try {
    var savedAuthor = window.localStorage.getItem(STORAGE_AUTHOR);
    if (savedAuthor) authorEl.value = savedAuthor;
  } catch (err) { /* 隐私模式下 localStorage 不可用，忽略 */ }

  contentEl.addEventListener('input', updateCount);
  contentEl.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      if (typeof formEl.requestSubmit === 'function') formEl.requestSubmit();
    }
  });

  window.addEventListener('framechange', function (e) {
    frame = e.detail;
    renderList();
  });

  formEl.addEventListener('submit', function (e) {
    e.preventDefault();
    if (!client || busy) return;
    var content = contentEl.value.trim();
    var author = authorEl.value.trim();
    if (!content) { contentEl.focus(); return; }
    if (content.length > MAX_CONTENT) { flash('批注最多 ' + MAX_CONTENT + ' 字', true); return; }
    if (author.length > MAX_AUTHOR) { flash('署名最多 ' + MAX_AUTHOR + ' 字', true); return; }

    var payload = { frame_index: frame, content: content };
    if (author) payload.author = author;
    var ev = eventByFrame[frame];
    if (ev) { payload.event_code = ev.code; payload.side = ev.side; }

    setBusy(true);
    client.from(table)
      .insert(payload)
      .select('id,frame_index,event_code,side,author,content,created_at')
      .single()
      .then(function (res) {
        if (res.error) throw res.error;
        notes.unshift(res.data);
        contentEl.value = '';
        updateCount();
        if (author) { try { window.localStorage.setItem(STORAGE_AUTHOR, author); } catch (err2) { /* ignore */ } }
        renderList();
        flash('已保存到云端 · 所有访客可见');
        setState('已连接', 'ok');
        setBusy(false);
      })
      .catch(function (error) {
        setBusy(false);
        flash('保存失败：' + describeError(error), true);
      });
  });

  function loadAll() {
    setState('连接中…', 'loading');
    client.from(table)
      .select('id,frame_index,event_code,side,author,content,created_at')
      .order('created_at', { ascending: false })
      .limit(500)
      .then(function (res) {
        if (res.error) throw res.error;
        notes = res.data || [];
        setState('已连接', 'ok');
        saveEl.disabled = false;
        renderList();
      })
      .catch(function (error) {
        notes = [];
        setState('连接失败', 'error');
        listEl.textContent = '';
        var p = document.createElement('p');
        p.className = 'cloud-empty';
        p.textContent = '读取批注失败：' + describeError(error);
        listEl.appendChild(p);
        saveEl.disabled = true;
        flash('云端连接失败：' + describeError(error), true);
      });
  }

  updateCount();
  renderList();
  loadAll();
})();
