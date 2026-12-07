// ==UserScript==
// @name         四万分之一 · 一键开卡助手
// @namespace    https://ani.linxy.dev/
// @version      1.0.0
// @description  勾选卡包一键开 / 全开，自动跳过撕包动画，支持存档读取、导出、导入、备份。
// @author       local
// @match        https://ani.linxy.dev/*
// @match        http://ani.linxy.dev/*
// @run-at       document-start
// @grant        none
// @noframes
// ==/UserScript==

/*
 * 用法：装好后打开 https://ani.linxy.dev/ ，右下角会出现 ⚡ 按钮。
 * 源码就是本文件，全部逻辑可读；只操作页面按钮和 localStorage 里的存档。
 */

/* ============================================================================
 * 四万分之一 · 一键开卡助手
 * ani.linxy.dev 本地存档辅助工具：卡包勾选 / 一键全开 / 自动跳过动画 /
 * 存档读取、导出、导入、备份。
 *
 * 这个文件同时用于：
 *   1) 油猴脚本（ani-helper.user.js，document-start 注入，可加速动画）
 *   2) 书签小工具（由 build.mjs 压缩成 javascript: 链接，页面加载后注入）
 * ========================================================================== */
(function () {
  'use strict';

  if (window.__ANI_HELPER__) return;
  window.__ANI_HELPER__ = true;

  var VERSION = '1.0.0';
  var STORE = 'anime-archive-1';       // 游戏存档 localStorage 键（game.js 内 STORE）
  var PREF_KEY = 'ani-helper.prefs';
  var SEL_KEY = 'ani-helper.selected';
  var BACKUP_KEY = 'ani-helper.backup';

  /* ------------------------------------------------------------------ *
   * 0. 工具
   * ------------------------------------------------------------------ */
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function readJSON(k, d) { try { var s = lsGet(k); return s ? JSON.parse(s) : d; } catch (e) { return d; } }

  var storedPrefs = readJSON(PREF_KEY, {}) || {};
  var prefs = {
    fast: storedPrefs.fast !== false,
    autoLevel: storedPrefs.autoLevel !== false,
    mute: storedPrefs.mute !== false,
    limit: Math.max(0, Number(storedPrefs.limit) || 0)
  };
  function savePrefs() { lsSet(PREF_KEY, JSON.stringify(prefs)); }

  /* ------------------------------------------------------------------ *
   * 1. 闪电模式：在 game.js 之前把「减少动画」媒体查询改成 true
   *    game.js 会用 motion.matches 缩短撕包/换包/十连动画，
   *    只能在本脚本先于 game.js 执行时生效（油猴 document-start）。
   * ------------------------------------------------------------------ */
  var fastReady = false;
  var gameAlreadyLoaded = typeof window.ANIME !== 'undefined';
  if (prefs.fast && !gameAlreadyLoaded) {
    try {
      var origMatchMedia = window.matchMedia;
      if (typeof origMatchMedia === 'function') {
        window.matchMedia = function (q) {
          if (typeof q === 'string' && q.indexOf('prefers-reduced-motion') !== -1) {
            return {
              matches: true, media: q, onchange: null,
              addListener: function () {}, removeListener: function () {},
              addEventListener: function () {}, removeEventListener: function () {},
              dispatchEvent: function () { return false; }
            };
          }
          return origMatchMedia.call(window, q);
        };
        fastReady = true;
      }
    } catch (e) { /* 忽略 */ }
  }

  /* ------------------------------------------------------------------ *
   * 2. 存档读写
   * ------------------------------------------------------------------ */
  function readSave() {
    var raw = lsGet(STORE);
    if (!raw) return null;
    try {
      var s = JSON.parse(raw);
      return s && typeof s === 'object' ? s : null;
    } catch (e) { return null; }
  }

  function savePayload(data) {
    return { app: 'anime-gacha', kind: 'save', v: 1, exported: new Date().toISOString(), data: data };
  }

  function parseSaveText(text) {
    var obj;
    try { obj = JSON.parse(String(text).trim()); }
    catch (e) { throw new Error('不是有效的 JSON'); }
    if (obj && typeof obj === 'object' && obj.app && obj.app !== 'anime-gacha') {
      throw new Error('这是其他游戏的存档');
    }
    var data = (obj && obj.kind === 'save' && obj.data) ? obj.data : obj;
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('存档格式不对');
    if (!Array.isArray(data.keys) && !data.level && !data.packs) throw new Error('存档里没有卡片/等级/卡包');
    return data;
  }

  var KIND_NAMES = {
    base: '基础包', rare: '稀有包', gold: '黄金包', past: '前世回忆包', namesake: '同名之缘包',
    mega: '超大稀有包', superRare: '超稀有包'
  };

  // 只做最基本的有效性过滤：张数合法、作品包的作品还在池子里。
  // 其余交给游戏自己的托盘判断（选不中会跳过）。
  function packOk(key) {
    var parts = String(key).split(':');
    var kind = parts[0], cards = Number(parts[1]), extra = parts[2];
    if ([1, 3, 5, 10].indexOf(cards) < 0) return false;
    if (kind === 'work' || kind === 'workRare') {
      if (extra == null) return false;
      if (window.ANIME && window.ANIME.isWorkCandidate && !window.ANIME.isWorkCandidate(Number(extra))) return false;
    }
    return true;
  }

  function packMeta(key) {
    var parts = String(key).split(':');
    var kind = parts[0], cards = Number(parts[1]) || 1, extra = parts[2];
    var name = KIND_NAMES[kind] ||
      (window.ANIME && window.ANIME.packNames && window.ANIME.packNames[kind]) || kind;
    if (kind === 'work' || kind === 'workRare') {
      var title = '';
      try {
        title = window.ANIME && window.ANIME.workPackName ? window.ANIME.workPackName(Number(extra)) : '';
      } catch (e) { title = ''; }
      name = (kind === 'workRare' ? '稀有·' : '') + (title || '作品包');
    }
    return { key: key, kind: kind, cards: cards, name: name, namePack: kind === 'past' || kind === 'namesake' };
  }

  /* ------------------------------------------------------------------ *
   * 3. 运行状态
   * ------------------------------------------------------------------ */
  var state = {
    selected: new Set((readJSON(SEL_KEY, []) || []).filter(function (k) { return typeof k === 'string'; })),
    running: null,
    listSig: '',
    rowMap: new Map(),
    lastRender: 0,
    collapsed: true
  };

  var ui = {};

  /* ------------------------------------------------------------------ *
   * 4. 样式
   * ------------------------------------------------------------------ */
  var CSS = [
    ':host{all:initial}',
    '[hidden]{display:none!important}',
    '.root{position:fixed;left:0;top:0;width:0;height:0;z-index:2147483000;pointer-events:none;color:#f3edff;',
    ' font:13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Noto Sans CJK SC","Microsoft YaHei",sans-serif;',
    ' -webkit-text-size-adjust:100%;text-align:left}',
    '.root *{box-sizing:border-box}',
    '.root button{font:inherit;color:inherit;border:0;background:none;cursor:pointer;margin:0}',
    '.fab{position:fixed;right:12px;bottom:calc(92px + env(safe-area-inset-bottom,0px));width:54px;height:54px;border-radius:50%;',
    ' background:radial-gradient(circle at 32% 28%,#b79bff,#7b4dff 45%,#4a1ec9 100%);',
    ' box-shadow:0 10px 26px rgba(74,30,201,.55),inset 0 1px 0 rgba(255,255,255,.35);',
    ' display:flex;align-items:center;justify-content:center;font-size:22px;pointer-events:auto;z-index:3;transition:transform .16s}',
    '.fab:active{transform:scale(.94)}',
    '.fab .badge{position:absolute;right:-3px;top:-4px;min-width:20px;height:20px;padding:0 5px;border-radius:10px;',
    ' background:#ff5c8a;color:#fff;font-size:11px;line-height:17px;font-weight:700;font-style:normal;text-align:center;border:2px solid #1a1230}',
    '.fab[data-run="1"]{animation:fabPulse 1.4s ease-in-out infinite}',
    '@keyframes fabPulse{0%,100%{box-shadow:0 10px 26px rgba(74,30,201,.55),0 0 0 0 rgba(183,155,255,.5)}50%{box-shadow:0 10px 26px rgba(74,30,201,.55),0 0 0 12px rgba(183,155,255,0)}}',
    '.panel{position:fixed;right:12px;bottom:calc(92px + env(safe-area-inset-bottom,0px));width:min(372px,calc(100vw - 24px));',
    ' max-height:min(74vh,660px);display:flex;flex-direction:column;background:linear-gradient(180deg,#241a3f,#171028);',
    ' border:1px solid #4a3a78;border-radius:18px;box-shadow:0 24px 60px rgba(0,0,0,.6);overflow:hidden;pointer-events:auto}',
    '.hd{display:flex;align-items:center;gap:8px;padding:10px 12px;background:linear-gradient(90deg,rgba(123,77,255,.3),rgba(196,91,255,.1));',
    ' border-bottom:1px solid rgba(255,255,255,.07);flex:none}',
    '.hd .logo{width:26px;height:26px;border-radius:8px;background:linear-gradient(135deg,#7b4dff,#c45bff);display:flex;',
    ' align-items:center;justify-content:center;font-size:14px;flex:none}',
    '.hd .ttl{flex:1;min-width:0}',
    '.hd b{display:block;font-size:14px;letter-spacing:.02em}',
    '.hd small{display:block;font-size:11px;color:#b9abd8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.ic{width:28px;height:28px;border-radius:8px;background:rgba(255,255,255,.06);color:#d9cffb;display:flex;align-items:center;',
    ' justify-content:center;font-size:15px;flex:none}',
    '.ic:active{background:rgba(255,255,255,.16)}',
    '.body{padding:10px 12px;overflow:hidden;display:flex;flex-direction:column;gap:8px;min-height:0}',
    '.btns{display:grid;grid-template-columns:1fr 1fr auto;gap:6px}',
    '.btns button{height:36px;border-radius:10px;font-weight:700;font-size:13px;background:rgba(255,255,255,.07);',
    ' border:1px solid rgba(255,255,255,.1)}',
    '.btns .primary{background:linear-gradient(135deg,#7b4dff,#a45bff);border-color:transparent;box-shadow:0 6px 16px rgba(123,77,255,.35)}',
    '.btns .ghost{background:linear-gradient(135deg,#3a2a63,#4a2f80)}',
    '.btns .stop{color:#ff9fb8;background:rgba(255,92,138,.12);border-color:rgba(255,92,138,.35);padding:0 10px}',
    '.btns button:disabled{opacity:.4}',
    '.opts{display:flex;flex-wrap:wrap;gap:8px 10px;align-items:center;font-size:12px;color:#c9bde8}',
    '.chk{display:inline-flex;align-items:center;gap:4px}',
    '.chk input{accent-color:#8b5dff;width:14px;height:14px;margin:0}',
    '.lim{display:inline-flex;align-items:center;gap:4px;margin-left:auto}',
    '.lim input{width:54px;height:24px;border-radius:6px;border:1px solid rgba(255,255,255,.16);background:rgba(0,0,0,.28);',
    ' color:#fff;text-align:center;font-size:12px;padding:0 2px}',
    '.quick{display:flex;gap:5px;flex-wrap:wrap}',
    '.quick button{font-size:11px;padding:4px 8px;border-radius:999px;background:rgba(255,255,255,.06);',
    ' border:1px solid rgba(255,255,255,.1);color:#cfc3ee}',
    '.quick button:active{background:rgba(255,255,255,.16)}',
    '.prog{display:flex;align-items:center;gap:8px;font-size:11px;color:#b9abd8}',
    '.prog .bar{flex:1;height:6px;border-radius:3px;background:rgba(255,255,255,.09);overflow:hidden}',
    '.prog .bar i{display:block;height:100%;width:0;background:linear-gradient(90deg,#7b4dff,#ff7bd5);transition:width .25s}',
    '.list{max-height:196px;overflow:auto;overscroll-behavior:contain;display:flex;flex-direction:column;gap:2px;padding-right:2px}',
    '.list::-webkit-scrollbar{width:6px}',
    '.list::-webkit-scrollbar-thumb{background:rgba(255,255,255,.18);border-radius:3px}',
    '.row{display:flex;align-items:center;gap:6px;padding:5px 6px;border-radius:8px;background:rgba(255,255,255,.035);font-size:12px}',
    '.row:hover{background:rgba(255,255,255,.085)}',
    '.row input{accent-color:#8b5dff;width:15px;height:15px;margin:0;flex:none}',
    '.row .nm{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
    '.row .sz{font-style:normal;font-size:10px;padding:1px 5px;border-radius:5px;background:rgba(140,110,255,.25);color:#d6c8ff;flex:none}',
    '.row .cnt{font-weight:700;color:#ffd98a;flex:none;font-size:12px}',
    '.row.locked{opacity:.6}',
    '.empty{padding:14px 6px;text-align:center;color:#8f80b3;font-size:12px}',
    '.log{max-height:54px;overflow:auto;font-size:11px;line-height:1.5;color:#a99bc9;border-top:1px dashed rgba(255,255,255,.09);padding-top:6px;flex:none}',
    '.log div{white-space:pre-wrap;word-break:break-word}',
    '.log .hl{color:#ffd98a}',
    '.ft{display:flex;gap:6px;padding:8px 12px 10px;border-top:1px solid rgba(255,255,255,.07);background:rgba(0,0,0,.18);flex:none}',
    '.ft button{flex:1;height:30px;border-radius:8px;font-size:12px;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.1)}',
    '.ft button b{color:#ffd98a}',
    '.mini{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(96px + env(safe-area-inset-bottom,0px));display:flex;',
    ' align-items:center;gap:8px;padding:8px 10px 8px 14px;border-radius:999px;background:rgba(26,18,48,.96);border:1px solid #4a3a78;',
    ' box-shadow:0 12px 30px rgba(0,0,0,.5);pointer-events:auto;font-size:12px;z-index:3;white-space:nowrap}',
    '.mini .dot{width:8px;height:8px;border-radius:50%;background:#5ef2a0;box-shadow:0 0 10px #5ef2a0;animation:blink 1s infinite}',
    '@keyframes blink{50%{opacity:.35}}',
    '.mini button{height:24px;padding:0 9px;border-radius:999px;font-size:11px;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.12)}',
    '.mini .danger{color:#ff9fb8;background:rgba(255,92,138,.14)}',
    '.mask{position:fixed;inset:0;background:rgba(6,4,14,.66);backdrop-filter:blur(2px);pointer-events:auto;z-index:4}',
    '.dlg{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:min(440px,calc(100vw - 24px));max-height:84vh;',
    ' display:flex;flex-direction:column;gap:8px;padding:16px;border-radius:16px;background:linear-gradient(180deg,#251b40,#171028);',
    ' border:1px solid #4a3a78;box-shadow:0 30px 80px rgba(0,0,0,.7);pointer-events:auto;z-index:5}',
    '.dlg h3{font-size:15px;margin:0}',
    '.dlg .hint{font-size:12px;color:#b3a5d2;margin:0}',
    '.dlg textarea{width:100%;height:150px;resize:vertical;border-radius:10px;border:1px solid rgba(255,255,255,.16);',
    ' background:rgba(0,0,0,.35);color:#e9e2ff;font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;padding:8px;outline:none}',
    '.dlgBtns{display:flex;gap:6px;flex-wrap:wrap}',
    '.dlgBtns button{height:30px;padding:0 10px;border-radius:8px;font-size:12px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.12)}',
    '.dlgBtns .primary{background:linear-gradient(135deg,#7b4dff,#a45bff);border-color:transparent;font-weight:700}',
    '.dlgBtns .danger{color:#ffb3c6;background:rgba(255,92,138,.16);border-color:rgba(255,92,138,.3)}',
    '.dlgBtns .plain{opacity:.75}',
    '.dlg .msg{font-size:12px;color:#ffd98a;margin:0;min-height:16px}',
    '.toast{position:fixed;right:12px;bottom:calc(150px + env(safe-area-inset-bottom,0px));',
    ' max-width:min(72vw,300px);padding:9px 14px;border-radius:14px;background:rgba(26,18,48,.97);border:1px solid #4a3a78;color:#f2ecff;font-size:12px;',
    ' box-shadow:0 10px 30px rgba(0,0,0,.5);pointer-events:none;z-index:6;text-align:left}',
    '@media (max-width:520px){',
    ' .panel{left:8px;right:8px;width:auto;bottom:calc(80px + env(safe-area-inset-bottom,0px));max-height:76vh}',
    ' .fab{right:10px;bottom:calc(80px + env(safe-area-inset-bottom,0px))}',
    ' .mini{bottom:calc(84px + env(safe-area-inset-bottom,0px))}',
    ' .dlg textarea{font-size:16px}',
    ' .lim input{font-size:16px;width:60px}',
    '}'
  ].join('');

  /* ------------------------------------------------------------------ *
   * 5. 面板 HTML
   * ------------------------------------------------------------------ */
  var HTML = [
    '<div class="root">',
    '  <button class="fab" id="fab" type="button" title="一键开卡助手"><span>⚡</span><i class="badge" id="fabBadge" hidden></i></button>',
    '  <section class="panel" id="panel" hidden>',
    '    <header class="hd">',
    '      <span class="logo">⚡</span>',
    '      <div class="ttl"><b>一键开卡助手</b><small id="stat">读取存档…</small></div>',
    '      <button class="ic" type="button" data-act="collapse" aria-label="收起">—</button>',
    '    </header>',
    '    <div class="body">',
    '      <div class="btns">',
    '        <button class="primary" type="button" data-act="all">开全部卡包</button>',
    '        <button class="ghost" type="button" data-act="sel">开选中 <span id="selN">0</span></button>',
    '        <button class="stop" type="button" data-act="stop" disabled>停止</button>',
    '      </div>',
    '      <div class="opts">',
    '        <label class="chk"><input type="checkbox" id="optFast"> 闪电模式</label>',
    '        <label class="chk"><input type="checkbox" id="optAuto"> 自动关升级</label>',
    '        <label class="chk"><input type="checkbox" id="optMute"> 静音</label>',
    '        <label class="lim">最多 <input type="number" id="optLimit" min="0" step="1" value="0"> 包</label>',
    '      </div>',
    '      <div class="quick">',
    '        <button type="button" data-act="selAll">全选</button>',
    '        <button type="button" data-act="selNone">清空</button>',
    '        <button type="button" data-act="selLoose">只选散包</button>',
    '        <button type="button" data-act="selTen">只选十连包</button>',
    '        <button type="button" data-act="refresh">刷新</button>',
    '      </div>',
    '      <div class="prog"><div class="bar"><i id="bar"></i></div><span id="progTxt">待机</span></div>',
    '      <div class="list" id="list"></div>',
    '      <div class="log" id="log"></div>',
    '    </div>',
    '    <footer class="ft">',
    '      <button type="button" data-act="chest">开宝箱 <b id="chestN">0</b></button>',
    '      <button type="button" data-act="export">导出存档</button>',
    '      <button type="button" data-act="import">导入存档</button>',
    '    </footer>',
    '  </section>',
    '  <div class="mini" id="mini" hidden><i class="dot"></i><b id="miniTxt">开卡中</b>',
    '    <button type="button" class="danger" data-act="stop">停止</button>',
    '    <button type="button" data-act="expand">详情</button></div>',
    '  <div class="mask" id="mask" hidden></div>',
    '  <div class="dlg" id="dlg" hidden>',
    '    <h3 id="dlgTitle"></h3>',
    '    <p class="hint" id="dlgHint"></p>',
    '    <textarea id="dlgText" spellcheck="false"></textarea>',
    '    <div class="dlgBtns" id="dlgBtns"></div>',
    '    <p class="msg" id="dlgMsg"></p>',
    '  </div>',
    '  <div class="toast" id="toast" hidden></div>',
    '  <input type="file" id="fileInput" accept=".json,.txt,application/json,text/plain" hidden>',
    '</div>'
  ].join('');

  /* ------------------------------------------------------------------ *
   * 6. 界面
   * ------------------------------------------------------------------ */
  var shadow = null;

  function mountUI() {
    var host = document.createElement('div');
    host.id = 'ani-helper-host';
    host.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;z-index:2147483000;pointer-events:none;';
    shadow = host.attachShadow({ mode: 'open' });
    var style = document.createElement('style');
    style.textContent = CSS;
    shadow.appendChild(style);
    var wrap = document.createElement('div');
    wrap.innerHTML = HTML;
    while (wrap.firstChild) shadow.appendChild(wrap.firstChild);
    document.body.appendChild(host);

    var q = function (s) { return shadow.querySelector(s); };
    ui.fab = q('#fab'); ui.fabBadge = q('#fabBadge');
    ui.panel = q('#panel'); ui.stat = q('#stat');
    ui.selN = q('#selN'); ui.list = q('#list'); ui.log = q('#log');
    ui.bar = q('#bar'); ui.progTxt = q('#progTxt');
    ui.chestN = q('#chestN');
    ui.mini = q('#mini'); ui.miniTxt = q('#miniTxt');
    ui.mask = q('#mask'); ui.dlg = q('#dlg');
    ui.dlgTitle = q('#dlgTitle'); ui.dlgHint = q('#dlgHint');
    ui.dlgText = q('#dlgText'); ui.dlgBtns = q('#dlgBtns'); ui.dlgMsg = q('#dlgMsg');
    ui.toast = q('#toast'); ui.fileInput = q('#fileInput');
    ui.stopBtn = q('.btns .stop');
    ui.allBtn = q('.btns .primary');
    ui.selBtn = q('.btns .ghost');
    ui.optFast = q('#optFast'); ui.optAuto = q('#optAuto'); ui.optMute = q('#optMute'); ui.optLimit = q('#optLimit');

    ui.optFast.checked = prefs.fast && fastReady;
    ui.optAuto.checked = prefs.autoLevel;
    ui.optMute.checked = prefs.mute;
    ui.optLimit.value = prefs.limit || 0;
    if (!fastReady) {
      ui.optFast.disabled = true;
      var fastLabel = ui.optFast.closest('label');
      if (fastLabel) {
        fastLabel.title = '闪电模式需要脚本在游戏加载前注入：油猴脚本版可用，书签版不可用';
        fastLabel.style.opacity = '.55';
      }
    }

    ui.fab.addEventListener('click', function () { setCollapsed(false); });
    shadow.addEventListener('click', onClick);
    shadow.addEventListener('change', onChange);

    ui.optFast.addEventListener('change', function () {
      prefs.fast = ui.optFast.checked; savePrefs();
      if (prefs.fast !== fastReady) {
        if (window.confirm('切换闪电模式需要刷新页面才生效（存档不会丢）。现在刷新吗？')) location.reload();
      }
    });
    ui.optAuto.addEventListener('change', function () { prefs.autoLevel = ui.optAuto.checked; savePrefs(); });
    ui.optMute.addEventListener('change', function () { prefs.mute = ui.optMute.checked; savePrefs(); });
    ui.optLimit.addEventListener('change', function () {
      prefs.limit = Math.max(0, parseInt(ui.optLimit.value, 10) || 0);
      ui.optLimit.value = prefs.limit; savePrefs();
    });

    ui.fileInput.addEventListener('change', function () {
      var f = ui.fileInput.files && ui.fileInput.files[0];
      ui.fileInput.value = '';
      if (!f) return;
      if (f.text) {
        f.text().then(function (t) { ui.dlgText.value = t; dlgMsg('已读入文件，点「覆盖并刷新」导入'); })
          .catch(function () { dlgMsg('读取文件失败'); });
      } else {
        var r = new FileReader();
        r.onload = function () { ui.dlgText.value = String(r.result || ''); dlgMsg('已读入文件，点「覆盖并刷新」导入'); };
        r.onerror = function () { dlgMsg('读取文件失败'); };
        r.readAsText(f);
      }
    });

    renderAll();
    setTimeout(function () { toast('⚡ 一键开卡助手已就绪，点右下角闪电按钮'); }, 1200);
  }

  function setCollapsed(v) {
    state.collapsed = v;
    ui.panel.hidden = v;
    ui.fab.hidden = !v;
    if (!v) {
      renderAll();
      if (ui.toast) ui.toast.hidden = true;
    }
    updateRunUI();
    if (!v) setTimeout(function () {
      if (ui.log) ui.log.scrollTop = ui.log.scrollHeight;
    }, 30);
  }

  function onClick(e) {
    var t = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!t) return;
    e.preventDefault();
    e.stopPropagation();
    var act = t.getAttribute('data-act');
    switch (act) {
      case 'collapse': setCollapsed(true); break;
      case 'expand': setCollapsed(false); break;
      case 'all': start({ mode: 'all' }); break;
      case 'sel': start({ mode: 'sel' }); break;
      case 'stop': finish('手动停止'); break;
      case 'refresh': renderAll(); toast('已刷新'); break;
      case 'selAll': selectAll(true); break;
      case 'selNone': selectAll(false); break;
      case 'selLoose': selectByCards([3, 5]); break;
      case 'selTen': selectByCards([10]); break;
      case 'chest': openChests(); break;
      case 'export': openExport(); break;
      case 'import': openImport(); break;
    }
  }

  function onChange(e) {
    var cb = e.target;
    if (!cb || cb.tagName !== 'INPUT' || cb.type !== 'checkbox' || !cb.hasAttribute('data-key')) return;
    var key = cb.getAttribute('data-key');
    if (cb.checked) state.selected.add(key); else state.selected.delete(key);
    lsSet(SEL_KEY, JSON.stringify(Array.from(state.selected)));
    updateSelCount();
  }

  /* ------------------------------------------------------------------ *
   * 7. 渲染
   * ------------------------------------------------------------------ */
  function renderAll() {
    renderStats();
    renderList();
    updateSelCount();
    updateRunUI();
  }

  function renderStats() {
    if (!ui.stat) return;
    var s = readSave();
    if (!s) {
      ui.stat.textContent = (document.body && document.body.dataset.screen) ? '读不到存档（本地存储被禁用？）' : '加载中…';
      if (ui.chestN) ui.chestN.textContent = '0';
      return;
    }
    var lv = (s.level && s.level.lv) || 1;
    var keys = (s.keys || []).length;
    var txt = 'Lv.' + lv + ' · 已开 ' + (s.draws || 0) + ' 包 · ' + keys + ' 卡 · ✦' + (s.stardust || 0);
    if (s.chests) txt += ' · 宝箱 ' + s.chests;
    ui.stat.textContent = txt;
    if (ui.chestN) ui.chestN.textContent = String(s.chests || 0);
  }

  function packSort(a, b, packs) {
    var A = packMeta(a), B = packMeta(b);
    if (B.cards !== A.cards) return B.cards - A.cards;
    if (packs[b] !== packs[a]) return packs[b] - packs[a];
    return a < b ? -1 : a > b ? 1 : 0;
  }

  function renderList() {
    if (!ui.list) return;
    var s = readSave();
    var packs = (s && s.packs) || {};
    var keys = Object.keys(packs).filter(function (k) { return packs[k] > 0 && packOk(k); });
    keys.sort(function (a, b) { return packSort(a, b, packs); });
    var sig = (window.ANIME ? 'A' : 'B') + keys.join('|');

    if (sig !== state.listSig) {
      state.listSig = sig;
      ui.list.textContent = '';
      state.rowMap.clear();
      if (!keys.length) {
        var empty = document.createElement('div');
        empty.className = 'empty';
        empty.textContent = '没有卡包了，去市场领一点吧';
        ui.list.appendChild(empty);
        return;
      }
      for (var i = 0; i < keys.length; i++) {
        var key = keys[i], meta = packMeta(key);
        var row = document.createElement('label');
        row.className = 'row' + (meta.namePack ? ' locked' : '');
        row.title = meta.namePack ? '前世/同名包需要输入名字，只能手动开' : key;
        var cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.setAttribute('data-key', key);
        cb.checked = state.selected.has(key);
        if (meta.namePack) cb.disabled = true;
        var nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = meta.name;
        var sz = document.createElement('i'); sz.className = 'sz'; sz.textContent = meta.cards + '张';
        var cn = document.createElement('b'); cn.className = 'cnt'; cn.textContent = '×' + packs[key];
        row.appendChild(cb); row.appendChild(nm); row.appendChild(sz); row.appendChild(cn);
        ui.list.appendChild(row);
        state.rowMap.set(key, row);
      }
    } else {
      state.rowMap.forEach(function (row, key) {
        var c = row.querySelector('.cnt');
        var v = '×' + (packs[key] || 0);
        if (c && c.textContent !== v) c.textContent = v;
      });
    }
  }

  function updateSelCount() {
    if (!ui.selN) return;
    var s = readSave(), packs = (s && s.packs) || {}, n = 0;
    state.selected.forEach(function (k) { if (packs[k] > 0) n++; });
    ui.selN.textContent = n;
  }

  function selectAll(on) {
    var s = readSave(), packs = (s && s.packs) || {};
    Object.keys(packs).forEach(function (k) {
      if (packs[k] <= 0 || packMeta(k).namePack) return;
      if (on) state.selected.add(k); else state.selected.delete(k);
    });
    lsSet(SEL_KEY, JSON.stringify(Array.from(state.selected)));
    state.listSig = '';
    renderList();
    updateSelCount();
  }

  function selectByCards(list) {
    var s = readSave(), packs = (s && s.packs) || {};
    state.selected.clear();
    Object.keys(packs).forEach(function (k) {
      if (packs[k] <= 0 || packMeta(k).namePack) return;
      if (list.indexOf(packMeta(k).cards) >= 0) state.selected.add(k);
    });
    lsSet(SEL_KEY, JSON.stringify(Array.from(state.selected)));
    state.listSig = '';
    renderList();
    updateSelCount();
  }

  function updateRunUI() {
    var running = !!state.running;
    if (ui.stopBtn) ui.stopBtn.disabled = !running;
    if (ui.allBtn) ui.allBtn.disabled = running;
    if (ui.selBtn) ui.selBtn.disabled = running;
    if (ui.fab) {
      ui.fab.setAttribute('data-run', running ? '1' : '0');
      if (ui.fabBadge) {
        if (running) {
          var drawn = (readDraws() - state.running.draws0);
          ui.fabBadge.hidden = false;
          ui.fabBadge.textContent = String(drawn);
        } else ui.fabBadge.hidden = true;
      }
    }
    if (ui.mini) {
      ui.mini.hidden = !(running && state.collapsed);
      if (running && ui.miniTxt) {
        ui.miniTxt.textContent = '开卡中 ' + (readDraws() - state.running.draws0) + (state.running.limit ? '/' + state.running.limit : '');
      }
    }
  }

  function readDraws() {
    var s = readSave();
    return (s && s.draws) || 0;
  }

  function updateProgress(drawn) {
    var run = state.running;
    if (!run) {
      if (ui.bar) ui.bar.style.width = '0%';
      if (ui.progTxt) ui.progTxt.textContent = '待机';
      return;
    }
    var total = run.limit || run.total || 1;
    var pct = Math.max(0, Math.min(100, Math.round(drawn / total * 100)));
    if (ui.bar) ui.bar.style.width = pct + '%';
    if (ui.progTxt) ui.progTxt.textContent = '已开 ' + drawn + (run.limit ? ' / ' + run.limit : ' / 共 ' + run.total) + ' 包';
    if (ui.fabBadge && !ui.fabBadge.hidden) ui.fabBadge.textContent = String(drawn);
    if (ui.miniTxt && !ui.mini.hidden) ui.miniTxt.textContent = '开卡中 ' + drawn + (run.limit ? '/' + run.limit : '');
  }

  /* ------------------------------------------------------------------ *
   * 8. 小提示 / 日志
   * ------------------------------------------------------------------ */
  var toastTimer = 0;
  function toast(text) {
    if (!ui.toast) return;
    ui.toast.textContent = text;
    ui.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { ui.toast.hidden = true; }, 2600);
  }

  function log(text, hl) {
    if (!ui.log) return;
    var line = document.createElement('div');
    if (hl) line.className = 'hl';
    var d = new Date();
    var p = function (n) { return String(n).padStart(2, '0'); };
    line.textContent = '[' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()) + '] ' + text;
    ui.log.appendChild(line);
    while (ui.log.children.length > 40) ui.log.removeChild(ui.log.firstChild);
    ui.log.scrollTop = ui.log.scrollHeight;
  }

  /* ------------------------------------------------------------------ *
   * 9. 开卡引擎
   * ------------------------------------------------------------------ */
  function schedule(ms) {
    var run = state.running;
    if (!run) return;
    clearTimeout(run.timer);
    run.timer = setTimeout(function () {
      if (state.running === run) tick();
    }, Math.max(40, ms || 120));
  }

  // 最后一包已经记进存档，但结果页还要过一会儿才出现：等它落定再收尾，
  // 否则会把结果页留在屏幕上（看起来像卡住）。
  function requestFinish(reason) {
    var run = state.running;
    if (!run) return;
    run.pendingFinish = reason;
    if (!run.pendingAt) run.pendingAt = Date.now();
    schedule(120);
  }

  function settleReady() {
    var pouch = document.getElementById('pouch');
    if (pouch && pouch.getAttribute('aria-busy') === 'true') return false;
    var stage = document.getElementById('stage');
    if (stage && stage.classList.contains('opening')) return false;
    return true;
  }

  function start(opts) {
    opts = opts || {};
    if (state.running) return Promise.resolve({ ok: false, reason: '已经在开卡了' });
    if (!document.body.dataset.screen) { toast('游戏还在加载，等两秒再试'); return Promise.resolve({ ok: false, reason: 'loading' }); }
    var save = readSave();
    if (!save || !save.packs) { toast('读不到存档'); return Promise.resolve({ ok: false, reason: 'no-save' }); }

    var mode = (opts.mode === 'sel' || (Array.isArray(opts.keys) && opts.keys.length)) ? 'sel' : 'all';
    var pool;
    if (Array.isArray(opts.keys) && opts.keys.length) {
      pool = opts.keys.filter(function (k) { return save.packs[k] > 0 && packOk(k); });
    } else if (mode === 'sel') {
      pool = Object.keys(save.packs).filter(function (k) { return save.packs[k] > 0 && state.selected.has(k) && packOk(k); });
    } else {
      pool = Object.keys(save.packs).filter(function (k) { return save.packs[k] > 0 && packOk(k); });
    }
    var skipped = pool.filter(function (k) { return packMeta(k).namePack; });
    pool = pool.filter(function (k) { return !packMeta(k).namePack; });
    if (!pool.length) {
      toast(skipped.length ? '前世/同名包要输入名字，只能手动开' : '没有可开的卡包');
      return Promise.resolve({ ok: false, reason: 'empty' });
    }

    var inputLimit = ui.optLimit ? Math.max(0, parseInt(ui.optLimit.value, 10) || 0) : prefs.limit;
    var limit = (opts.limit != null) ? Math.max(0, opts.limit | 0) : inputLimit;
    prefs.limit = inputLimit;
    savePrefs();
    var total = pool.reduce(function (n, k) { return n + save.packs[k]; }, 0);

    var run = {
      mode: mode,
      fixed: Array.isArray(opts.keys) && opts.keys.length > 0,
      pool: pool.slice(),
      set: new Set(pool),
      blocked: new Set(),
      limit: limit,
      total: total,
      draws0: save.draws || 0,
      keys0: new Set(save.keys || []),
      lastDraws: save.draws || 0,
      stall: 0,
      attempts: {},
      cooldown: 0,
      timer: 0,
      pendingFinish: null,
      pendingAt: 0,
      muted: false,
      startedAt: Date.now(),
      resolve: null,
      promise: null
    };
    run.promise = new Promise(function (res) { run.resolve = res; });
    state.running = run;

    if (prefs.mute && save.sound !== false) {
      var sb = document.getElementById('soundButton');
      if (sb) { sb.click(); run.muted = true; }
    }

    log('开始：' + (mode === 'sel' && !opts.keys ? '勾选的 ' : '') + pool.length + ' 种卡包（共 ' + total + ' 包）' + (limit ? '，最多开 ' + limit + ' 包' : ''), true);
    if (skipped.length) log('跳过 ' + skipped.length + ' 个需要输入名字的包');
    updateRunUI();
    if (window.matchMedia('(max-width:560px)').matches) setCollapsed(true);
    updateProgress(0);
    schedule(80);
    return run.promise;
  }

  function nextKey(run, save) {
    var packs = save.packs || {};
    var keys;
    if (run.mode === 'all' && !run.fixed) {
      keys = Object.keys(packs).filter(function (k) { return packs[k] > 0 && packOk(k) && !packMeta(k).namePack; });
      keys.sort(function (a, b) { return packSort(a, b, packs); });
    } else {
      keys = run.pool.slice();
    }
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (run.blocked.has(k)) continue;
      if (run.mode === 'sel' && !run.set.has(k)) continue;
      if ((packs[k] || 0) > 0) return k;
    }
    return null;
  }

  function traySlot(key) {
    var slots = document.querySelectorAll('#tray [data-pack]');
    for (var i = 0; i < slots.length; i++) {
      if (slots[i].dataset.pack === key) return slots[i];
    }
    return null;
  }

  function tick() {
    var run = state.running;
    if (!run) return;
    try {
      var save = readSave();
      if (!save) return finish('读不到存档');
      var draws = save.draws || 0;
      var drawn = draws - run.draws0;
      if (draws !== run.lastDraws) { run.lastDraws = draws; run.stall = 0; }
      else run.stall++;

      updateProgress(drawn);
      if ((Date.now() - state.lastRender) > 600) { state.lastRender = Date.now(); renderList(); renderStats(); }
      if (run.stall > 90) return finish('连续十几秒没有动静，可能卡住了');
      if (run.limit && drawn >= run.limit) requestFinish('已开满 ' + run.limit + ' 包');

      var scr = (document.body && document.body.dataset.screen) || 'home';

      // 收尾阶段：最后一包还在播放（撕包条 / 结果页 / 升级窗），等它落定再结束
      if (run.pendingFinish) {
        var lv0 = document.getElementById('levelDialog');
        if (lv0 && !lv0.hidden && prefs.autoLevel) {
          var ok0 = document.getElementById('levelDialogOk');
          if (ok0) { ok0.click(); return schedule(90); }
        }
        if (scr === 'result' || scr === 'grid') {
          var hb0 = document.getElementById('homeButton');
          if (hb0) { hb0.click(); return schedule(100); }
        }
        if (scr === 'home' && settleReady()) return finish(run.pendingFinish);
        if (Date.now() - run.pendingAt > 9000) return finish(run.pendingFinish);
        return schedule(180);
      }

      // 升级弹窗
      var levelDlg = document.getElementById('levelDialog');
      if (levelDlg && !levelDlg.hidden) {
        if (prefs.autoLevel) {
          var ok = document.getElementById('levelDialogOk');
          if (ok) { ok.click(); return schedule(90); }
        }
        return finish('升级弹窗挡住了，关掉再继续');
      }

      // 其他弹窗（前世/同名要名字、说明、存档）
      var dlg = document.getElementById('dialog');
      if (dlg && dlg.open) {
        return finish(dlg.querySelector('#pastInput') ? '前世/同名包要输入名字，已停下' : '页面上有弹窗，已停下');
      }

      if (scr === 'result' || scr === 'grid') {
        var hb = document.getElementById('homeButton');
        if (hb) { hb.click(); return schedule(60); }
        var alt = scr === 'grid' ? document.getElementById('tenBack') : document.getElementById('againButton');
        if (alt) { alt.click(); return schedule(120); }
        return schedule(150);
      }
      if (scr === 'binder' || scr === 'market' || scr === 'trophy') {
        return finish('你切到了别的页面，已暂停');
      }
      if (scr !== 'home') return schedule(150);

      if (Date.now() < run.cooldown) return schedule(80);

      var key = nextKey(run, save);
      if (!key) return requestFinish('卡包开完了');

      if (save.currentPack !== key) {
        var slot = traySlot(key);
        if (slot) {
          slot.click();
          var now = readSave();
          if (now && now.currentPack === key) {
            run.cooldown = Date.now() + 240;
            return schedule(200);
          }
          run.attempts[key] = (run.attempts[key] || 0) + 1;
          if (run.attempts[key] > 12) {
            log('选不中「' + packMeta(key).name + '」，已跳过');
            run.blocked.add(key);
            run.attempts[key] = 0;
          }
          return schedule(220);
        }
        run.attempts[key] = (run.attempts[key] || 0) + 1;
        if (run.attempts[key] > 12) {
          log('选不中「' + packMeta(key).name + '」，已跳过');
          run.blocked.add(key);
          run.attempts[key] = 0;
          return schedule(100);
        }
        return schedule(220);
      }

      var baseTen = document.getElementById('baseTen');
      if (baseTen && !baseTen.hidden && !run.limit) {
        baseTen.click();
        run.cooldown = Date.now() + 500;
        return schedule(180);
      }

      var pouch = document.getElementById('pouch');
      if (!pouch) return finish('找不到开包按钮，页面可能改版了');
      pouch.click();
      run.cooldown = Date.now() + 320;
      return schedule(140);
    } catch (err) {
      log('出错：' + (err && err.message ? err.message : String(err)));
      return finish('脚本出错');
    }
  }

  function finish(reason) {
    var run = state.running;
    if (!run) return;
    state.running = null;
    clearTimeout(run.timer);

    if (run.muted) {
      var s0 = readSave();
      if (s0 && s0.sound === false) {
        var sb = document.getElementById('soundButton');
        if (sb) sb.click();
      }
    }

    var save = readSave() || {};
    var drawn = (save.draws || 0) - run.draws0;
    var gained = (save.keys || []).filter(function (k) { return !run.keys0.has(k); });
    var tiers = [0, 0, 0, 0, 0], names = [];
    gained.forEach(function (k) {
      var c = window.ANIME && window.ANIME.card ? window.ANIME.card(k) : null;
      if (!c) return;
      tiers[c.tier] = (tiers[c.tier] || 0) + 1;
      if (c.tier >= 3) names.push((c.tier === 4 ? 'UR ' : 'SSR ') + c.name);
    });
    var rare = [];
    if (tiers[4]) rare.push('UR ' + tiers[4]);
    if (tiers[3]) rare.push('SSR ' + tiers[3]);
    if (tiers[2]) rare.push('SR ' + tiers[2]);

    log('结束（' + reason + '）：开 ' + drawn + ' 包，新增 ' + gained.length + ' 张' +
      (rare.length ? '，其中 ' + rare.join(' / ') : ''), true);
    if (names.length) log('稀有：' + names.slice(0, 8).join('、') + (names.length > 8 ? ' …' : ''));

    state.listSig = '';
    renderAll();
    updateProgress(0);
    if (ui.progTxt) ui.progTxt.textContent = drawn ? ('完成 ' + drawn + ' 包') : '待机';
    updateRunUI();

    if (prefs.autoLevel) {
      var ld = document.getElementById('levelDialog');
      if (ld && !ld.hidden) {
        var ok = document.getElementById('levelDialogOk');
        if (ok) ok.click();
      }
      watchLevelDialog();
    }

    run.resolve({ ok: true, reason: reason, drawn: drawn, gained: gained.length, newKeys: gained, tiers: tiers });
  }

  // 升级窗往往比最后一包晚半秒出现（经验条动画），收尾后再盯 3 秒，把它关掉
  var levelWatch = 0;
  function watchLevelDialog() {
    clearTimeout(levelWatch);
    var until = Date.now() + 3000;
    (function loop() {
      if (!prefs.autoLevel || state.running) return;
      var ld = document.getElementById('levelDialog');
      if (ld && !ld.hidden) {
        var ok = document.getElementById('levelDialogOk');
        if (ok) { ok.click(); return; }
      }
      if (Date.now() < until) levelWatch = setTimeout(loop, 250);
    })();
  }

  /* ------------------------------------------------------------------ *
   * 10. 宝箱
   * ------------------------------------------------------------------ */
  function openChests() {
    if (state.running) return toast('先等这一轮开完');
    var s = readSave();
    if (!s || !s.chests) return toast('现在没有宝箱');
    if (!document.body.dataset.screen) return toast('游戏还没加载好');
    if (document.body.dataset.screen !== 'home') {
      var hb = document.getElementById('homeButton');
      if (hb) hb.click();
      return setTimeout(openChests, 350);
    }
    var levelDlg = document.getElementById('levelDialog');
    if (levelDlg && !levelDlg.hidden) {
      var ok = document.getElementById('levelDialogOk');
      if (ok) ok.click();
      return setTimeout(openChests, 250);
    }
    var chest = document.getElementById('levelChest');
    if (!chest) return toast('找不到宝箱按钮');
    chest.click();
    log('开宝箱 ×' + s.chests, true);
    setTimeout(function () { renderAll(); toast('宝箱开完，卡包已进仓库'); }, 900);
  }

  /* ------------------------------------------------------------------ *
   * 11. 导入 / 导出
   * ------------------------------------------------------------------ */
  function openModal(o) {
    ui.dlgTitle.textContent = o.title || '';
    ui.dlgHint.textContent = o.hint || '';
    ui.dlgText.value = o.text || '';
    ui.dlgText.readOnly = !!o.readOnly;
    ui.dlgMsg.textContent = '';
    ui.dlgBtns.textContent = '';
    (o.actions || []).forEach(function (a) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = a.label;
      if (a.cls) b.className = a.cls;
      b.addEventListener('click', function () { a.onClick && a.onClick(); });
      ui.dlgBtns.appendChild(b);
    });
    ui.dlg.hidden = false;
    ui.mask.hidden = false;
    ui.dlgText.scrollTop = 0;
  }

  function closeModal() {
    ui.dlg.hidden = true;
    ui.mask.hidden = true;
  }

  function dlgMsg(text) { ui.dlgMsg.textContent = text; }

  function stamp() {
    var d = new Date(), p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast('已复制'); }, function () { fallbackCopy(); });
    } else fallbackCopy();
    function fallbackCopy() {
      try {
        ui.dlgText.focus(); ui.dlgText.select();
        if (document.execCommand('copy')) toast('已复制'); else toast('复制失败，请手动全选复制');
      } catch (e) { toast('复制失败，请手动全选复制'); }
    }
  }

  function downloadText(text) {
    var blob = new Blob([text], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'anime-gacha-save-' + stamp() + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
  }

  function openExport() {
    var data = readSave();
    if (!data) return toast('读不到存档');
    var text = JSON.stringify(savePayload(data), null, 2);
    openModal({
      title: '导出存档',
      hint: '当前进度（卡包 / 卡片 / 等级 / 星辰）的完整备份，可复制或下载保存。',
      text: text,
      readOnly: true,
      actions: [
        { label: '复制', cls: 'primary', onClick: function () { copyText(text); } },
        { label: '下载 .json', onClick: function () { downloadText(text); } },
        { label: '关闭', cls: 'plain', onClick: closeModal }
      ]
    });
  }

  function openImport() {
    openModal({
      title: '导入存档',
      hint: '粘贴本站导出的存档 JSON（带 app/kind 的整份文件，或里面的 data 都可以）。会覆盖当前进度，导入前会自动备份一份到本机。',
      text: '',
      actions: [
        { label: '选择文件', onClick: function () { ui.fileInput.click(); } },
        { label: '覆盖并刷新', cls: 'primary', onClick: doImport },
        { label: '恢复上次备份', onClick: restoreBackup },
        { label: '关闭', cls: 'plain', onClick: closeModal }
      ]
    });
  }

  function doImport() {
    var text = ui.dlgText.value.trim();
    if (!text) return dlgMsg('先把存档粘贴或选择进来');
    try {
      var data = parseSaveText(text);
      var old = lsGet(STORE);
      if (old) lsSet(BACKUP_KEY, old);
      if (!lsSet(STORE, JSON.stringify(data))) return dlgMsg('写入失败：浏览器可能禁用了本地存储');
      dlgMsg('导入成功，正在刷新…');
      setTimeout(function () { location.reload(); }, 600);
    } catch (e) {
      dlgMsg(e.message || '导入失败');
    }
  }

  function restoreBackup() {
    var b = lsGet(BACKUP_KEY);
    if (!b) return dlgMsg('没有备份');
    try { JSON.parse(b); } catch (e) { return dlgMsg('备份数据损坏'); }
    if (!lsSet(STORE, b)) return dlgMsg('写入失败');
    dlgMsg('已恢复上次导入前的存档，正在刷新…');
    setTimeout(function () { location.reload(); }, 600);
  }

  /* ------------------------------------------------------------------ *
   * 12. 定时刷新
   * ------------------------------------------------------------------ */
  function tickStats() {
    if (!ui.stat) return;
    renderStats();
    if (!state.running) {
      renderList();
      updateSelCount();
    }
    if (state.running) updateRunUI();
  }

  /* ------------------------------------------------------------------ *
   * 13. 启动
   * ------------------------------------------------------------------ */
  function boot() {
    if (!document.body) { setTimeout(boot, 60); return; }
    mountUI();
    setCollapsed(true);
    renderAll();
    setInterval(tickStats, 1200);
    if (prefs.fast && !fastReady) {
      log('提示：书签方式下闪电模式不可用（页面已加载），开卡会按正常动画速度进行');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }

  /* 对外 API：供控制台 / 其他脚本调用 */
  window.ANI_HELPER = {
    version: VERSION,
    open: function () { setCollapsed(false); },
    close: function () { setCollapsed(true); },
    start: start,
    stop: function (reason) { finish(reason || '手动停止'); },
    refresh: function () { renderAll(); },
    select: function (keys, on) {
      (keys || []).forEach(function (k) { if (on === false) state.selected.delete(k); else state.selected.add(k); });
      lsSet(SEL_KEY, JSON.stringify(Array.from(state.selected)));
      state.listSig = ''; renderList(); updateSelCount();
    },
    selected: function () { return Array.from(state.selected); },
    readSave: readSave,
    openChests: openChests,
    packMeta: packMeta,
    exportText: function () { return JSON.stringify(savePayload(readSave() || {}), null, 2); },
    importText: function (text) { ui.dlgText.value = text; doImport(); },
    state: function () {
      return {
        running: !!state.running,
        drawn: state.running ? (readDraws() - state.running.draws0) : 0,
        limit: state.running ? state.running.limit : 0,
        prefs: prefs,
        fastReady: fastReady
      };
    }
  };
})();
