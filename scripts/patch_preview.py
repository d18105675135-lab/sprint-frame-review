#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把原始 preview.html（弹力绳抗阻起跑 · 逐帧判读）打上最小补丁，生成 src/index.html。

用法：
    python3 scripts/patch_preview.py <原始 preview.html 路径> src/index.html

补丁共 11 处（每处都在下方 rep() 中精确断言只匹配一次，原文不符会直接报错）：
  0. 把内嵌的 #pictures base64 图片导出为 media/frame_*.jpg + photos.js（减小 index.html、便于缓存）
  1. </style> 前追加「云端批注」样式与 favicon 链接
  2. 右侧面板 #reading 之后插入「云端批注」区块
  3. 底部说明增加 1080p 代理视频提示
  4. 主脚本前加载 ./config.js 与 ./vendor/supabase.js
  5. paint() 末尾派发 framechange 事件，供 cloud.js 刷新本帧批注
  6. 区分 4K 原片（legacy 时间补偿）与 1080p 代理片（均匀 120 fps 时间轴）
  7. onloadedmetadata 同时接受 3840×2160 与 1920×1080，视频地址改读 __APP_CONFIG__.videoUrl
  8. 主脚本后加载 ./cloud.js
  9. 主脚本内 photos 改读 window.__PHOTOS__（由 photos.js 提供）
 10. 抽出 targetTime(i) 并在 progress 事件里兜底重试 seek：Cloudflare Pages 可能以 200 全量返回视频、
     初始 seek 被浏览器钳制到 0，待数据可寻址后自动跳到当前帧
"""
import base64
import json
import os
import re
import sys

CSS = """
/* ── 云端批注（Supabase） ── */
.cloud{margin-top:16px;padding-top:14px;border-top:1px solid #d6e0e2}
.cloud .hrow{gap:8px}
.cloud .hrow h2{font-size:15px}
.cloud .hrow .chip{margin-left:auto;white-space:nowrap;max-width:170px;overflow:hidden;text-overflow:ellipsis}
.cloud .chip[data-state="error"]{color:#9a3d12;background:#ffecdf}
.cloud .chip[data-state="off"]{color:#526a78;background:#eef2f3}
.cloud-list{margin:10px 0 8px;max-height:164px;overflow:auto;border:1px solid #e0e7e8;border-radius:5px;background:#f8fbfb}
.cloud-empty{margin:0;padding:12px 10px;color:#6b818d;font-size:12px}
.cloud-item{padding:8px 10px;border-bottom:1px solid #e6edee;font-size:13px;line-height:1.65}
.cloud-item:last-child{border-bottom:0}
.cloud-item .meta-row{display:flex;gap:8px;align-items:baseline;color:#526a78;font-size:11px;margin-bottom:2px}
.cloud-item .meta-row b{color:#005851;font-weight:600;font-size:12px}
.cloud-item .meta-row time{margin-left:auto;white-space:nowrap}
.cloud-item p{margin:0;color:#1f3a48;white-space:pre-wrap;overflow-wrap:anywhere}
.cloud-form{display:grid;gap:7px}
.cloud-form input,.cloud-form textarea{width:100%;border:1px solid #cfdadd;border-radius:5px;padding:7px 9px;background:#fff;font:inherit;font-size:13px;line-height:1.5;resize:vertical}
.cloud-form textarea{min-height:54px}
.cloud-form input:focus,.cloud-form textarea:focus{outline:2px solid #007d76;outline-offset:-1px;border-color:transparent}
.cloud-actions{display:flex;align-items:center;gap:10px}
.cloud-actions .muted{font-size:12px;font-variant-numeric:tabular-nums}
.cloud-actions button{margin-left:auto;padding:6px 12px;font-size:13px}
.cloud-actions button:disabled{opacity:.45}
.cloud-tip{margin:8px 0 0;font-size:12px;color:#6b818d;line-height:1.6}
.proxy-note{margin:8px 0 0;font-size:12px;line-height:1.6}
"""

CLOUD_HTML = """<div class="desc" id="reading"></div>
<section class="cloud" id="cloud" aria-label="云端批注">
  <div class="hrow"><h2>云端批注</h2><span class="chip" id="cloud-state" data-state="loading">连接中…</span></div>
  <div class="cloud-list" id="cloud-list" aria-live="polite"></div>
  <form class="cloud-form" id="cloud-form" autocomplete="off">
    <input id="cloud-author" type="text" maxlength="24" placeholder="署名（≤24 字，留空记为匿名教练）" aria-label="署名">
    <textarea id="cloud-content" rows="2" maxlength="280" required placeholder="记录这一帧的判读（≤280 字）" aria-label="批注内容"></textarea>
    <div class="cloud-actions"><span class="muted" id="cloud-count">0 / 280</span><button type="submit" id="cloud-save" class="solid" disabled>保存到云端</button></div>
  </form>
  <p class="cloud-tip" id="cloud-tip">批注保存在 Supabase 公共表，所有访客可见；仅可新增，不能修改或删除。</p>
</section>"""


def externalize_pictures(s: str, out_dir: str) -> str:
    """把 <script id="pictures"> 里的 base64 JPEG 导出为独立文件，并生成 photos.js。"""
    m = re.search(r'<script id="pictures" type="application/json">(.*?)</script>\s*', s, re.S)
    assert m, "pictures block not found"
    pics = json.loads(m.group(1))
    media_dir = os.path.join(out_dir, "media")
    os.makedirs(media_dir, exist_ok=True)
    photos = {}
    for key, val in pics.items():
        prefix, b64 = val.split(",", 1)
        ext = "jpg" if "jpeg" in prefix else "png"
        fname = "frame_%03d.%s" % (int(key), ext)
        with open(os.path.join(media_dir, fname), "wb") as f:
            f.write(base64.b64decode(b64))
        photos[str(int(key))] = "./media/" + fname
    with open(os.path.join(out_dir, "photos.js"), "w", encoding="utf-8") as f:
        f.write("/* 由 scripts/patch_preview.py 从原始 preview.html 的 #pictures 数据块导出；事件帧图片见 media/frame_*.jpg */\n")
        f.write("window.__PHOTOS__ = " + json.dumps(photos, ensure_ascii=False, indent=2) + ";\n")
    return s[:m.start()] + s[m.end():]


def patch(s: str, out_dir: str) -> str:
    s = externalize_pictures(s, out_dir)

    def rep(old, new, count=1):
        nonlocal s
        n = s.count(old)
        assert n == count, f"expected {count} occurrence(s), got {n}: {old[:80]!r}"
        s = s.replace(old, new)

    # 1. 样式 + favicon
    rep("</style></head>", CSS + '</style><link rel="icon" type="image/svg+xml" href="./favicon.svg"></head>')

    # 2. 云端批注区块
    rep('<div class="desc" id="reading"></div>', CLOUD_HTML)

    # 3. 底部说明：注明代理视频
    rep('<span id="status">正在加载 source.MOV</span><span class="push">向左起跑 · 踝在膝后为负值 · 未可靠识别处留空</span></div>',
        '<span id="status">正在加载视频…</span><span class="push">向左起跑 · 踝在膝后为负值 · 未可靠识别处留空</span></div>\n'
        '<p class="proxy-note muted">在线播放为 1080p / 120 fps 代理视频（与原判读叠加层同为 1920×1080 坐标系）；如需 4K 原片，请点「选择原片」在本地载入 source.MOV。</p>')

    # 4. 主脚本前加载 config.js 与 supabase-js
    rep("<script>\n/* 复盘报告和导出共用一套数据。",
        '<script src="./photos.js"></script>\n<script src="./config.js"></script>\n<script src="./vendor/supabase.js"></script>\n<script>\n/* 复盘报告和导出共用一套数据。')

    # 5. 帧切换事件
    rep(" overlay($('film'),n);\n}",
        " overlay($('film'),n);\n window.dispatchEvent(new CustomEvent('framechange',{detail:n}));\n}")

    # 6. 时间定位：4K 原片沿用 Chromium 偏移补偿；1080p 代理片为均匀 120 fps
    rep("let chromium=/Chrome\\/|Chromium\\//.test(navigator.userAgent)&&!/CriOS/.test(navigator.userAgent);",
        "let chromium=/Chrome\\/|Chromium\\//.test(navigator.userAgent)&&!/CriOS/.test(navigator.userAgent);\n"
        "let legacy=false; // 仅当 Chromium 播放 4K 原片时沿用其时间偏移补偿")
    rep("function byTime(t){",
        "function targetTime(i){return legacy?Math.max(0,((D.pts[i]+(D.pts[i+1]??16800))/2-D.pts[1])/2400):(D.pts[i]+(D.pts[i+1]??16800))/4800}\nfunction byTime(t){")
    rep(" const t=chromium?Math.max(0,((D.pts[i]+(D.pts[i+1]??16800))/2-D.pts[1])/2400):(D.pts[i]+(D.pts[i+1]??16800))/4800;",
        " const t=targetTime(i);")
    rep("function byTime(t){let a=0,b=840,u=Math.round(t*2400)+(chromium?D.pts[1]:0);",
        "function byTime(t){let a=0,b=840,u=Math.round(t*2400)+(legacy?D.pts[1]:0);")

    # 7. 视频校验与地址
    rep(" if(v.videoWidth!==3840||v.videoHeight!==2160||Math.abs(v.duration-7)>.02){ready=false;setError('画幅或时长与分析记录不匹配，请选择原始的 7 秒 4K 文件。');return}\n"
        " ready=true;setError('');$('status').textContent='已载入原片　·　840 帧　·　全程本地播放';seek(current);",
        " const is4K=v.videoWidth===3840&&v.videoHeight===2160,isProxy=v.videoWidth===1920&&v.videoHeight===1080;\n"
        " if(!(is4K||isProxy)||Math.abs(v.duration-7)>.02){ready=false;setError('画幅或时长与分析记录不匹配，请选择原始的 7 秒 4K 文件（或 1080p 代理视频）。');return}\n"
        " legacy=chromium&&is4K;ready=true;setError('');$('status').textContent='已载入'+(is4K?'原片':'1080p 代理视频')+'　·　840 帧　·　全程本地播放';seek(current);")
    rep("if(!ready&&!photos[i]){setError('原片未载入。请选择同目录下的 source.MOV，或先查看六张事件图。');return}",
        "if(!ready&&!photos[i]){setError('原片未载入。请选择同目录下的 source.MOV（或 1080p 代理视频），或先查看六张事件图。');return}")
    rep("v.onerror=()=>{ready=false;pause();$('status').textContent='原片未载入';setError('请点「选择原片」载入 source.MOV。若浏览器不支持 HEVC，请改用 Safari。');",
        "v.onerror=()=>{ready=false;pause();$('status').textContent='原片未载入';setError('请点「选择原片」载入 source.MOV（或 1080p 代理视频）。若浏览器不支持 HEVC，请改用 Safari。');")
    rep("seek(391);v.src=D.source;",
        "seek(391);v.src=(window.__APP_CONFIG__&&window.__APP_CONFIG__.videoUrl)||D.source;")

    # 8. 主脚本后加载 cloud.js
    rep("</script></body></html>", '</script>\n<script src="./cloud.js"></script>\n</body></html>')

    # 9. photos 改读 photos.js（事件图已外置为 media/frame_*.jpg）
    rep("photos=JSON.parse($('pictures').textContent)", "photos=window.__PHOTOS__||{}")

    # 10. 进度事件兜底：视频数据可寻址后自动跳到当前帧
    rep("v.onended=()=>{pause();paint(839)};",
        "v.addEventListener('progress',()=>{if(!ready||v.seeking)return;const want=targetTime(current);if(Math.abs(v.currentTime-want)>.05)v.currentTime=want});\n"
        "v.onended=()=>{pause();paint(839)};")
    return s


def main():
    if len(sys.argv) != 3:
        print("usage: python3 scripts/patch_preview.py <preview.html> <output index.html>")
        sys.exit(2)
    src, dst = sys.argv[1], sys.argv[2]
    with open(src, encoding="utf-8") as f:
        original = f.read()
    out = patch(original, os.path.dirname(os.path.abspath(dst)))
    with open(dst, "w", encoding="utf-8") as f:
        f.write(out)
    print(f"written {dst} ({len(out)} chars)")


if __name__ == "__main__":
    main()
