/* MapLens LX — interactive views. All computation stays in this browser tab. */
(function () {
  'use strict';

  const Parser = window.MapLensParser;
  const $ = function (selector, root) { return (root || document).querySelector(selector); };
  const $$ = function (selector, root) { return Array.from((root || document).querySelectorAll(selector)); };
  const esc = function (value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  const icon = function (name, cls) { return '<svg' + (cls ? ' class="' + cls + '"' : '') + ' aria-hidden="true"><use href="#i-' + name + '"/></svg>'; };
  const fmtInt = function (n) { return Number(n || 0).toLocaleString('en-US'); };
  const hex = Parser.hex;
  const CLASS_COLORS = {
    CODE: '#2563eb', CONST: '#7c3aed', XDATA: '#0789a5', DATA: '#ea580c',
    IDATA: '#b7790b', BIT: '#d12b78', EDATA: '#15915e', HDATA: '#0f766e',
    PDATA: '#0e7490', BDATA: '#be185d', removed: '#8190a2', gap: '#cfd8e1'
  };
  const CLASS_CSS = {
    CODE: 'code', CONST: 'const', XDATA: 'xdata', DATA: 'data', IDATA: 'idata',
    BIT: 'bit', EDATA: 'xdata', HDATA: 'xdata', PDATA: 'xdata', BDATA: 'bit',
    SFR: 'sfr', NUMBER: 'neutral', removed: 'removed', gap: 'gap'
  };
  const MODULE_PALETTE = ['#2563eb','#7c3aed','#0891b2','#0f766e','#d97706','#db2777','#4f46e5','#059669','#b45309','#be123c','#475569'];

  const state = {
    view: 'overview',
    model: null,
    fileName: '',
    fileSize: 0,
    selectedSegment: null,
    memory: { space: 'C', query: '', sortKey: 'start', sortDir: 1, windows: {}, hoverRam: null },
    modules: { metric: 'program', query: '', sortKey: 'program', sortDir: -1 },
    symbols: { filter: 'all', query: '', sortKey: 'address', sortDir: 1 },
    overlay: { mode: 'graph', query: '', selected: null, transform: { x: 0, y: 0, k: 1 }, layout: null }
  };

  function classCss(name) { return CLASS_CSS[String(name || '').toUpperCase()] || 'neutral'; }
  function classBadge(name, text) { return '<span class="badge badge-' + classCss(name) + '">' + esc(text || name) + '</span>'; }
  function classColor(name) { return CLASS_COLORS[String(name || '').toUpperCase()] || '#748598'; }

  function fmtFixed(bytes, bits) {
    const b = Number(bytes || 0), extra = Number(bits || 0);
    if (!extra) return fmtInt(b) + ' B';
    return fmtInt(b) + ' B + ' + fmtInt(extra) + ' bit';
  }
  function fmtTotalBits(totalBits) {
    const whole = Math.floor(totalBits / 8), rem = totalBits % 8;
    return fmtInt(whole) + ' B' + (rem ? ' + ' + rem + ' bit' : '');
  }
  function segSize(seg) { return seg.bytes + seg.bits / 8; }
  function fmtSegLength(seg) {
    if (seg.bits && !seg.bytes) return fmtInt(seg.bits) + ' bit';
    if (seg.bits) return fmtFixed(seg.bytes, seg.bits);
    return fmtInt(seg.bytes) + ' B';
  }
  function fmtAddressRange(seg, compact) {
    if (!seg || !seg.start) return '—';
    const s = seg.start, e = seg.stop;
    const fmt = function (a) { return '0x' + hex(a.address, compact ? 2 : 4) + (a.bit !== null && a.bit !== undefined ? '.' + a.bit : ''); };
    return fmt(s) + ' – ' + fmt(e);
  }
  function fmtSymbolAddress(sym) {
    if (sym.removed) return '*DEL* 0x0000';
    if (sym.space === 'NUMBER') return 'NUM 0x' + hex(sym.value, 8);
    if (sym.space === 'SFR') return 'SFR 0x' + hex(sym.address, 2) + (sym.bit !== null ? '.' + sym.bit : '');
    if (sym.space === 'C') return 'C:0x' + hex(sym.address, 4);
    if (sym.space === 'X') return 'X:0x' + hex(sym.address, 4);
    if (sym.space === 'I') return 'I:0x' + hex(sym.address, 2) + (sym.bit !== null ? '.' + sym.bit : '');
    return '0x' + hex(sym.value, 8);
  }
  function moduleColor(name) {
    let hash = 0;
    const s = String(name || '');
    for (let i = 0; i < s.length; i++) hash = ((hash << 5) - hash + s.charCodeAt(i)) | 0;
    return MODULE_PALETTE[Math.abs(hash) % MODULE_PALETTE.length];
  }
  function niceHexCeil(value) {
    if (!(value > 0)) return 1;
    let p = 1;
    while (p * 16 <= value) p *= 16;
    const m = value / p;
    const factors = [1, 1.5, 2, 3, 4, 6, 8, 10, 12, 16];
    for (const f of factors) if (value <= f * p + 1e-9) return Math.ceil(f * p);
    return 16 * p;
  }
  function friendlyError(message) {
    const div = document.createElement('div');
    div.className = 'toast is-error';
    div.innerHTML = icon('info') + '<span>' + esc(message) + '</span>';
    $('#toast-region').appendChild(div);
    setTimeout(function () { div.style.opacity = '0'; div.style.transform = 'translateY(6px)'; setTimeout(function () { div.remove(); }, 220); }, 4200);
  }
  function toast(message) {
    const div = document.createElement('div');
    div.className = 'toast is-success';
    div.innerHTML = icon('check') + '<span>' + esc(message) + '</span>';
    $('#toast-region').appendChild(div);
    setTimeout(function () { div.style.opacity = '0'; div.style.transform = 'translateY(6px)'; setTimeout(function () { div.remove(); }, 220); }, 2800);
  }

  // ---------------------------------------------------------------------------
  // Loading and app chrome
  // ---------------------------------------------------------------------------
  function loadBytes(buffer, fileName) {
    try {
      const model = Parser.parse(buffer);
      state.model = model;
      state.fileName = fileName || 'firmware.map';
      state.fileSize = buffer && buffer.byteLength != null ? buffer.byteLength : (model.fileInfo.rawLength || 0);
      state.view = 'overview';
      state.selectedSegment = null;
      state.memory = { space: 'C', query: '', sortKey: 'start', sortDir: 1, windows: {}, hoverRam: null };
      state.modules = { metric: 'program', query: '', sortKey: 'program', sortDir: -1 };
      state.symbols = { filter: 'all', query: '', sortKey: 'address', sortDir: 1 };
      state.overlay = { mode: 'graph', query: '', selected: null, transform: { x: 0, y: 0, k: 1 }, layout: null };
      closeDrawer();
      updateChrome();
      render();
      toast('已解析 ' + state.fileName + ' · ' + fmtInt(model.summary.allocatedSegmentCount) + ' 个有效段');
    } catch (error) {
      friendlyError(error && error.message ? error.message : '解析文件时发生错误');
    }
  }

  function readFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function () { loadBytes(reader.result, file.name); };
    reader.onerror = function () { friendlyError('无法读取文件：' + file.name); };
    reader.readAsArrayBuffer(file);
  }

  function updateChrome() {
    const m = state.model;
    $$('.nav-item').forEach(function (b) { b.classList.toggle('is-active', b.dataset.view === state.view); });
    if (!m) return;
    $('#build-filename').textContent = state.fileName;
    $('#build-meta').textContent = fmtInt(state.fileSize || m.fileInfo.rawLength) + ' B · ' + m.fileInfo.timestamp;
    $('#topbar-title').textContent = state.fileName + ' · ' + m.fileInfo.tool + (m.fileInfo.timestamp ? ' · ' + m.fileInfo.timestamp : '');
    const dot = $('.status-dot');
    dot.className = 'status-dot ' + (m.linkStatus.errors ? 'is-error' : m.linkStatus.warnings ? 'is-warn' : 'is-ok');
    $('#nav-segments').textContent = m.summary.allocatedSegmentCount;
    $('#btn-export').disabled = false;
  }

  function go(view) {
    state.view = view;
    updateChrome();
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    $('#view').focus({ preventScroll: true });
  }

  function render() {
    const m = state.model;
    const view = $('#view');
    if (!m) { view.innerHTML = renderWelcome(); return; }
    let html = '';
    if (state.view === 'overview') html = renderOverview();
    else if (state.view === 'memory') html = renderMemory();
    else if (state.view === 'modules') html = renderModules();
    else if (state.view === 'symbols') html = renderSymbols();
    else if (state.view === 'overlay') html = renderOverlay();
    view.innerHTML = html;
    view.classList.remove('reveal');
    void view.offsetWidth;
    view.classList.add('reveal');
    afterRender();
  }

  function renderWelcome() {
    return '<div class="welcome"><div class="welcome-card">' +
      '<div class="welcome-chip">' + icon('map') + '</div>' +
      '<h1>把链接地图变成可读的固件画像</h1>' +
      '<p>选择一份 Keil C51 <strong>LX51</strong> 生成的 <code>.map</code> 文件，查看代码与数据落在哪些地址、由哪些模块贡献，以及 Overlay 如何复用外部 RAM。</p>' +
      '<button class="btn btn-primary" data-action="open-file">' + icon('upload') + '<span>选择本地 .map 文件</span></button>' +
      '<div class="welcome-note">' + icon('shield') + '<span>解析在浏览器本地完成，文件不会上传到服务器</span></div>' +
      '</div></div>';
  }

  function pageHead(kicker, title, subtitle, meta) {
    return '<header class="page-head"><div><div class="page-kicker">' + esc(kicker) + '</div><h1>' + esc(title) + '</h1><p>' + subtitle + '</p></div>' +
      (meta ? '<div class="page-head-meta">' + meta + '</div>' : '') + '</header>';
  }
  function linkStatusPill() {
    const s = state.model.linkStatus;
    if (!s.complete) return '<span class="meta-pill is-warn">' + icon('info') + '未找到完成状态</span>';
    if (!s.warnings && !s.errors) return '<span class="meta-pill is-ok">' + icon('check') + 'LX51 RUN COMPLETE · 0 / 0</span>';
    return '<span class="meta-pill is-warn">' + icon('info') + s.warnings + ' warning(s) · ' + s.errors + ' error(s)</span>';
  }

  // ---------------------------------------------------------------------------
  // Overview
  // ---------------------------------------------------------------------------
  function renderSpaceSummaryTrack(space) {
    const m = state.model, info = m.spaces[space], cap = info.capacity || 1;
    let bits = '';
    if (space === 'I') {
      // Physical union of DATA, IDATA and BIT allocations on I:0000–00FF.
      const clsAt = new Array(256).fill(null);
      m.segments.forEach(function (seg) {
        if (seg.space !== 'I' || seg.kind === 'gap') return;
        if (seg.memClass === 'BIT') {
          for (let a = seg.start.address; a <= seg.stopAddress; a++) clsAt[a] = clsAt[a] || 'bit';
        } else {
          for (let a = seg.start.address; a < seg.start.address + seg.bytes; a++) clsAt[a] = clsAt[a] || classCss(seg.memClass);
        }
      });
      let runStart = 0;
      for (let a = 1; a <= 256; a++) {
        if (a === 256 || clsAt[a] !== clsAt[runStart]) {
          if (clsAt[runStart]) bits += '<i class="seg-chunk seg-' + clsAt[runStart] + '" style="width:' + ((a - runStart) / cap * 100) + '%" title="I:0x' + hex(runStart) + '–0x' + hex(a - 1) + ' · ' + clsAt[runStart] + '"></i>';
          runStart = a;
        }
      }
      return bits;
    }
    const list = m.segments.filter(function (s) { return s.space === space; }).sort(function (a, b) { return a.start.address - b.start.address; });
    list.forEach(function (seg) {
      const bytes = seg.kind === 'gap' ? Math.max(0, seg.endBit - seg.startBit + 1) / 8 : seg.bytes;
      if (!(bytes > 0)) return;
      const c = seg.kind === 'gap' ? 'gap' : classCss(seg.memClass);
      bits += '<i class="seg-chunk seg-' + c + '" style="width:' + (bytes / cap * 100) + '%" title="' + esc(seg.name) + ' · ' + fmtSegLength(seg) + '"></i>';
    });
    return bits;
  }

  function renderOverview() {
    const m = state.model, s = m.summary;
    const pcode = m.programSize.code ? m.programSize.code.bytes : s.codeBytes;
    const pconst = m.programSize.const ? m.programSize.const.bytes : s.constBytes;
    const pdataBytes = m.programSize.data ? m.programSize.data.bytes : Math.floor(s.internalLogicalBits / 8);
    const pdataBits = m.programSize.data ? m.programSize.data.bits : s.internalLogicalBits % 8;
    const capC = m.spaces.C.capacity || 65536;
    const capX = m.spaces.X.capacity || 65536;
    const programPct = s.programBytes / capC * 100;
    const internalPct = s.internalPhysicalBytes / 256 * 100;
    const xdataPct = s.xdataBytes / capX * 100;
    const removedCode = (m.removedByClass && m.removedByClass.CODE) || { bytes: 0, count: 0 };
    const codeSegs = m.segments.filter(function (x) { return x.kind !== 'gap' && x.memClass === 'CODE'; });
    const constSegs = m.segments.filter(function (x) { return x.kind !== 'gap' && x.memClass === 'CONST'; });
    const xSegs = m.segments.filter(function (x) { return x.kind !== 'gap' && x.space === 'X'; });
    const iLast = m.internal.lastByte !== null ? hex(m.internal.lastByte, 2) : '—';
    const cLast = m.spaces.C.maxAddress ? hex(m.spaces.C.maxAddress, 4) : '0000';
    const xLast = m.spaces.X.maxAddress ? hex(m.spaces.X.maxAddress, 4) : '0000';
    const metrics =
      '<section class="metrics-grid">' +
        metricCard('program','layers','程序存储','ROM', fmtInt(s.programBytes) + '<small>B</small>',
          '<span><b>CODE</b> ' + fmtInt(s.codeBytes) + ' B</span><span><b>CONST</b> ' + fmtInt(s.constBytes) + ' B</span>',
          '<i style="width:' + (pcode / capC * 100).toFixed(4) + '%"></i><i style="width:' + (pconst / capC * 100).toFixed(4) + '%;background:var(--const)"></i>',
          '64 KiB 代码空间', programPct.toFixed(2) + '%', 'memory', 'C') +
        metricCard('internal','cpu','内部 RAM','DATA', fmtInt(pdataBytes) + '<small>B</small><span class="plus">+</span><span class="fraction">' + pdataBits + '</span><small>bit</small>',
          '<span><b>DATA</b> ' + fmtInt(s.dataBytes) + ' B</span><span><b>IDATA</b> ' + fmtInt(s.idataBytes) + ' B</span><span><b>BIT</b> ' + fmtInt(s.bitCount) + ' 位</span>',
          '<i style="width:' + internalPct.toFixed(3) + '%"></i>',
          '物理跨度 ' + s.internalPhysicalBytes + ' B · I:0000–' + iLast, internalPct.toFixed(1) + '%', 'memory', 'I') +
        metricCard('xdata','map','外部 RAM','XDATA', fmtInt(s.xdataBytes) + '<small>B</small>',
          '<span><b>' + xSegs.length + '</b> 个 XDATA 段</span><span>含 Overlay 保留区 <b>' + fmtInt(s.overlayReservedXdata) + ' B</b></span>',
          '<i style="width:max(3px,' + xdataPct.toFixed(3) + '%)"></i>',
          '64 KiB 外部数据空间', xdataPct.toFixed(3) + '%', 'memory', 'X') +
        metricCard('removed','flag','已移除段','REMOVEUNUSED', fmtInt(s.removedBytes) + '<small>B</small>',
          '<span><b>' + s.removedSegmentCount + '</b> 个未被引用的段</span><span>已从最终镜像中剔除</span>',
          '<i style="width:' + (s.removedBytes / (s.programBytes + s.removedBytes) * 100).toFixed(2) + '%"></i>',
          '回收量 / 移除前程序体积', '-' + fmtInt(s.removedBytes) + ' B', 'memory', 'REMOVED') +
      '</section>';

    const spacePanel =
      '<section class="panel">' +
        '<div class="panel-head"><div><h2>地址空间占用</h2><p>统一按 8051 物理空间观察：CODE 与 CONST 共用 C:，DATA、IDATA、BIT 共用 I:。</p></div>' +
        '<button class="panel-action" data-goto="memory">打开地址地图 ' + icon('arrow') + '</button></div>' +
        '<div class="panel-body space-list">' +
          overviewSpaceRow('C','C:','CODE + CONST','C:0000–' + cLast, s.programBytes, capC, s.programBytes / capC * 100,
            '<span><i></i>CODE <b>' + fmtInt(s.codeBytes) + ' B</b></span><span><i class="c-const"></i>CONST <b>' + fmtInt(s.constBytes) + ' B</b></span><span>空闲 <b>' + fmtInt(capC - s.programBytes) + ' B</b></span>', renderSpaceSummaryTrack('C')) +
          overviewSpaceRow('I','I:','内部 RAM','I:0000–' + iLast, s.internalPhysicalBytes, 256, internalPct,
            '<span><i class="c-data"></i>DATA <b>' + fmtInt(s.dataBytes) + ' B</b></span><span><i class="c-idata"></i>IDATA <b>' + fmtInt(s.idataBytes) + ' B</b></span><span><i class="c-bit"></i>BIT <b>' + fmtInt(s.bitCount) + ' bit</b></span><span>物理已分配 <b>' + s.internalPhysicalBytes + ' B</b></span>', renderSpaceSummaryTrack('I')) +
          overviewSpaceRow('X','X:','外部数据 RAM','X:0000–' + xLast, s.xdataBytes, capX, xdataPct,
            '<span><i class="c-xdata"></i>XDATA <b>' + fmtInt(s.xdataBytes) + ' B</b></span><span>空闲 <b>' + fmtInt(capX - s.xdataBytes) + ' B</b></span><span>Overlay 保留 <b>' + fmtInt(s.overlayReservedXdata) + ' B</b></span>', renderSpaceSummaryTrack('X')) +
        '</div>' +
      '</section>';

    const compilers = [];
    m.inputModules.forEach(function (mod) {
      if (mod.kind === 'object' && mod.compiler && !compilers.some(function (c) { return c.name === mod.compiler && c.version === mod.compilerVersion; })) compilers.push({ name: mod.compiler, version: mod.compilerVersion });
    });
    compilers.sort(function (a, b) { return (a.name === 'C51' ? -1 : 1) - (b.name === 'C51' ? -1 : 1) || a.name.localeCompare(b.name); });
    const compilerText = compilers.length ? compilers[0].name + (compilers[0].version ? ' V' + compilers[0].version : '') + (compilers.length > 1 ? '  +' + (compilers.length - 1) : '') : '—';
    const compilerFull = compilers.map(function (c) { return c.name + (c.version ? ' V' + c.version : ''); }).join(' · ') || '—';
    const statusClass = m.linkStatus.errors ? 'is-error' : m.linkStatus.warnings ? 'is-warn' : '';
    const statusTitle = m.linkStatus.complete ? (m.linkStatus.errors || m.linkStatus.warnings ? '链接完成，但存在诊断信息' : '链接完成，输出通过校验') : '未找到链接完成行';
    const statusSub = m.linkStatus.complete ? m.linkStatus.warnings + ' 个警告 · ' + m.linkStatus.errors + ' 个错误 · ' + (m.invocation.flags.join(' ') || '默认选项') : '文件末尾没有 LX51 RUN COMPLETE 记录';
    const okAudits = m.audit.filter(function (a) { return a.ok; }).length;
    const buildPanel =
      '<section class="panel">' +
        '<div class="link-state"><div class="link-hero ' + statusClass + '"><span class="link-hero-icon">' + icon(m.linkStatus.warnings || m.linkStatus.errors ? 'info' : 'check') + '</span><div><strong>' + statusTitle + '</strong><span>' + esc(statusSub) + '</span></div></div>' +
          '<div class="spec-grid">' +
            specItem('TARGET CPU', m.target.cpuMode || '8051') + specItem('MEMORY MODEL', m.target.memoryModel || '—') +
            specItem('COMPILERS', compilerText, compilerFull) + specItem('LINKER', 'LX51 V' + m.fileInfo.version) +
            specItem('BUILD TIME', m.fileInfo.timestamp || '—') + specItem('OUTPUT IMAGE', m.outputModule.file || '—') +
          '</div>' +
        '</div>' +
        '<button class="audit-strip" data-action="audit"><span>' + icon(okAudits === m.audit.length ? 'shield' : 'info') + (okAudits === m.audit.length ? '体积一致性校验全部通过' : '存在体积一致性差异，点击复核') + '</span><b>' + okAudits + ' / ' + m.audit.length + ' checks</b></button>' +
      '</section>';

    const topModules = m.modules.slice().sort(function (a, b) { return b.programBytes - a.programBytes; }).filter(function (x) { return x.programBytes > 0; }).slice(0, 7);
    const maxProgram = topModules.length ? topModules[0].programBytes : 1;
    const totalProgram = m.summary.programBytes || 1;
    let moduleRows = '';
    topModules.forEach(function (mod, i) {
      const w = mod.programBytes / maxProgram * 100;
      const codePart = mod.programBytes ? mod.code / mod.programBytes * w : 0;
      const constPart = mod.programBytes ? mod.const / mod.programBytes * w : 0;
      moduleRows += '<div class="rank-row" data-module="' + esc(mod.id) + '"><span class="rank-index">' + String(i + 1).padStart(2, '0') + '</span>' +
        '<span class="rank-name"><strong>' + esc(mod.label) + '</strong><small>' + esc(mod.compiler || (mod.kind === 'system' ? 'linker / runtime' : 'module')) + (mod.removedCount ? ' · 移除 ' + mod.removedCount + ' 段' : '') + '</small></span>' +
        '<span class="rank-track"><i class="m-code" style="width:' + codePart.toFixed(3) + '%"></i><i class="m-const" style="width:' + constPart.toFixed(3) + '%"></i></span>' +
        '<span class="rank-value"><strong>' + fmtInt(mod.programBytes) + ' B</strong><small>' + (mod.programBytes / totalProgram * 100).toFixed(1) + '% 程序区</small></span></div>';
    });
    const topPanel =
      '<section class="panel"><div class="panel-head"><div><h2>模块程序体积排行</h2><p>CODE 与 CONST 合计；点击任意模块查看段级明细。</p></div><button class="panel-action" data-goto="modules">全部 ' + m.modules.length + ' 个模块 ' + icon('arrow') + '</button></div>' +
      '<div class="panel-body" style="padding:0"><div class="rank-list">' + moduleRows + '</div>' +
      '<div class="rank-legend" style="padding:0 22px 16px 56px"><span><i style="background:var(--code)"></i>CODE 机器码</span><span><i style="background:var(--const)"></i>CONST 常量</span><span>条长按最大模块归一化</span></div></div></section>';

    const biggest = m.segments.filter(function (x) { return x.kind !== 'gap' && x.memClass === 'CODE'; }).sort(function (a, b) { return b.bytes - a.bytes; })[0];
    const biggestRemoved = m.removed.slice().sort(function (a, b) { return b.bytes - a.bytes; })[0];
    const demand = m.overlay.xdataUsers.reduce(function (n, row) { return n + row.xdataGroup.stop.address - row.xdataGroup.start.address + 1; }, 0);
    const reserved = m.summary.overlayReservedXdata;
    const saved = Math.max(0, demand - reserved);
    let peakCount = 0;
    if (reserved) {
      const grp = m.segments.find(function (x) { return x.kind === 'linker-group' && x.memClass === 'XDATA'; });
      if (grp) for (let a = grp.start.address; a <= grp.stopAddress; a++) {
        const c = m.overlay.xdataUsers.filter(function (r) { return a >= r.xdataGroup.start.address && a <= r.xdataGroup.stop.address; }).length;
        if (c > peakCount) peakCount = c;
      }
    }
    const insights =
      '<section class="panel"><div class="panel-head"><div><h2>自动洞察</h2><p>从链接结果中直接提取的三个工程信号。</p></div><span class="meta-pill">' + icon('spark') + '由 map 计算</span></div>' +
      '<div class="insight-stack">' +
        (biggest ? '<button class="insight-card ins-blue" data-insight-seg="' + biggest.index + '"><span class="insight-icon">' + icon('code') + '</span><span class="insight-copy"><span class="insight-overline">CODE HOTSPOT</span><h3><code>' + esc(biggest.functionName || biggest.name) + '</code> 是最大的代码单元</h3><p>' + esc(biggest.ownerLabel) + ' · 占全部 CODE 的 <b>' + (biggest.bytes / Math.max(1, s.codeBytes) * 100).toFixed(1) + '%</b>。可优先检查其中的分支、查表与可复用逻辑。</p></span><span class="insight-stat"><strong>' + fmtInt(biggest.bytes) + ' B</strong><small>单段长度</small></span></button>' : '') +
        (biggestRemoved ? '<button class="insight-card ins-amber" data-goto-memory="REMOVED"><span class="insight-icon">' + icon('flag') + '</span><span class="insight-copy"><span class="insight-overline">UNUSED REMOVED</span><h3>LINKER 回收了 ' + fmtInt(s.removedBytes) + ' B 未引用空间</h3><p><code>' + esc(biggestRemoved.functionName || biggestRemoved.name) + '</code> 是最大的被移除函数（' + fmtInt(biggestRemoved.bytes) + ' B）。共移除 ' + s.removedSegmentCount + ' 段，未进入最终镜像。</p></span><span class="insight-stat"><strong>-' + fmtInt(s.removedBytes) + ' B</strong><small>' + s.removedSegmentCount + ' 个段</small></span></button>' : '<div class="insight-card ins-teal"><span class="insight-icon">' + icon('check') + '</span><span class="insight-copy"><span class="insight-overline">NO REMOVALS</span><h3>没有段被链接器移除</h3><p>本次 map 中没有 *DEL* 段记录，或链接时未启用 REMOVEUNUSED。</p></span></div>') +
        (reserved ? '<button class="insight-card ins-rose" data-action="open-overlay-reuse"><span class="insight-icon">' + icon('layers') + '</span><span class="insight-copy"><span class="insight-overline">OVERLAY REUSE</span><h3>' + s.overlayXdataUsers + ' 个函数共享 ' + reserved + ' B 的 XDATA 覆盖区</h3><p>若各自独占需要 ' + demand + ' B；按调用树重叠分配后只保留 ' + reserved + ' B，同一字节峰值被 ' + peakCount + ' 个函数上下文复用。</p></span><span class="insight-stat"><strong>-' + saved + ' B</strong><small>节省 ' + (saved / Math.max(1, demand) * 100).toFixed(0) + '% 需求</small></span></button>' : '') +
      '</div></section>';

    return pageHead('OVERVIEW / 内存总览', '固件空间一览',
      '<strong>' + esc(state.fileName) + '</strong> 的链接结果已转化为可追溯的体积画像。所有数字均从 map 段表重新汇总，并与链接器 Program Size 交叉校验。',
      linkStatusPill() + '<span class="meta-pill">' + icon('cpu') + esc(m.target.cpuMode || '8051') + '</span><span class="meta-pill">' + icon('layers') + esc(m.target.memoryModel || '—') + ' MODEL</span>') +
      metrics +
      '<div class="overview-grid">' + spacePanel + buildPanel + '</div>' +
      '<div class="overview-grid">' + topPanel + insights + '</div>';
  }

  function metricCard(tone, ico, label, small, valueHtml, subHtml, progressHtml, footLeft, footRight, goto, space) {
    return '<article class="metric-card tone-' + tone + '"><div class="metric-top"><span class="metric-icon">' + icon(ico) + '</span><span class="metric-label">' + label + '<small>' + small + '</small></span>' +
      '<button class="metric-arrow" data-goto-memory="' + space + '" aria-label="查看 ' + label + ' 地址地图">' + icon('arrow') + '</button></div>' +
      '<div class="metric-value">' + valueHtml + '</div><div class="metric-sub">' + subHtml + '</div>' +
      '<div class="metric-progress">' + progressHtml + '</div><div class="metric-foot"><span>' + footLeft + '</span><b>' + footRight + '</b></div></article>';
  }
  function overviewSpaceRow(id, tag, title, range, used, capacity, pct, caption, trackHtml) {
    return '<div class="space-row"><div class="space-row-head"><div class="space-row-title"><span class="space-tag ' + id.toLowerCase() + '">' + tag + '</span><strong>' + title + '</strong><small>' + range + '</small></div>' +
      '<div class="space-row-numbers"><strong>' + fmtInt(used) + ' B</strong><span>/ ' + fmtInt(capacity) + ' B' + (tag === 'I:' ? ' · 物理' : '') + '</span></div></div>' +
      '<div class="space-track">' + trackHtml + '</div><div class="space-caption">' + caption + '<span>利用率 <b>' + pct.toFixed(pct < 1 ? 3 : 2) + '%</b></span></div></div>';
  }
  function specItem(label, value, title) { return '<div class="spec-item"><span>' + esc(label) + '</span><strong title="' + esc(title || value) + '">' + esc(value) + '</strong></div>'; }

  // ---------------------------------------------------------------------------
  // Address map
  // ---------------------------------------------------------------------------
  function memoryWindow(space) {
    if (state.memory.windows[space]) return state.memory.windows[space];
    const m = state.model;
    const list = m.segments.filter(function (s) { return s.space === space && s.kind !== 'gap'; });
    const max = list.length ? Math.max.apply(null, list.map(function (s) { return s.stopAddress + 1; })) : 1;
    const capacity = m.spaces[space].capacity || 65536;
    const fitEnd = Math.min(capacity, niceHexCeil(max));
    state.memory.windows[space] = { start: 0, end: fitEnd, fitStart: 0, fitEnd: fitEnd, capacity: capacity };
    return state.memory.windows[space];
  }
  function clampWindow(win, start, end) {
    let span = Math.max(8, Math.min(win.capacity, end - start));
    let s = start, e = s + span;
    if (s < 0) { s = 0; e = span; }
    if (e > win.capacity) { e = win.capacity; s = e - span; }
    win.start = s; win.end = e;
  }

  function renderMemory() {
    const m = state.model, s = m.summary, sp = state.memory.space;
    const cLast = m.spaces.C.maxAddress ? hex(m.spaces.C.maxAddress, 4) : '0000';
    const xLast = m.spaces.X.maxAddress ? hex(m.spaces.X.maxAddress, 4) : '0000';
    const iLast = m.internal.lastByte !== null ? hex(m.internal.lastByte, 4) : '0000';
    const tabs = [
      { id: 'C', icon: 'code', title: 'CODE + CONST', sub: 'C:0000–' + cLast + ' · ' + fmtInt(s.programBytes) + ' B' },
      { id: 'I', icon: 'cpu', title: '内部 RAM', sub: 'I:0000–' + iLast + ' · ' + s.internalPhysicalBytes + ' / 256 B' },
      { id: 'X', icon: 'map', title: 'XDATA', sub: 'X:0000–' + xLast + ' · ' + fmtInt(s.xdataBytes) + ' B' },
      { id: 'REMOVED', icon: 'flag', title: '已移除段', sub: s.removedSegmentCount + ' 段 · ' + fmtInt(s.removedBytes) + ' B 可回收' }
    ];
    let html = pageHead('MEMORY MAP / 地址地图', '每一字节落在哪里',
      '在真实地址轴上定位函数、常量与变量；内部 RAM 以 256 字节格阵展示 DATA、IDATA 与 BIT 的物理叠加。点击任意段可追溯到符号与源码行。',
      linkStatusPill() + '<span class="meta-pill">' + icon('layers') + 'C / I / X 三个物理空间</span>');
    html += '<div class="space-tabs">';
    tabs.forEach(function (t) {
      html += '<button class="space-tab' + (sp === t.id ? ' is-active' : '') + '" data-space="' + t.id + '"><span class="space-tab-icon">' + icon(t.icon) + '</span><span class="space-tab-copy"><strong>' + t.title + '</strong><small>' + t.sub + '</small></span><span class="space-tab-arrow">' + icon('arrow') + '</span></button>';
    });
    html += '</div>';
    if (sp === 'I') html += renderRamPanel();
    else if (sp === 'REMOVED') html += renderRemovedPanel();
    else html += renderAddressPanel(sp);
    html += renderMemoryTable();
    return html;
  }

  function renderAddressPanel(space) {
    const m = state.model;
    const isCode = space === 'C';
    const count = m.segments.filter(function (x) { return x.space === space && x.kind !== 'gap'; }).length;
    const used = isCode ? m.summary.programBytes : m.summary.xdataBytes;
    const maxAddr = m.spaces[space].maxAddress || 0;
    const title = isCode ? '程序地址空间' : '外部数据地址空间';
    const badge = isCode ? 'C: · CODE + CONST' : 'X: · XDATA';
    const firstCell = isCode ? m.summary.codeBytes : m.summary.xdataBytes;
    return '<section class="panel map-panel">' +
      '<div class="map-panel-head"><div><div class="map-panel-title"><h2>' + title + '</h2>' + classBadge(isCode ? 'CODE' : 'XDATA', badge) + '</div><p>矩形宽度严格对应段长度与地址；滚轮缩放观察小函数，拖动平移，点击打开详情。</p></div>' +
      '<div class="map-tools"><button class="icon-btn" data-map-zoom="out" title="缩小" aria-label="缩小">' + icon('minus') + '</button><span class="zoom-readout" id="zoom-readout">100%</span><button class="icon-btn" data-map-zoom="in" title="放大" aria-label="放大">' + icon('plus') + '</button><button class="icon-btn" data-map-zoom="fit" title="适应全部" aria-label="适应全部">' + icon('fit') + '</button></div></div>' +
      '<div class="address-shell"><div class="address-viewport" id="address-viewport" data-space="' + space + '"><svg id="address-svg" viewBox="0 0 1000 164" role="img" aria-label="' + title + '比例地址图"></svg><div class="map-tooltip" id="map-tooltip" hidden></div></div>' +
      '<div class="address-hint"><span><kbd>滚轮</kbd> 以指针为中心缩放</span><span><kbd>拖动</kbd> 平移窗口 · <kbd>双击</kbd> 放大 · 选择段后可在下方表格核对精确边界</span></div></div>' +
      '<div class="map-context">' +
        '<div class="context-cell"><span>已分配体积</span><strong>' + fmtInt(used) + ' B</strong></div>' +
        '<div class="context-cell"><span>有效地址范围</span><strong>0x0000 – 0x' + hex(maxAddr, 4) + '</strong></div>' +
        '<div class="context-cell"><span>有效段数量</span><strong>' + count + ' segments</strong></div>' +
        '<div class="context-cell"><span>主要组成</span><strong>' + (isCode ? 'CODE ' + fmtInt(firstCell) + ' B · CONST ' + fmtInt(m.summary.constBytes) + ' B' : 'XDATA ' + fmtInt(used) + ' B · 含 Overlay ' + fmtInt(m.summary.overlayReservedXdata) + ' B') + '</strong></div>' +
      '</div></section>';
  }

  function renderAddressMap(space) {
    const m = state.model;
    const viewport = $('#address-viewport');
    if (!viewport) return;
    const svg = $('#address-svg');
    const width = Math.max(420, Math.round(viewport.clientWidth || 1000));
    const H = 164, left = 19, right = width - 19, top = 64, barH = 48;
    const win = memoryWindow(space);
    const span = win.end - win.start;
    const x = function (addr) { return left + (addr - win.start) / span * (right - left); };
    svg.setAttribute('viewBox', '0 0 ' + width + ' ' + H);
    let out = '<defs><pattern id="gapHatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="#eef2f5"/><line x1="0" y1="0" x2="0" y2="6" stroke="#c9d3dd" stroke-width="1.4"/></pattern></defs>';
    out += '<rect x="' + left + '" y="' + (top - 4) + '" width="' + (right - left) + '" height="' + (barH + 8) + '" rx="10" fill="#f2f5f8" stroke="#dde5eb"/>';
    out += '<rect class="lane-base" x="' + left + '" y="' + top + '" width="' + (right - left) + '" height="' + barH + '" rx="7"/>';
    const rawStep = span / 6;
    const step = niceHexCeil(rawStep);
    const firstTick = Math.ceil((win.start - 1e-7) / step) * step;
    for (let a = firstTick; a <= win.end + 1e-7; a += step) {
      const px = x(a);
      out += '<line x1="' + px.toFixed(1) + '" y1="30" x2="' + px.toFixed(1) + '" y2="' + (top + barH + 8) + '" stroke="#dfe6ec" stroke-width="1" stroke-dasharray="2 4"/>';
      out += '<line class="axis-tick" x1="' + px.toFixed(1) + '" y1="24" x2="' + px.toFixed(1) + '" y2="31"/>';
      out += '<text class="axis-label" x="' + px.toFixed(1) + '" y="17" text-anchor="middle">' + hex(Math.round(a), 4) + 'h</text>';
    }
    out += '<line class="axis-line" x1="' + left + '" y1="31" x2="' + right + '" y2="31"/>';
    const list = m.segments.filter(function (s) { return s.space === space; }).sort(function (a, b) { return a.start.address - b.start.address; });
    list.forEach(function (seg) {
      const bytes = seg.kind === 'gap' ? Math.max(0, seg.endBit - seg.startBit + 1) / 8 : seg.bytes;
      if (!(bytes > 0)) return;
      const a0 = seg.start.address, a1 = a0 + bytes;
      if (a1 <= win.start || a0 >= win.end) return;
      const x1 = x(Math.max(a0, win.start)), x2 = x(Math.min(a1, win.end));
      const w = Math.max(1.1, x2 - x1);
      if (seg.kind === 'gap') {
        out += '<rect class="gap-pattern" x="' + x1.toFixed(2) + '" y="' + top + '" width="' + w.toFixed(2) + '" height="' + barH + '" rx="2"><title>' + esc(seg.name) + '</title></rect>';
        return;
      }
      const selected = state.selectedSegment === seg.index;
      const fill = classColor(seg.memClass);
      out += '<rect class="segment-rect' + (selected ? ' is-selected' : '') + '" data-index="' + seg.index + '" x="' + x1.toFixed(2) + '" y="' + top + '" width="' + w.toFixed(2) + '" height="' + barH + '" rx="' + Math.min(3, w / 3).toFixed(1) + '" fill="' + fill + '"><title>' + esc(seg.name) + '</title></rect>';
      let label = seg.functionName || seg.moduleHint || (seg.kind === 'runtime' ? 'C51 runtime' : seg.name.replace(/^\?|\?$/g, ''));
      if (seg.role === 'constant') label = 'CONST · ' + label;
      if (seg.kind === 'register-bank') label = 'REG BANK 0';
      if (w >= 44 && label) {
        const maxChars = Math.max(3, Math.floor((w - 12) / 6.1));
        const clipped = label.length > maxChars ? label.slice(0, Math.max(1, maxChars - 1)) + '…' : label;
        out += '<text class="segment-label" x="' + (x1 + 7).toFixed(1) + '" y="' + (top + 28) + '">' + esc(clipped) + '</text>';
      }
      out += '<rect class="hit-rect" data-map-hit="' + seg.index + '" x="' + Math.max(left, x1 - 3).toFixed(2) + '" y="' + (top - 1) + '" width="' + Math.min(right - Math.max(left, x1 - 3), Math.max(8, w + 6)).toFixed(2) + '" height="' + (barH + 2) + '"/>';
    });
    svg.innerHTML = out;
    const readout = $('#zoom-readout');
    if (readout) readout.textContent = Math.round((win.fitEnd - win.fitStart) / span * 100) + '%';
  }

  function zoomAddressMap(space, factor, anchor) {
    const win = memoryWindow(space);
    const span = win.end - win.start;
    const frac = anchor == null ? .5 : Math.max(0, Math.min(1, anchor));
    const anchorAddr = win.start + span * frac;
    const newSpan = Math.max(8, Math.min(win.capacity, span * factor));
    clampWindow(win, anchorAddr - newSpan * frac, anchorAddr + newSpan * (1 - frac));
    renderAddressMap(space);
  }
  function bindAddressMap(space) {
    const viewport = $('#address-viewport');
    if (!viewport) return;
    renderAddressMap(space);
    let drag = null, suppressMapClick = false;
    viewport.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      const win = memoryWindow(space);
      drag = { x: e.clientX, start: win.start, end: win.end, moved: false };
      viewport.classList.add('is-dragging');
      try { viewport.setPointerCapture(e.pointerId); } catch (_) {}
      const tip = $('#map-tooltip'); if (tip) tip.hidden = true;
    });
    viewport.addEventListener('pointermove', function (e) {
      if (drag) {
        const dx = e.clientX - drag.x;
        if (Math.abs(dx) > 2) drag.moved = true;
        const win = memoryWindow(space);
        const width = Math.max(1, viewport.clientWidth - 38);
        const shift = -dx / width * (drag.end - drag.start);
        clampWindow(win, drag.start + shift, drag.end + shift);
        renderAddressMap(space);
        return;
      }
      const hit = e.target.closest ? e.target.closest('[data-map-hit]') : null;
      const tip = $('#map-tooltip');
      if (!hit || !tip) { if (tip) tip.hidden = true; return; }
      const seg = state.model.segments[Number(hit.dataset.mapHit)];
      const rect = viewport.getBoundingClientRect();
      tip.innerHTML = '<strong>' + esc(seg.name) + '</strong><span>' + fmtAddressRange(seg) + ' · ' + fmtSegLength(seg) + '</span><em>' + esc(seg.memClass + ' · ' + seg.ownerLabel) + '</em>';
      tip.hidden = false;
      const tw = tip.offsetWidth || 240;
      tip.style.left = Math.max(tw / 2 + 8, Math.min(rect.width - tw / 2 - 8, e.clientX - rect.left)) + 'px';
      tip.style.top = (e.clientY - rect.top) + 'px';
    });
    function endDrag(e) {
      if (!drag) return;
      const wasMoved = drag.moved;
      if (wasMoved) { suppressMapClick = true; setTimeout(function () { suppressMapClick = false; }, 70); }
      drag = null;
      viewport.classList.remove('is-dragging');
      try { viewport.releasePointerCapture(e.pointerId); } catch (_) {}
    }
    viewport.addEventListener('pointerup', function (e) { endDrag(e); });
    viewport.addEventListener('pointercancel', function (e) { endDrag(e); });
    viewport.addEventListener('pointerleave', function () { const tip = $('#map-tooltip'); if (tip) tip.hidden = true; });
    viewport.addEventListener('wheel', function (e) {
      e.preventDefault();
      const rect = viewport.getBoundingClientRect();
      const frac = (e.clientX - rect.left - 19) / Math.max(1, rect.width - 38);
      zoomAddressMap(space, e.deltaY < 0 ? 0.82 : 1.22, frac);
    }, { passive: false });
    viewport.addEventListener('dblclick', function (e) {
      if (e.target.closest && e.target.closest('[data-map-hit]')) return;
      const rect = viewport.getBoundingClientRect();
      zoomAddressMap(space, 0.55, (e.clientX - rect.left - 19) / Math.max(1, rect.width - 38));
    });
    viewport.addEventListener('click', function (e) {
      if (suppressMapClick) return;
      const hit = e.target.closest ? e.target.closest('[data-map-hit]') : null;
      if (hit) openSegmentDrawer(Number(hit.dataset.mapHit));
    });
  }

  function renderRamPanel() {
    const m = state.model, s = m.summary;
    let cells = '';
    for (let a = 0; a < 256; a++) {
      const occ = m.internal.occupied.get(a);
      let cls = '', label = '—';
      if (occ) {
        if (occ.byteSegments.length) {
          const seg = m.segments[occ.byteSegments[0]];
          cls = 'is-' + classCss(seg.memClass);
          label = seg.memClass;
        } else if (occ.bits) { cls = 'is-bit'; label = 'BIT'; }
        if (occ.bits && occ.byteSegments.length) cls = 'is-mixed';
        if (occ.bits) cls += ' has-bits';
      }
      cells += '<button class="ram-cell ' + cls + '" data-ram-byte="' + a + '" aria-label="I:0x' + hex(a, 2) + '">' + hex(a, 2) + '</button>';
    }
    let axis = '';
    for (let i = 0; i < 16; i++) axis += '<span>' + hex(i, 2) + '</span>';
    return '<section class="panel map-panel">' +
      '<div class="map-panel-head"><div><div class="map-panel-title"><h2>内部 RAM 物理格阵</h2>' + classBadge('DATA', 'I: · 256 BYTES') + '</div><p>每格是一字节。DATA、IDATA、BIT 共享同一内部地址空间；粉点表示该字节中分配了位变量。</p></div>' +
      '<div style="text-align:right"><div style="font:700 20px/1.1 var(--mono);color:var(--ink)">' + s.internalPhysicalBytes + ' <span style="font-size:10px;color:var(--muted)">/ 256 B 已占用</span></div><div style="margin-top:2px;color:var(--faint);font:500 9px var(--mono)">物理跨度 ' + (s.internalPhysicalBytes / 256 * 100).toFixed(1) + '% · 逻辑计数 ' + fmtFixed(Math.floor(s.internalLogicalBits / 8), s.internalLogicalBits % 8) + '</div></div></div>' +
      '<div class="ram-explorer"><div class="ram-grid-wrap"><div class="ram-axis">' + axis + '</div><div class="ram-grid">' + cells + '</div></div>' +
      '<div class="ram-side"><p class="ram-note"><b>为什么要按物理格看？</b> LX51 的 Program Size 会把 BIT 记成“1 B + 3 bit”，而 DATA 与 BIT 实际共用字节地址。按物理字节去重后，本例占用 <b>I:0x0000–0x' + hex(m.internal.lastByte, 2) + '</b>，共 <b>' + s.internalPhysicalBytes + ' B</b>。</p>' +
      '<div class="legend-list"><div class="legend-item"><i style="--sw:#f97316"></i>DATA<span>直接寻址</span></div><div class="legend-item"><i style="--sw:#eab308"></i>IDATA<span>间接寻址</span></div><div class="legend-item"><i style="--sw:#ec4899"></i>BIT<span>位寻址区</span></div><div class="legend-item"><i style="--sw:#e2e8ee;border:1px solid #cbd5df"></i>Free<span>未分配</span></div></div>' +
      '<div class="ram-inspector" id="ram-inspector">' + ramInspectorHtml(0) + '</div></div></div></section>';
  }
  function ramInspectorHtml(a) {
    const m = state.model, occ = m.internal.occupied.get(a);
    if (!occ) return '<div class="ram-inspector-head"><strong>I:0x' + hex(a, 2) + '</strong><span>BYTE · UNALLOCATED</span></div><p>这个字节没有被当前 map 中的任何段占用。</p>';
    let items = '';
    occ.byteSegments.forEach(function (idx) {
      const seg = m.segments[idx];
      items += '<button class="ram-occ" data-open-seg="' + idx + '"><span>' + esc(seg.name) + '</span><small>' + esc(seg.memClass) + ' · ' + fmtSegLength(seg) + '</small></button>';
    });
    if (occ.bits) {
      const bitSegs = m.segments.filter(function (seg) {
        return seg.memClass === 'BIT' && seg.kind !== 'gap' && (occ.bits) && seg.start.address <= a && seg.stopAddress >= a;
      });
      bitSegs.forEach(function (seg) {
        items += '<button class="ram-occ" data-open-seg="' + seg.index + '"><span>' + esc(seg.name) + '</span><small>BIT · ' + fmtSegLength(seg) + '</small></button>';
      });
    }
    return '<div class="ram-inspector-head"><strong>I:0x' + hex(a, 2) + '</strong><span>' + (occ.bits ? 'BIT OVERLAY' : 'ALLOCATED') + '</span></div><div class="ram-occ-list">' + items + '</div>';
  }

  function renderRemovedPanel() {
    const m = state.model, s = m.summary;
    let code = 0, xd = 0;
    m.removed.forEach(function (x) { if (x.memClass === 'CODE') code += x.bytes; else if (x.memClass === 'XDATA') xd += x.bytes; });
    const top = m.removed.slice().sort(function (a, b) { return b.bytes - a.bytes; }).slice(0, 5);
    let chips = '';
    top.forEach(function (seg) { chips += '<button class="drawer-list-item" data-open-removed="' + seg.index + '"><span><strong>' + esc(seg.name) + '</strong><small>' + esc(seg.ownerLabel) + '</small></span><span>−' + fmtInt(seg.bytes) + ' B</span></button>'; });
    return '<section class="panel map-panel"><div class="map-panel-head"><div><div class="map-panel-title"><h2>LINKER 已移除的段</h2>' + classBadge('removed', 'REMOVEUNUSED') + '</div><p>这些段没有分配地址，因此不会出现在有效地址图中。它们的长度可用于评估裁剪掉的死代码与未被引用的数据。</p></div></div>' +
      '<div class="map-context">' +
        '<div class="context-cell"><span>被移除段</span><strong>' + s.removedSegmentCount + ' segments</strong></div>' +
        '<div class="context-cell"><span>回收总量</span><strong>' + fmtInt(s.removedBytes) + ' B</strong></div>' +
        '<div class="context-cell"><span>按类别</span><strong>CODE ' + fmtInt(code) + ' B · XDATA ' + fmtInt(xd) + ' B</strong></div>' +
        '<div class="context-cell"><span>对应公开符号</span><strong>' + s.removedSymbolCount + ' removed symbols</strong></div>' +
      '</div><div class="ram-explorer" style="grid-template-columns:minmax(0,1fr) minmax(0,1fr)"><div><p class="ram-note"><b>最大的 5 个已移除段</b> 点击任意条目查看归属与长度。</p><div class="drawer-list">' + chips + '</div></div>' +
      '<div><p class="ram-note"><b>如何解读回收量？</b> 链接命令包含 <code>' + esc(m.invocation.flags.join(' ') || '未检测到显式移除选项') + '</code>，LX51 按可达性移除了 ' + s.removedSegmentCount + ' 个段。被移除函数的源码可能仍在工程中，但当前镜像不会占用程序或数据空间。</p><div class="drawer-note">若这些函数需要由中断向量、函数指针或外部工具动态调用，请确认链接器已从对应符号或保留段识别到引用。</div></div></div></section>';
  }

  // ---------------------------------------------------------------------------
  // Memory table
  // ---------------------------------------------------------------------------
  function renderMemoryTable() {
    const rows = getMemoryRows();
    const sp = state.memory.space;
    const title = sp === 'REMOVED' ? '已移除段明细' : ({ C: 'C: 程序与常量段', I: 'I: 内部 RAM 段', X: 'X: 外部数据段' })[sp];
    const columns = [
      ['start', '起始地址'], ['stop', '结束地址'], ['length', '长度'], ['memClass', '类别'], ['name', '段名称 / 语义'], ['owner', '所属模块']
    ];
    let head = '';
    columns.forEach(function (c) {
      const sorted = state.memory.sortKey === c[0];
      head += '<th data-mem-sort="' + c[0] + '" class="' + (sorted ? 'is-sorted' : '') + '">' + c[1] + '<span class="sort-mark">' + (sorted ? (state.memory.sortDir > 0 ? '▲' : '▼') : '') + '</span></th>';
    });
    let body = '';
    rows.forEach(function (row) {
      const seg = row.seg;
      const selected = !seg.removed && state.selectedSegment === seg.index;
      const owner = row.owner;
      body += '<tr class="' + (seg.removed ? 'is-removed ' : '') + (selected ? 'is-selected' : '') + '" data-memory-row="' + row.kind + ':' + row.index + '">' +
        '<td class="num">' + esc(row.start) + '</td><td class="num">' + esc(row.stop) + '</td><td class="num">' + esc(row.length) + '</td><td>' + classBadge(row.cls, seg.memClass) + '</td>' +
        '<td><div class="mono-main" title="' + esc(seg.name) + '">' + esc(seg.name) + '</div><span class="sub-line">' + esc(row.role) + '</span></td>' +
        '<td class="owner-cell" title="' + esc(owner) + '"><span class="kind-dot ' + (seg.removed ? 'removed' : (seg.ownerPseudo ? 'system' : '')) + '"></span>' + esc(owner) + '</td></tr>';
    });
    return '<section class="panel table-panel"><div class="table-toolbar"><div class="table-toolbar-left"><span class="table-toolbar-title">' + title + '</span><span class="table-count">' + rows.length + ' / ' + (state.memory.query ? allMemoryRowsCount() : rows.length) + ' 条</span></div>' +
      '<div class="searchbox' + (state.memory.query ? ' has-value' : '') + '">' + icon('search') + '<input id="memory-search" type="search" autocomplete="off" placeholder="搜索段名、函数或模块…" value="' + esc(state.memory.query) + '" aria-label="搜索内存段"><button class="search-clear" data-clear-search="memory" aria-label="清空搜索">' + icon('close') + '</button></div></div>' +
      (rows.length ? '<div class="table-scroll"><table class="data-table"><thead><tr>' + head + '</tr></thead><tbody>' + body + '</tbody></table></div>' : '<div class="empty-state">' + icon('search') + '<strong>没有匹配的段</strong><span>试试函数名、模块名或内存类别，例如 APP_HANDLER、TK、XDATA。</span></div>') + '</section>';
  }
  function allMemoryRowsCount() {
    return state.memory.space === 'REMOVED' ? state.model.removed.length : state.model.segments.filter(function (s) { return s.space === state.memory.space && s.kind !== 'gap'; }).length;
  }
  function getMemoryRows() {
    const m = state.model, q = state.memory.query.trim().toLowerCase(), sp = state.memory.space;
    let rows = [];
    if (sp === 'REMOVED') {
      rows = m.removed.map(function (seg) {
        return { kind: 'removed', index: seg.index, seg: seg, start: '*DEL*', stop: '—', length: fmtSegLength(seg), startVal: -1, stopVal: -1, lengthVal: segSize(seg), memClass: seg.memClass, name: seg.name.toLowerCase(), owner: seg.ownerLabel };
      });
    } else {
      rows = m.segments.filter(function (seg) { return seg.space === sp && seg.kind !== 'gap'; }).map(function (seg) {
        return { kind: 'active', index: seg.index, seg: seg, start: '0x' + hex(seg.start.address, 4) + (seg.start.bit !== null ? '.' + seg.start.bit : ''), stop: seg.memClass === 'BIT' || seg.kind === 'gap' ? '0x' + hex(seg.stopAddress, 4) + '.' + (seg.stopAddress === seg.stop.address ? seg.stop.bit : (seg.stopAddress * 8 + 7 >= seg.endBit ? (seg.endBit % 8) : 7)) : '0x' + hex(seg.stopAddress, 4), length: fmtSegLength(seg), startVal: seg.start.address + (seg.start.bit || 0) / 8, stopVal: seg.stopAddress + ((seg.stop && seg.stop.bit) || 0) / 8, lengthVal: segSize(seg), memClass: seg.memClass, name: seg.name.toLowerCase(), owner: seg.ownerLabel, role: seg.roleLabel + (seg.functionName ? ' · ' + seg.functionName : '') };
      });
    }
    rows.forEach(function (r) { r.role = r.role || r.seg.roleLabel + (r.seg.functionName ? ' · ' + r.seg.functionName : ''); });
    if (q) rows = rows.filter(function (r) { return (r.name + ' ' + r.owner + ' ' + r.memClass + ' ' + r.role).toLowerCase().includes(q); });
    const key = state.memory.sortKey, dir = state.memory.sortDir;
    rows.sort(function (a, b) {
      let av, bv;
      if (key === 'start') { av = a.startVal; bv = b.startVal; }
      else if (key === 'stop') { av = a.stopVal; bv = b.stopVal; }
      else if (key === 'length') { av = a.lengthVal; bv = b.lengthVal; }
      else if (key === 'memClass') { av = a.memClass; bv = b.memClass; }
      else if (key === 'owner') { av = a.owner; bv = b.owner; }
      else { av = a.name; bv = b.name; }
      if (typeof av === 'string') return av.localeCompare(bv) * dir;
      return (av - bv) * dir;
    });
    return rows;
  }

  // ---------------------------------------------------------------------------
  // Modules
  // ---------------------------------------------------------------------------
  function metricValueForModule(mod, metric) {
    if (metric === 'ram') return mod.ramBytes;
    if (metric === 'removed') return mod.removedBytes;
    return mod.programBytes;
  }
  function fmtMaybeFraction(n) {
    if (Math.abs(n - Math.round(n)) < 1e-6) return fmtInt(Math.round(n));
    return Number(n).toFixed(1);
  }
  function getFilteredModules() {
    const q = state.modules.query.trim().toLowerCase();
    let list = state.model.modules.slice();
    if (q) list = list.filter(function (mod) { return (mod.label + ' ' + mod.id + ' ' + mod.compiler + ' ' + mod.kind).toLowerCase().includes(q); });
    const key = state.modules.sortKey, dir = state.modules.sortDir;
    list.sort(function (a, b) {
      let av, bv;
      if (key === 'name') { av = a.label.toLowerCase(); bv = b.label.toLowerCase(); return av.localeCompare(bv) * dir; }
      if (key === 'compiler') { av = (a.compiler || '') + (a.compilerVersion || ''); bv = (b.compiler || '') + (b.compilerVersion || ''); return av.localeCompare(bv) * dir; }
      if (key === 'program') { av = a.programBytes; bv = b.programBytes; }
      else if (key === 'removed') { av = a.removedBytes; bv = b.removedBytes; }
      else av = metricValueForModule(a, key), bv = metricValueForModule(b, key);
      return (av - bv) * dir || a.label.localeCompare(b.label);
    });
    return list;
  }
  function renderModules() {
    const m = state.model, s = m.summary;
    const sourceMods = m.modules.filter(function (x) { return x.kind === 'object'; });
    const libMods = m.modules.filter(function (x) { return x.kind === 'library'; });
    const topProgram = m.modules.slice().sort(function (a, b) { return b.programBytes - a.programBytes; })[0];
    const topSource = sourceMods.slice().sort(function (a, b) { return b.programBytes - a.programBytes; })[0];
    const totalProgram = m.summary.programBytes || 1;
    const metric = state.modules.metric;
    const metricNames = { program: '程序体积', ram: 'RAM 逻辑占用', removed: '已移除体积' };
    const facts =
      '<div class="modules-facts">' +
        factCard('modules', '#2563eb', '源码对象模块', sourceMods.length + ' 个 object', '编译器：' + esc(Array.from(new Set(sourceMods.map(function (x) { return x.compiler; }).filter(Boolean))).join(' / ') || '—')) +
        factCard('layers', '#7c3aed', '静态库与运行时', (libMods.length + m.modules.filter(function (x) { return x.kind === 'system'; }).length) + ' 个贡献单元', libMods.length ? basenameSafe(libMods[0].label) + ' 等' : '仅运行时') +
        factCard('code', '#0f766e', '最大源码模块', topSource ? topSource.label : '—', topSource ? fmtInt(topSource.programBytes) + ' B · 占程序区 ' + (topSource.programBytes / totalProgram * 100).toFixed(1) + '%' : '') +
        factCard('flag', '#64748b', 'REMOVEUNUSED 回收', fmtInt(s.removedBytes) + ' B / ' + s.removedSegmentCount + ' 段', '最大回收：' + (sourceOrLibName(m)) ) +
      '</div>';
    let html = pageHead('MODULES / 模块贡献', '空间被哪些模块拿走了',
      '把每个已分配段归回到 object 或静态库，按程序区、RAM 与已移除体积比较贡献。归属基于 C51 段名约定；运行时与 Overlay 保留区单列为系统贡献单元。',
      linkStatusPill() + '<span class="meta-pill">' + icon('modules') + m.modules.length + ' 个贡献单元</span>');
    html += facts;
    // Chart
    const metricLabel = metricNames[metric];
    let bars = '';
    const chartMods = getFilteredModules().filter(function (x) { return metricValueForModule(x, metric) > 0; }).slice(0, 10);
    const maxVal = chartMods.length ? metricValueForModule(chartMods[0], metric) : 1;
    const totalVal = state.model.modules.reduce(function (n, x) { return n + metricValueForModule(x, metric); }, 0) || 1;
    chartMods.forEach(function (mod, i) {
      const val = metricValueForModule(mod, metric);
      const w = val / maxVal * 100;
      let fills = '';
      if (metric === 'program') {
        fills += '<i class="c-code" style="width:' + (mod.code / val * w).toFixed(3) + '%" title="CODE ' + fmtInt(mod.code) + ' B"></i>';
        fills += '<i class="c-const" style="width:' + (mod.const / val * w).toFixed(3) + '%" title="CONST ' + fmtInt(mod.const) + ' B"></i>';
      } else if (metric === 'ram') {
        fills += '<i class="c-xdata" style="width:' + (mod.xdata / val * w).toFixed(3) + '%" title="XDATA ' + fmtMaybeFraction(mod.xdata) + ' B"></i>';
        fills += '<i class="c-data" style="width:' + (mod.data / val * w).toFixed(3) + '%" title="DATA ' + fmtInt(mod.data) + ' B"></i>';
        fills += '<i class="c-idata" style="width:' + (mod.idata / val * w).toFixed(3) + '%" title="IDATA ' + fmtInt(mod.idata) + ' B"></i>';
        fills += '<i class="c-bit" style="width:' + ((mod.bit / 8) / val * w).toFixed(3) + '%" title="BIT ' + fmtInt(mod.bit) + ' bit"></i>';
      } else {
        fills += '<i class="c-removed" style="width:' + w.toFixed(3) + '%"></i>';
      }
      bars += '<div class="module-bar-row" data-module="' + esc(mod.id) + '"><span class="rank-index">' + String(i + 1).padStart(2, '0') + '</span><span class="module-bar-name" title="' + esc(mod.label) + '">' + esc(mod.label) + '<small>' + esc(mod.compiler || (mod.kind === 'system' ? 'system' : mod.kind)) + '</small></span><span class="module-bar-track">' + fills + '</span><span class="module-bar-number">' + fmtMaybeFraction(val) + ' B<small>' + (val / totalVal * 100).toFixed(1) + '% · ' + metricLabel + '</small></span></div>';
    });
    const legends = { program: '<span><i class="c-code"></i>CODE</span><span><i class="c-const"></i>CONST</span>', ram: '<span><i class="c-xdata"></i>XDATA</span><span><i class="c-data"></i>DATA</span><span><i class="c-idata"></i>IDATA</span><span><i class="c-bit"></i>BIT（按 8 位≈1 B）</span>', removed: '<span><i class="c-removed"></i>被 LINKER 移除的段</span>' };
    html += '<section class="panel module-chart"><div class="panel-head"><div><h2>模块贡献排行</h2><p>当前按 <b>' + metricLabel + '</b> 排序；条长相对第一名归一化。</p></div>' +
      '<div class="segmented" role="group" aria-label="排行口径"><button data-module-metric="program" class="' + (metric === 'program' ? 'is-active' : '') + '">程序体积</button><button data-module-metric="ram" class="' + (metric === 'ram' ? 'is-active' : '') + '">RAM</button><button data-module-metric="removed" class="' + (metric === 'removed' ? 'is-active' : '') + '">已移除</button></div></div>' +
      '<div class="rank-legend" style="padding:2px 22px 0 57px">' + legends[metric] + '</div>' +
      (chartMods.length ? '<div class="module-bars">' + bars + '</div>' : '<div class="empty-state">' + icon('search') + '<strong>当前口径下没有匹配模块</strong><span>清空搜索或切换到“程序体积”查看完整贡献。</span></div>') + '</section>';
    // Table
    const tableMods = getFilteredModules();
    const cols = [['name','模块 / 来源'],['program','程序体积'],['code','CODE'],['const','CONST'],['xdata','XDATA'],['data','DATA'],['idata','IDATA'],['bit','BIT'],['removed','已移除']];
    let th = '';
    cols.forEach(function (c) { const on = state.modules.sortKey === c[0]; th += '<th data-mod-sort="' + c[0] + '" class="' + (on ? 'is-sorted' : '') + (c[0] === 'name' ? '' : ' num') + '">' + c[1] + '<span class="sort-mark">' + (on ? (state.modules.sortDir > 0 ? '▲' : '▼') : '') + '</span></th>'; });
    let tbody = '';
    tableMods.forEach(function (mod) {
      const cell = function (v) { return '<td class="num' + (!v ? ' zero' : '') + '">' + (v ? fmtInt(v) : '—') + '</td>'; };
      tbody += '<tr data-module="' + esc(mod.id) + '"><td class="module-name" title="' + esc(mod.label) + '">' + esc(mod.label) + '<small class="' + esc(mod.kind) + '">' + esc(mod.compiler || (mod.kind === 'library' ? 'LIB' : 'SYS')) + '</small></td>' +
        '<td class="num"><strong>' + fmtInt(mod.programBytes) + ' B</strong></td>' + cell(mod.code) + cell(mod.const) + cell(mod.xdata) + cell(mod.data) + cell(mod.idata) + '<td class="num' + (!mod.bit ? ' zero' : '') + '">' + (mod.bit ? fmtInt(mod.bit) + ' bit' : '—') + '</td>' +
        '<td class="num' + (!mod.removedBytes ? ' zero' : '') + '">' + (mod.removedBytes ? '−' + fmtInt(mod.removedBytes) + ' B' : '—') + '</td></tr>';
    });
    html += '<section class="panel table-panel"><div class="table-toolbar"><div class="table-toolbar-left"><span class="table-toolbar-title">模块明细</span><span class="table-count">' + tableMods.length + ' / ' + m.modules.length + ' 个单元</span></div>' +
      '<div class="searchbox' + (state.modules.query ? ' has-value' : '') + '">' + icon('search') + '<input id="module-search" type="search" autocomplete="off" placeholder="搜索模块、编译器或类型…" value="' + esc(state.modules.query) + '" aria-label="搜索模块"><button class="search-clear" data-clear-search="modules" aria-label="清空搜索">' + icon('close') + '</button></div></div>' +
      (tableMods.length ? '<div class="table-scroll"><table class="data-table module-table"><thead><tr>' + th + '</tr></thead><tbody>' + tbody + '</tbody></table></div>' : '<div class="empty-state">' + icon('search') + '<strong>没有匹配的模块</strong><span>试试模块名、编译器名称（C51 / AX51）或 library。</span></div>') + '</section>';
    return html;
  }
  function basenameSafe(path) { return String(path || '').split(/[\\/]/).pop(); }
  function sourceOrLibName(m) {
    const top = m.removed.slice().sort(function (a, b) { return b.bytes - a.bytes; })[0];
    return top ? (top.functionName || top.name) + ' · ' + fmtInt(top.bytes) + ' B' : '无';
  }
  function factCard(ico, tone, label, main, sub) {
    return '<div class="fact-card"><span class="fact-icon" style="--fact-tone:' + tone + '">' + icon(ico) + '</span><div class="fact-copy"><span>' + esc(label) + '</span><strong>' + esc(main) + '</strong><small>' + esc(sub) + '</small></div></div>';
  }

  // ---------------------------------------------------------------------------
  // Symbols
  // ---------------------------------------------------------------------------
  function symbolBucket(sym) {
    if (sym.sfr) return 'sfr';
    if (sym.removed) return 'removed';
    if (sym.memClass === 'CODE' || sym.memClass === 'CONST') return 'code';
    if (['XDATA','DATA','IDATA','BIT'].includes(sym.memClass)) return 'data';
    return 'number';
  }
  function getSymbolCounts() {
    const c = { all: state.model.symbols.length, code: 0, data: 0, sfr: 0, removed: 0, number: 0 };
    state.model.symbols.forEach(function (s) { c[symbolBucket(s)]++; });
    return c;
  }
  function getFilteredSymbols() {
    const m = state.model, q = state.symbols.query.trim().toLowerCase(), filter = state.symbols.filter;
    let rows = m.symbols.filter(function (sym) {
      if (filter === 'all') return true;
      if (filter === 'sfr') return sym.sfr;
      if (filter === 'removed') return sym.removed && !sym.sfr;
      if (filter === 'code') return !sym.sfr && !sym.removed && (sym.memClass === 'CODE' || sym.memClass === 'CONST');
      if (filter === 'data') return !sym.sfr && !sym.removed && ['XDATA','DATA','IDATA','BIT'].includes(sym.memClass);
      return true;
    });
    if (q) rows = rows.filter(function (sym) { return (sym.name + ' ' + sym.memClass + ' ' + sym.type + ' ' + (sym.ownerLabel || '') + ' ' + fmtSymbolAddress(sym)).toLowerCase().includes(q); });
    const key = state.symbols.sortKey, dir = state.symbols.sortDir;
    const rank = { C: 0, I: 1, X: 2, SFR: 3, NUMBER: 4 };
    rows.sort(function (a, b) {
      let av, bv;
      if (key === 'address') {
        const ar = a.removed ? 8 : (rank[a.space] == null ? 7 : rank[a.space]);
        const br = b.removed ? 8 : (rank[b.space] == null ? 7 : rank[b.space]);
        av = ar * 0x1000000 + (a.address == null ? 0 : a.address) + (a.bit || 0) / 16;
        bv = br * 0x1000000 + (b.address == null ? 0 : b.address) + (b.bit || 0) / 16;
        return (av - bv || a.name.localeCompare(b.name)) * dir;
      }
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); return av.localeCompare(bv) * dir; }
      if (key === 'class') { av = a.memClass; bv = b.memClass; return av.localeCompare(bv) * dir || a.name.localeCompare(b.name); }
      if (key === 'type') { av = a.type; bv = b.type; return av.localeCompare(bv) * dir || a.name.localeCompare(b.name); }
      av = (a.ownerLabel || '').toLowerCase(); bv = (b.ownerLabel || '').toLowerCase(); return av.localeCompare(bv) * dir || a.name.localeCompare(b.name);
    });
    return rows;
  }
  function renderSymbols() {
    const m = state.model, counts = getSymbolCounts();
    let html = pageHead('SYMBOLS / 符号索引', '从符号直接定位内存',
      '汇总 PUBLIC SYMBOLS 段中的函数、全局变量、常量与 SFR。选中符号可查看它所在的内存段；带 *DEL* 的条目是被链接器移除的公开符号。',
      linkStatusPill() + '<span class="meta-pill">' + icon('symbols') + fmtInt(counts.all) + ' 个公开符号</span>');
    const chips = [['all','全部',counts.all],['code','代码与常量',counts.code],['data','数据变量',counts.data],['sfr','外设寄存器',counts.sfr],['removed','已移除',counts.removed]];
    const distDefs = [['code','CODE / CONST','#2563eb'],['data','数据','#ea580c'],['sfr','SFR','#64748b'],['removed','已移除','#be7790'],['number','数值常量','#d59a1a']];
    const nonAll = counts.all || 1;
    let distBar = '', distLegend = '';
    distDefs.forEach(function (d) {
      const n = counts[d[0]] || 0;
      if (n) distBar += '<i style="width:' + (n / nonAll * 100).toFixed(3) + '%;background:' + d[2] + '" title="' + d[1] + ' · ' + n + '"></i>';
      distLegend += '<span><b style="--d-color:' + d[2] + '"></b>' + d[1] + ' ' + n + '</span>';
    });
    const dist = '<div class="symbol-dist"><span class="symbol-dist-label">SYMBOL COMPOSITION</span><div class="symbol-dist-bar">' + distBar + '</div><div class="symbol-dist-legend">' + distLegend + '</div></div>';
    const rows = getFilteredSymbols();
    const cols = [['address','地址 / 数值'],['class','类别'],['type','类型'],['name','符号名称'],['owner','所在模块 / 段'],['flag','标记']];
    let th = '';
    cols.forEach(function (c) {
      if (c[0] === 'flag') { th += '<th>' + c[1] + '</th>'; return; }
      const on = state.symbols.sortKey === c[0];
      th += '<th data-sym-sort="' + c[0] + '" class="' + (on ? 'is-sorted' : '') + '">' + c[1] + '<span class="sort-mark">' + (on ? (state.symbols.sortDir > 0 ? '▲' : '▼') : '') + '</span></th>';
    });
    let body = '';
    rows.forEach(function (sym) {
      let flags = '';
      if (sym.sfr) flags += '<span class="symbol-flag sfr">SFR</span>';
      if (sym.removed) flags += '<span class="symbol-flag removed">*DEL*</span>';
      if (sym.space === 'NUMBER') flags += '<span class="symbol-flag number">NUMBER</span>';
      if (!flags) flags = '<span style="color:#b3bec9">—</span>';
      const owner = sym.sfr ? '芯片 SFR 寄存器' : sym.space === 'NUMBER' ? '链接器数值常量' : (sym.ownerLabel || '未归属到活动段');
      body += '<tr class="' + (sym.removed ? 'is-removed ' : '') + '" data-symbol="' + sym.index + '"><td><span class="symbol-address">' + esc(fmtSymbolAddress(sym)) + '</span></td><td>' + classBadge(sym.memClass) + '</td><td>' + esc(sym.type) + '</td><td><span class="symbol-name">' + esc(sym.name) + '</span></td><td class="owner-cell" title="' + esc(owner) + '">' + esc(owner) + '</td><td>' + flags + '</td></tr>';
    });
    html += '<div class="symbols-toolbar panel" style="margin-bottom:12px;border-radius:14px"><div class="filter-chips">' + chips.map(function (c) { return '<button class="filter-chip' + (state.symbols.filter === c[0] ? ' is-active' : '') + '" data-symbol-filter="' + c[0] + '">' + c[1] + '<b>' + c[2] + '</b></button>'; }).join('') + '</div>' +
      '<div class="searchbox' + (state.symbols.query ? ' has-value' : '') + '">' + icon('search') + '<input id="symbol-search" type="search" autocomplete="off" placeholder="搜索符号、地址、模块…" value="' + esc(state.symbols.query) + '" aria-label="搜索符号"><button class="search-clear" data-clear-search="symbols" aria-label="清空搜索">' + icon('close') + '</button></div></div>';
    html += '<section class="panel symbols-panel">' + dist + '<div class="table-toolbar" style="padding:11px 18px"><div class="table-toolbar-left"><span class="table-toolbar-title">公开符号明细</span><span class="table-count">' + rows.length + ' / ' + counts.all + ' 条</span></div><span class="table-count">点击任意行查看段与地址上下文</span></div>' +
      (rows.length ? '<div class="table-scroll" style="max-height:615px"><table class="data-table"><thead><tr>' + th + '</tr></thead><tbody>' + body + '</tbody></table></div>' : '<div class="empty-state">' + icon('search') + '<strong>没有匹配的符号</strong><span>可以搜索函数名、SFR 名称、十六进制地址或所属模块。</span></div>') + '</section>';
    return html;
  }

  // ---------------------------------------------------------------------------
  // Overlay: call graph + XDATA reuse
  // ---------------------------------------------------------------------------
  function overlayStats() {
    const m = state.model;
    const users = m.overlay.xdataUsers;
    const demand = users.reduce(function (n, r) { return n + r.xdataGroup.stop.address - r.xdataGroup.start.address + 1; }, 0);
    const grp = m.segments.find(function (s) { return s.kind === 'linker-group' && s.memClass === 'XDATA'; });
    const start = grp ? grp.start.address : (users.length ? Math.min.apply(null, users.map(function (r) { return r.xdataGroup.start.address; })) : 0);
    const stop = grp ? grp.stopAddress : (users.length ? Math.max.apply(null, users.map(function (r) { return r.xdataGroup.stop.address; })) : 0);
    const cells = [];
    let peak = 0;
    for (let a = start; a <= stop; a++) {
      const here = users.filter(function (r) { return a >= r.xdataGroup.start.address && a <= r.xdataGroup.stop.address; });
      if (here.length > peak) peak = here.length;
      cells.push({ address: a, count: here.length, users: here.map(function (r) { return r.id; }) });
    }
    const reserved = cells.length;
    return { users: users, demand: demand, reserved: reserved, saved: Math.max(0, demand - reserved), start: start, stop: stop, cells: cells, peak: peak, grp: grp };
  }
  function renderOverlay() {
    const m = state.model, s = m.summary, ov = state.overlay;
    const st = overlayStats();
    let html = pageHead('CALL GRAPH / 调用与覆盖', '谁调用了谁，局部变量如何重叠',
      'OVERLAY MAP 记录了函数级调用边以及 BIT / XDATA 覆盖组的地址范围。调用网络用来追踪调用路径；Overlay 复用视图把 23 字节保留区展开为函数区间与逐字节热度。',
      linkStatusPill() + '<span class="meta-pill">' + icon('graph') + s.overlayNodeCount + ' 个节点 · ' + s.overlayEdgeCount + ' 条调用边</span>' + '<span class="meta-pill">' + icon('layers') + st.users.length + ' 个 XDATA 覆盖消费者</span>');
    html += '<div class="subtabs" role="tablist"><button class="subtab' + (ov.mode === 'graph' ? ' is-active' : '') + '" data-overlay-mode="graph">' + icon('graph') + '调用网络<b>' + s.overlayNodeCount + '</b></button><button class="subtab' + (ov.mode === 'reuse' ? ' is-active' : '') + '" data-overlay-mode="reuse">' + icon('layers') + 'Overlay 复用<b>' + st.reserved + ' B</b></button></div>';
    html += ov.mode === 'reuse' ? renderOverlayReuse(st) : renderOverlayGraph(st);
    return html;
  }

  function computeGraphLayout() {
    const m = state.model;
    const W = 760, H = 600, cx = W / 2, cy = H / 2 - 3;
    const nodes = m.overlay.nodes.map(function (n, i) {
      const angle = i * 2.399963229728653;
      const radius = 82 + Math.sqrt(i) * 34;
      return { id: n.id, ref: n, x: cx + Math.cos(angle) * radius * 1.2 + ((i * 37) % 19 - 9), y: cy + Math.sin(angle) * radius * .74 + ((i * 23) % 17 - 8), vx: 0, vy: 0 };
    });
    const index = new Map(nodes.map(function (n, i) { return [n.id, i]; }));
    const edges = m.overlay.edges.map(function (e) { return { s: index.get(e.source), t: index.get(e.target) }; }).filter(function (e) { return e.s != null && e.t != null; });
    const iterations = 520;
    for (let iter = 0; iter < iterations; iter++) {
      const fx = new Float64Array(nodes.length), fy = new Float64Array(nodes.length);
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          let dx = nodes[i].x - nodes[j].x, dy = nodes[i].y - nodes[j].y;
          let d2 = dx * dx + dy * dy;
          if (d2 < 1) { dx = ((i + 1) % 7 - 3) * .3 + .2; dy = ((j + 1) % 5 - 2) * .3 + .2; d2 = dx * dx + dy * dy; }
          const d = Math.sqrt(d2);
          const rep = 4700 / Math.max(36, d2);
          const rx = dx / d * rep, ry = dy / d * rep;
          fx[i] += rx; fy[i] += ry; fx[j] -= rx; fy[j] -= ry;
        }
      }
      for (const e of edges) {
        const a = nodes[e.s], b = nodes[e.t];
        const dx = b.x - a.x, dy = b.y - a.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        const desired = 68;
        const f = (d - desired) * .045;
        const ax = dx / d * f, ay = dy / d * f;
        fx[e.s] += ax; fy[e.s] += ay; fx[e.t] -= ax; fy[e.t] -= ay;
      }
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        fx[i] += (cx - n.x) * .022;
        fy[i] += (cy - n.y) * .022;
        const vx = (n.vx + fx[i]) * .81, vy = (n.vy + fy[i]) * .81;
        n.vx = vx; n.vy = vy;
        const speed = Math.sqrt(vx * vx + vy * vy), cap = 8 * (1 - iter / iterations) + .5;
        const scale = speed > cap ? cap / speed : 1;
        n.x += vx * scale; n.y += vy * scale;
      }
    }
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    nodes.forEach(function (n) { minX = Math.min(minX, n.x); maxX = Math.max(maxX, n.x); minY = Math.min(minY, n.y); maxY = Math.max(maxY, n.y); });
    const sx = (W - 96) / Math.max(1, maxX - minX), sy = (H - 102) / Math.max(1, maxY - minY), scale = Math.min(sx, sy, 1.45);
    const ox = (W - (maxX - minX) * scale) / 2 - minX * scale, oy = (H - (maxY - minY) * scale) / 2 - minY * scale;
    nodes.forEach(function (n) {
      n.x = n.x * scale + ox; n.y = n.y * scale + oy;
      const deg = n.ref.callees.length + n.ref.callers.length;
      n.degree = deg;
      n.r = 7.6 + Math.min(5.4, Math.sqrt(deg) * 1.55) + (n.ref.row && n.ref.row.xdataGroup ? 1.3 : 0);
      n.color = n.ref.moduleName ? moduleColor(n.ref.moduleName) : '#172b40';
    });
    return { nodes: nodes, edges: edges, index: index };
  }
  function getGraphLayout() {
    if (!state.overlay.layout) state.overlay.layout = computeGraphLayout();
    return state.overlay.layout;
  }

  function renderOverlayGraph(st) {
    const m = state.model, ov = state.overlay, layout = getGraphLayout();
    const q = ov.query.trim().toLowerCase();
    const selectedId = ov.selected;
    const selIdx = selectedId != null ? layout.index.get(selectedId) : null;
    const sel = selIdx != null ? layout.nodes[selIdx] : null;
    const neigh = new Set();
    if (sel) {
      sel.ref.callees.forEach(function (id) { neigh.add(id); });
      sel.ref.callers.forEach(function (id) { neigh.add(id); });
    }
    const matched = new Set();
    if (q) layout.nodes.forEach(function (n) { if ((n.id + ' ' + (n.ref.moduleName || '')).toLowerCase().includes(q)) matched.add(n.id); });
    let edgesSvg = '';
    layout.edges.forEach(function (e) {
      const a = layout.nodes[e.s], b = layout.nodes[e.t];
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.sqrt(dx * dx + dy * dy) || 1;
      const x1 = a.x + dx / len * (a.r + 1), y1 = a.y + dy / len * (a.r + 1);
      const x2 = b.x - dx / len * (b.r + 4), y2 = b.y - dy / len * (b.r + 4);
      let cls = 'edge';
      if (sel) {
        if (e.s === selIdx) cls += ' is-highlight-out';
        else if (e.t === selIdx) cls += ' is-highlight-in';
        else if (!neigh.has(a.id) && !neigh.has(b.id)) cls += ' is-dim';
      } else if (q) {
        if (!matched.has(a.id) || !matched.has(b.id)) cls += ' is-dim';
      }
      edgesSvg += '<line class="' + cls + '" x1="' + x1.toFixed(1) + '" y1="' + y1.toFixed(1) + '" x2="' + x2.toFixed(1) + '" y2="' + y2.toFixed(1) + '" marker-end="url(#graphArrow)"/>';
    });
    let nodesSvg = '';
    layout.nodes.forEach(function (n) {
      let cls = 'graph-node';
      if (sel) {
        if (n.id === selectedId) cls += ' is-selected';
        else if (neigh.has(n.id)) cls += ' is-neighbor';
        else cls += ' is-dim';
      }
      if (q) {
        if (matched.has(n.id)) cls += ' is-match';
        else if (!sel) cls += ' is-dim';
      }
      const labelText = n.ref.functionName.length > 20 ? n.ref.functionName.slice(0, 19) + '…' : n.ref.functionName;
      const strong = n.id === '?C_C51STARTUP' || !n.ref.row || n.ref.callees.length >= 4 || n.ref.callers.length >= 3 || (n.ref.row && n.ref.row.xdataGroup) || (sel && neigh.has(n.id)) || matched.has(n.id);
      let node = '<g class="' + cls + '" data-node-index="' + layout.index.get(n.id) + '" transform="translate(' + n.x.toFixed(1) + ' ' + n.y.toFixed(1) + ')"><title>' + esc(n.id) + (n.ref.row && n.ref.row.xdataGroup ? ' · XDATA overlay ' + esc(n.ref.row.xdataGroup.rawStart) + '–' + esc(n.ref.row.xdataGroup.rawStop) : '') + '</title>';
      if (n.ref.row && n.ref.row.xdataGroup) node += '<circle class="node-halo" r="' + (n.r + 4.5).toFixed(1) + '"/>';
      node += '<circle class="node-circle" r="' + n.r.toFixed(1) + '" fill="' + n.color + '"/>';
      node += '<text class="node-label ' + (strong ? 'is-strong' : 'is-minor') + '" y="' + (n.r + 12).toFixed(1) + '">' + esc(labelText) + '</text></g>';
      nodesSvg += node;
    });
    const tr = ov.transform;
    const svg = '<svg id="call-graph-svg" viewBox="0 0 760 600" role="img" aria-label="LX51 Overlay 调用网络"><defs><marker id="graphArrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse"><path d="M 0 1 L 9 5 L 0 9" fill="none" stroke="#9cabb9" stroke-width="1.5"/></marker></defs><g id="graph-viewport-transform" transform="translate(' + tr.x.toFixed(2) + ' ' + tr.y.toFixed(2) + ') scale(' + tr.k.toFixed(3) + ')">' + edgesSvg + nodesSvg + '</g></svg>';
    const topModules = Array.from(new Set(layout.nodes.map(function (n) { return n.ref.moduleName; }).filter(Boolean))).slice(0, 4);
    let inspector;
    if (sel) {
      const row = sel.ref.row;
      const xg = row && row.row && row.row.xdataGroup ? row.row.xdataGroup : (row && row.xdataGroup ? row.xdataGroup : null);
      const bg = row && row.bitGroup ? row.bitGroup : null;
      inspector = '<div class="node-kicker"><span class="node-color" style="--node-color:' + sel.color + '"></span>SELECTED FUNCTION</div><h3>' + esc(sel.ref.functionName) + '</h3><div class="node-module">模块 ' + esc(sel.ref.moduleName || 'runtime / startup') + '</div>';
      if (xg) inspector += '<div class="node-range"><span>XDATA 覆盖组</span><code>0x' + hex(xg.start.address, 4) + ' – 0x' + hex(xg.stop.address, 4) + ' · ' + (xg.stop.address - xg.start.address + 1) + ' B</code></div>';
      else if (bg) inspector += '<div class="node-range"><span>BIT 覆盖组</span><code>' + esc(bg.rawStart) + ' – ' + esc(bg.rawStop) + '</code></div>';
      else inspector += '<div class="node-range is-none"><span>Overlay 局部区</span><code>无 BIT / XDATA 覆盖</code></div>';
      inspector += '<div class="node-section"><div class="node-section-title"><span>调用下游</span><b>' + sel.ref.callees.length + '</b></div>';
      if (sel.ref.callees.length) {
        inspector += '<div class="node-links">' + sel.ref.callees.map(function (id) { const ni = layout.index.get(id); return '<button class="node-link" data-node-pick="' + ni + '"><span>→ ' + esc(id) + '</span><span>' + (ni != null && layout.nodes[ni].ref.row && layout.nodes[ni].ref.row.xdataGroup ? 'overlay' : '') + '</span></button>'; }).join('') + '</div>';
      } else inspector += '<div class="more-note">没有记录到更下游的调用。</div>';
      inspector += '</div><div class="node-section"><div class="node-section-title"><span>被以下函数引用</span><b>' + sel.ref.callers.length + '</b></div>';
      if (sel.ref.callers.length) inspector += '<div class="node-links">' + sel.ref.callers.map(function (id) { const ni = layout.index.get(id); return '<button class="node-link" data-node-pick="' + ni + '"><span>← ' + esc(id) + '</span><span></span></button>'; }).join('') + '</div>';
      else inspector += '<div class="more-note">没有上游调用者；它可能是中断入口、函数指针目标或根节点。</div>';
      inspector += '</div>';
      const segIdx = row && row.segmentIndex != null ? row.segmentIndex : null;
      let actions = '';
      if (xg || bg) actions += '<button class="drawer-action" data-overlay-jump-reuse="1">' + icon('layers') + '在 Overlay 区间中查看</button>';
      if (segIdx != null) actions += '<button class="drawer-action" data-open-seg="' + segIdx + '">' + icon('code') + '查看函数段详情</button>';
      if (actions) inspector += '<div class="drawer-actions">' + actions + '</div>';
    } else {
      inspector = '<div class="node-inspector-empty">' + icon('graph') + '<strong>选择一个函数节点</strong><span>点击网络中的圆点，查看它的上下游调用和 Overlay 局部区。</span></div>';
    }
    return '<div class="overlay-layout">' +
      '<section class="panel graph-panel"><div class="graph-toolbar"><div class="graph-toolbar-left"><div class="searchbox' + (ov.query ? ' has-value' : '') + '">' + icon('search') + '<input id="graph-search" type="search" autocomplete="off" placeholder="查找函数，如 APP_HANDLER…" value="' + esc(ov.query) + '" aria-label="搜索调用网络"><button class="search-clear" data-clear-search="overlay" aria-label="清空搜索">' + icon('close') + '</button></div><span class="graph-match">' + (q ? matched.size + ' 个匹配' : '滚轮缩放 · 拖动平移') + '</span></div><button class="graph-reset" data-graph-reset="1">' + icon('fit') + '复位视图</button></div>' +
      '<div class="graph-stage" id="graph-stage">' + svg + '<div class="graph-hint">点击节点追踪调用 · 虚线圈 = 有 XDATA 覆盖</div><div class="graph-legend"><span><i style="--lg:#172b40"></i>启动根</span>' + topModules.map(function (mod) { return '<span><i style="--lg:' + moduleColor(mod) + '"></i>' + esc(mod) + '</span>'; }).join('') + '<span><i class="halo"></i>XDATA Overlay 消费者</span></div></div></section>' +
      '<aside class="overlay-side"><section class="panel reuse-card"><div class="reuse-card-head"><h3>Overlay 空间账本</h3><span class="badge">XDATA GROUP</span></div><div class="reuse-metrics">' +
        '<div class="reuse-metric"><span>实际保留</span><strong>' + st.reserved + '<small>B</small></strong></div><div class="reuse-metric"><span>逻辑需求合计</span><strong>' + st.demand + '<small>B</small></strong></div>' +
        '<div class="reuse-metric is-accent"><span>复用节省</span><strong>−' + st.saved + '<small>B</small></strong></div><div class="reuse-metric is-accent"><span>峰值共享</span><strong>' + st.peak + '<small>个函数上下文</small></strong></div>' +
        '</div><p class="reuse-footnote"><b>怎么算的？</b> 把每个函数在 XDATA 覆盖组中声明的区间长度相加得到逻辑需求，再减去链接器真正保留的 ' + st.reserved + ' B。重叠不是冲突：这些函数位于不同的调用路径或互斥的执行阶段。</p></section>' +
        '<section class="panel node-inspector" id="node-inspector">' + inspector + '</section></aside></div>';
  }

  function renderOverlayReuse(st) {
    const m = state.model;
    const groupStart = st.start, groupEnd = st.stop, reserved = st.reserved || 1;
    const rows = st.users.map(function (r) {
      return { row: r, start: r.xdataGroup.start.address, stop: r.xdataGroup.stop.address, size: r.xdataGroup.stop.address - r.xdataGroup.start.address + 1 };
    }).sort(function (a, b) { return a.start - b.start || b.size - a.size || a.row.functionName.localeCompare(b.row.functionName); });
    let axisLabels = '';
    for (let i = 0; i < 5; i++) axisLabels += '<span>' + hex(Math.round(groupStart + (groupEnd - groupStart) * i / 4), 4) + 'h</span>';
    let bars = '';
    rows.forEach(function (x) {
      const left = (x.start - groupStart) / reserved * 100;
      const width = x.size / reserved * 100;
      const col = moduleColor(x.row.moduleName);
      bars += '<div class="reuse-row" data-reuse-node="' + esc(x.row.id) + '" title="' + esc(x.row.id + ' · ' + x.size + ' B · 点击在调用网络中定位') + '"><span class="reuse-name">' + esc(x.row.functionName) + ' <small>/ ' + esc(x.row.moduleName) + '</small></span><span class="reuse-track"><i class="reuse-bar" style="left:' + left.toFixed(3) + '%;width:' + width.toFixed(3) + '%;--bar:' + col + '"></i></span><span class="reuse-size">' + x.size + ' B</span></div>';
    });
    let heat = '';
    st.cells.forEach(function (c) {
      if (c.count) heat += '<span class="heat-cell is-used" style="background:rgba(207,92,15,' + (0.24 + c.count / Math.max(1, st.peak) * .76).toFixed(3) + ')" title="X:0x' + hex(c.address, 4) + ' · ' + c.count + ' 个函数区间覆盖">' + c.count + '</span>';
      else heat += '<span class="heat-cell" title="X:0x' + hex(c.address, 4) + ' · 未覆盖">0</span>';
    });
    const peakCell = st.cells.slice().sort(function (a, b) { return b.count - a.count; })[0];
    let peakChips = '';
    if (peakCell) peakCell.users.slice(0, 9).forEach(function (id) { peakChips += '<span class="peak-chip">' + esc(id) + '</span>'; });
    const right = '<div class="reuse-analysis">' +
      '<section class="panel analysis-card"><span class="analysis-icon">' + icon('spark') + '</span><h3>复用把需求压缩了 ' + (st.saved / Math.max(1, st.demand) * 100).toFixed(0) + '%</h3><p><b>' + st.users.length + ' 个函数</b>各自声明的 XDATA 局部区合计 <span class="accent-num">' + st.demand + ' B</span>。链接器观察到它们的调用时域可以错开，只在 <code>_XDATA_GROUP_</code> 保留 <span class="accent-num">' + st.reserved + ' B</span>，因此节省 <b>' + st.saved + ' B</b>。</p></section>' +
      '<section class="panel analysis-card"><span class="analysis-icon">' + icon('layers') + '</span><h3>最拥挤的字节是 X:0x' + hex(peakCell ? peakCell.address : groupStart, 4) + '</h3><p>这一字节同时落在 <span class="accent-num">' + st.peak + '</span> 个函数的覆盖区间内，是 Overlay 压缩收益最高的位置。点击函数名可跳回调用网络。</p><div class="peak-list">' + peakChips + '</div></section>' +
      '<section class="panel analysis-card"><span class="analysis-icon">' + icon('info') + '</span><h3>如何阅读这张图</h3><div class="explain-steps"><div class="explain-step"><b>1</b><span>每一行是一个在 <code>XDATA_GROUP</code> 中申请局部变量的函数，横轴是真实的外部 RAM 地址。</span></div><div class="explain-step"><b>2</b><span>同一纵向位置上叠着多条横条，代表不同调用路径可复用同一字节；纵向错开则不重叠。</span></div><div class="explain-step"><b>3</b><span>底部色块是逐字节的覆盖热度，数字越大，被越多的函数区间共同覆盖。</span></div></div></section>' +
      '</div>';
    return '<div class="overlay-reuse-view"><section class="panel reuse-chart-panel"><div class="reuse-chart-head"><div><h2>函数覆盖区间 × 真实 XDATA 地址</h2><p>每个条形的左边界是函数 XDATA 组 START，右边界是 STOP（包含端点）。</p></div><span class="group-chip">_XDATA_GROUP_ · X:0x' + hex(groupStart, 4) + '–0x' + hex(groupEnd, 4) + ' · ' + st.reserved + ' B</span></div>' +
      '<div class="reuse-chart"><div class="reuse-axis"><span class="reuse-axis-label">FUNCTION / MODULE</span><div class="axis-ticks">' + axisLabels + '</div><span class="reuse-axis-label" style="text-align:right">SIZE</span></div>' + bars +
      '<div class="heat-wrap"><span class="heat-label">逐字节覆盖热度<small>每格下方数字 = 覆盖该地址的函数区间数</small></span><div class="heat-grid" style="--cells:' + st.reserved + '">' + heat + '</div><span class="heat-value">峰值 ' + st.peak + '×</span></div></div></section><aside>' + right + '</aside></div>';
  }

  // ---------------------------------------------------------------------------
  // Detail drawers
  // ---------------------------------------------------------------------------
  function openDrawer(html) {
    const drawer = $('#detail-drawer'), backdrop = $('#drawer-backdrop');
    $('#drawer-content').innerHTML = html;
    backdrop.hidden = false;
    drawer.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(function () { drawer.classList.add('is-open'); });
    document.body.style.overflow = 'hidden';
  }
  function closeDrawer() {
    const drawer = $('#detail-drawer'), backdrop = $('#drawer-backdrop');
    drawer.classList.remove('is-open');
    drawer.setAttribute('aria-hidden', 'true');
    backdrop.hidden = true;
    document.body.style.overflow = '';
    state.selectedSymbol = null;
  }
  function kvRow(label, value, code) {
    return '<div class="kv-row"><span>' + esc(label) + '</span>' + (code ? '<code>' + esc(value) + '</code>' : '<strong>' + esc(value) + '</strong>') + '</div>';
  }

  function openSegmentDrawer(index, removed) {
    const m = state.model;
    const seg = removed ? m.removed[index] : m.segments[index];
    if (!seg) return;
    if (!removed) {
      state.selectedSegment = index;
      if (seg.space === 'C' || seg.space === 'I' || seg.space === 'X') state.memory.space = seg.space;
      render();
    }
    const cls = seg.memClass;
    const badgeCls = removed ? 'removed' : cls;
    const input = m.inputModules.find(function (x) { return x.id === seg.ownerId; });
    const compiler = input ? input.compiler + (input.compilerVersion ? ' V' + input.compilerVersion : '') : (seg.ownerPseudo ? 'linker / runtime' : '—');
    const role = seg.roleLabel + (seg.functionName ? ' · ' + seg.functionName : '');
    let html = '<div class="drawer-kicker">' + (removed ? '*DEL* REMOVED SEGMENT' : 'MEMORY SEGMENT · ' + esc(seg.space)) + '</div>';
    html += '<h2 class="drawer-title">' + esc(seg.name) + '</h2><p class="drawer-subtitle">' + esc(role) + (seg.moduleHint ? ' · 模块标识 ' + esc(seg.moduleHint) : '') + '</p>';
    html += '<div class="drawer-badges">' + classBadge(badgeCls, cls) + '<span class="badge badge-neutral">' + esc(seg.roleLabel) + '</span>' + (removed ? '<span class="badge badge-removed">已从镜像移除</span>' : '') + '</div>';
    html += '<div class="drawer-hero"><div class="drawer-stat"><span>' + (removed ? '分配状态' : '起始地址') + '</span><strong>' + (removed ? '*DEL*' : esc('0x' + hex(seg.start.address, 4) + (seg.start.bit !== null ? '.' + seg.start.bit : ''))) + '</strong></div>' +
      '<div class="drawer-stat"><span>段长度</span><strong>' + fmtSegLength(seg) + '</strong></div>' +
      '<div class="drawer-stat"><span>所属模块</span><strong>' + esc(seg.ownerLabel) + '</strong></div>' +
      '<div class="drawer-stat"><span>编译器 / 工具</span><strong>' + esc(compiler) + '</strong></div></div>';
    if (removed) {
      html += '<div class="drawer-note is-warn" style="margin-top:16px">该段在 <code>REMOVED SEGMENTS</code> 中列出，长度为 ' + fmtSegLength(seg) + '，没有获得任何运行时地址，也不计入最终 Program Size。</div>';
    }
    html += '<div class="drawer-section"><h3>段属性 <span>LINKER RECORD</span></h3><div class="kv-list">' +
      kvRow('内存类别', cls + ' · ' + (Parser.CLASS_LABEL[cls] || cls)) +
      kvRow('语义角色', role) +
      (removed ? kvRow('链接器长度字段', seg.lengthRaw, true) : kvRow('起始 / 结束', seg.start.raw + '  →  ' + seg.stop.raw, true)) +
      kvRow('长度原始字段', seg.lengthRaw, true) +
      kvRow('对齐 / 重定位', seg.align + ' / ' + seg.reloc) +
      kvRow('所属模块', seg.ownerLabel + (seg.ownerId ? '  (' + seg.ownerId + ')' : '')) +
      (input && input.path ? kvRow('输入文件', input.path, true) : '') +
      '</div></div>';

    const rg = !removed ? (seg.overlay ? (seg.overlay.xdataGroup || seg.overlay.bitGroup) : null) : null;
    if (seg.overlay) {
      let note = '';
      if (seg.overlay.xdataGroup) note = '该函数的局部 XDATA 被放入 Overlay 组 <code>X:0x' + hex(seg.overlay.xdataGroup.start.address, 4) + '–0x' + hex(seg.overlay.xdataGroup.stop.address, 4) + '</code>（' + (seg.overlay.xdataGroup.stop.address - seg.overlay.xdataGroup.start.address + 1) + ' B）。它可以和不重叠调用路径上的函数共享这些地址。';
      else if (seg.overlay.bitGroup) note = '该函数声明了 BIT 覆盖组：<code>' + esc(seg.overlay.bitGroup.rawStart) + ' – ' + esc(seg.overlay.bitGroup.rawStop) + '</code>。';
      else note = '该函数在 Overlay Map 中可见，但没有申请 BIT 或 XDATA 局部覆盖区。';
      html += '<div class="drawer-section"><h3>调用与 Overlay <span>OVERLAY MAP</span></h3><div class="drawer-note">' + note + '</div><div class="drawer-actions"><button class="drawer-action" data-open-overlay-node="' + esc(seg.overlay.id) + '">' + icon('graph') + '在调用网络中查看</button></div></div>';
    }
    const fn = !removed ? m.symbolTable.functions.find(function (x) { return x.segmentIndex === seg.index; }) : null;
    if (fn) {
      let linesHtml = '';
      fn.lines.slice(0, 18).forEach(function (l) { linesHtml += '<div class="line-row"><span>C:0x' + hex(l.address, 4) + '</span><span>机器指令地址点</span><em>#' + l.line + '</em></div>'; });
      html += '<div class="drawer-section"><h3>源码行映射 <span>' + fn.lines.length + ' 个地址点 · 行 ' + fn.startLine + '–' + fn.endLine + '</span></h3><div class="line-preview">' + linesHtml + '</div>' +
        (fn.lines.length > 18 ? '<p style="margin:6px 0 0;color:var(--faint);font-size:9.5px">仅预览前 18 个 LINE 记录；map 中共有 ' + fn.lines.length + ' 个地址点到源码行的映射。</p>' : '') + '</div>';
    }
    let related = m.symbols.filter(function (sym) { return !sym.sfr && (removed ? sym.removedSegmentIndex === seg.index : sym.containingSegmentIndex === seg.index && !sym.removed); });
    if (related.length) {
      html += '<div class="drawer-section"><h3>关联符号 <span>' + related.length + ' SYMBOLS</span></h3><div class="drawer-list">' + related.map(function (sym) { return '<button class="drawer-list-item" data-open-symbol="' + sym.index + '"><span><strong>' + esc(sym.name) + '</strong><small>' + esc(sym.memClass + ' · ' + sym.type) + '</small></span><span>' + esc(fmtSymbolAddress(sym)) + '</span></button>'; }).join('') + '</div></div>';
    } else if (!removed && seg.role === 'function') {
      html += '<div class="drawer-section"><h3>关联符号 <span>0 PUBLIC SYMBOLS</span></h3><div class="drawer-note">该函数段没有对应的公开符号；它可能是 static 函数，或名称仅出现在 Overlay Map / 段表中。</div></div>';
    }
    if (!removed) {
      html += '<div class="drawer-actions"><button class="drawer-action" data-locate-seg="' + seg.index + '">' + icon('map') + '定位到地址地图</button></div>';
    }
    openDrawer(html);
  }

  function openSymbolDrawer(index) {
    const m = state.model, sym = m.symbols[index];
    if (!sym) return;
    state.selectedSymbol = index;
    const bucket = symbolBucket(sym);
    let html = '<div class="drawer-kicker">' + (sym.sfr ? 'SPECIAL FUNCTION REGISTER' : sym.removed ? '*DEL* PUBLIC SYMBOL' : 'PUBLIC SYMBOL') + '</div>';
    html += '<h2 class="drawer-title">' + esc(sym.name) + '</h2><p class="drawer-subtitle">' + esc(Parser.CLASS_LABEL[sym.memClass] || (sym.memClass === 'NUMBER' ? '链接器数值常量' : sym.memClass)) + ' · 类型 ' + esc(sym.type) + '</p>';
    html += '<div class="drawer-badges">' + classBadge(bucket === 'removed' ? 'removed' : sym.memClass) + (sym.sfr ? '<span class="symbol-flag sfr">SFR</span>' : '') + (sym.removed ? '<span class="symbol-flag removed">*DEL*</span>' : '') + '</div>';
    html += '<div class="drawer-hero"><div class="drawer-stat"><span>链接后地址</span><strong>' + esc(fmtSymbolAddress(sym)) + '</strong></div><div class="drawer-stat"><span>原始 VALUE</span><strong>' + esc(sym.valueRaw) + '</strong></div>' +
      '<div class="drawer-stat"><span>类别 / 类型</span><strong>' + esc(sym.memClass + ' · ' + sym.type) + '</strong></div><div class="drawer-stat"><span>所在单元</span><strong>' + esc(sym.sfr ? 'SFR 寄存器空间' : sym.space === 'NUMBER' ? '常量求值' : sym.ownerLabel || '不驻留在活动段') + '</strong></div></div>';
    html += '<div class="drawer-section"><h3>符号属性 <span>PUBLIC SYMBOLS</span></h3><div class="kv-list">' +
      kvRow('符号名称', sym.name) + kvRow('内存类别', sym.memClass) + kvRow('数据类型', sym.type) + kvRow('原始值字段', sym.valueRaw, true) +
      kvRow('地址空间', sym.space === 'C' ? 'CODE / CONST 程序空间 C:' : sym.space === 'X' ? 'XDATA 外部数据空间 X:' : sym.space === 'I' ? 'Internal RAM 内部空间 I:' : sym.space === 'SFR' ? 'SFR 特殊功能寄存器' : 'NUMBER 数值常量') +
      (sym.bit !== null && sym.bit !== undefined ? kvRow('位偏移', '.' + sym.bit, true) : '') +
      '</div></div>';
    if (sym.sfr) html += '<div class="drawer-note" style="margin-top:16px">SFR 是 8051 特殊功能寄存器的符号别名，地址位于独立的外设寄存器空间（通常 0x80–0xFF），不占用内部 RAM。Bit 类型表示该寄存器中的某一位。</div>';
    else if (sym.removed) html += '<div class="drawer-note is-warn" style="margin-top:16px">该公开符号以 <code>*DEL*</code> 标记。链接器已经从最终镜像中移除了它对应的段，因此地址显示为零；可在已移除段中按函数名找到原始长度。</div>';
    else if (sym.space === 'NUMBER') html += '<div class="drawer-note" style="margin-top:16px">NUMBER 类符号是链接器或启动代码使用的常量表达式（例如段基址），没有运行时存储地址，不计入 CODE 或 RAM 占用。</div>';
    if (sym.containingSegmentIndex !== null && sym.containingSegmentIndex !== undefined) {
      const seg = m.segments[sym.containingSegmentIndex];
      html += '<div class="drawer-section"><h3>所在内存段 <span>CONTAINING SEGMENT</span></h3><div class="drawer-list"><button class="drawer-list-item" data-open-seg="' + seg.index + '"><span><strong>' + esc(seg.name) + '</strong><small>' + esc(seg.memClass + ' · ' + seg.ownerLabel + ' · ' + fmtAddressRange(seg)) + '</small></span><span>' + fmtSegLength(seg) + '</span></button></div></div>';
    } else if (sym.removedSegmentIndex !== null && sym.removedSegmentIndex !== undefined) {
      const rm = m.removed[sym.removedSegmentIndex];
      html += '<div class="drawer-section"><h3>对应的已移除段 <span>REMOVED SEGMENT</span></h3><div class="drawer-list"><button class="drawer-list-item" data-open-removed="' + rm.index + '"><span><strong>' + esc(rm.name) + '</strong><small>' + esc(rm.memClass + ' · ' + rm.ownerLabel) + '</small></span><span>' + fmtInt(rm.bytes) + ' B</span></button></div></div>';
    }
    openDrawer(html);
  }

  function openModuleDrawer(id) {
    const m = state.model, mod = m.modules.find(function (x) { return x.id === id; });
    if (!mod) return;
    const totalProgram = m.summary.programBytes || 1;
    const kindLabel = mod.kind === 'object' ? '源码对象' : mod.kind === 'library' ? '静态库' : '系统 / Linker';
    let html = '<div class="drawer-kicker">MODULE CONTRIBUTION · ' + esc(kindLabel) + '</div><h2 class="drawer-title human">' + esc(mod.label) + '</h2><p class="drawer-subtitle">' + esc(mod.path || (mod.kind === 'system' ? '由链接器生成的系统贡献单元' : mod.id)) + '</p>';
    html += '<div class="drawer-badges"><span class="badge badge-neutral">' + esc(kindLabel) + '</span>' + (mod.compiler ? '<span class="badge badge-code">' + esc(mod.compiler + (mod.compilerVersion ? ' V' + mod.compilerVersion : '')) + '</span>' : '') + '<span class="badge badge-neutral">' + esc(mod.id) + '</span></div>';
    html += '<div class="drawer-hero"><div class="drawer-stat"><span>程序体积</span><strong>' + fmtInt(mod.programBytes) + ' B</strong></div><div class="drawer-stat"><span>占程序区</span><strong>' + (mod.programBytes / totalProgram * 100).toFixed(2) + '%</strong></div>' +
      '<div class="drawer-stat"><span>XDATA</span><strong>' + fmtInt(mod.xdata) + ' B</strong></div><div class="drawer-stat"><span>已移除</span><strong>' + fmtInt(mod.removedBytes) + ' B · ' + mod.removedCount + ' 段</strong></div></div>';
    const maxM = Math.max(1, mod.code, mod.const, mod.xdata, mod.data, mod.idata);
    html += '<div class="drawer-section"><h3>体积构成 <span>ALLOCATED</span></h3><div class="kv-list">' +
      kvRow('CODE', fmtInt(mod.code) + ' B', true) + kvRow('CONST', fmtInt(mod.const) + ' B', true) + kvRow('XDATA', fmtInt(mod.xdata) + ' B', true) +
      kvRow('DATA', fmtInt(mod.data) + ' B', true) + kvRow('IDATA', fmtInt(mod.idata) + ' B', true) + kvRow('BIT', fmtInt(mod.bit) + ' bit', true) +
      '</div></div>';
    const allocated = mod.segments.map(function (i) { return m.segments[i]; }).sort(function (a, b) { return segSize(b) - segSize(a); });
    if (allocated.length) {
      html += '<div class="drawer-section"><h3>已分配段 <span>' + allocated.length + ' SEGMENTS · 点击查看</span></h3><div class="drawer-list">' + allocated.map(function (seg) { return '<button class="drawer-list-item" data-open-seg="' + seg.index + '"><span><strong>' + esc(seg.name) + '</strong><small>' + esc(seg.memClass + ' · ' + seg.roleLabel + ' · ' + (seg.start ? fmtAddressRange(seg) : '—')) + '</small></span><span>' + fmtSegLength(seg) + '</span></button>'; }).join('') + '</div></div>';
    }
    if (mod.removed.length) {
      const rm = mod.removed.map(function (i) { return m.removed[i]; }).sort(function (a, b) { return b.bytes - a.bytes; });
      html += '<div class="drawer-section"><h3>已移除段 <span>' + rm.length + ' SEGMENTS · 不计入镜像</span></h3><div class="drawer-list">' + rm.map(function (seg) { return '<button class="drawer-list-item" data-open-removed="' + seg.index + '"><span><strong>' + esc(seg.name) + '</strong><small>' + esc(seg.memClass + ' · ' + seg.roleLabel) + '</small></span><span>−' + fmtInt(seg.bytes) + ' B</span></button>'; }).join('') + '</div></div>';
    }
    openDrawer(html);
  }

  function openAuditDrawer() {
    const m = state.model;
    const fmtBits = function (bits) { return fmtTotalBits(bits); };
    let rows = '';
    m.audit.forEach(function (a) {
      rows += '<div class="drawer-list-item" style="cursor:default"><span><strong>' + esc(a.label) + '</strong><small>Program Size / Active Memory Classes ↔ 段表逐段求和</small></span><span style="color:' + (a.ok ? 'var(--ok)' : 'var(--danger)') + '">' + (a.ok ? '✓ ' : '✕ ') + esc(fmtBits(a.actual)) + (a.ok ? '' : ' ≠ ' + esc(fmtBits(a.expected))) + '</span></div>';
    });
    let html = '<div class="drawer-kicker">CONSISTENCY AUDIT</div><h2 class="drawer-title human">体积一致性校验</h2><p class="drawer-subtitle">MapLens 不直接照抄摘要行：它先把 MEMORY MAP 中每个有效段按长度重新求和，再与链接器打印的 Program Size 和 Active Memory Classes 对照。</p>';
    html += '<div class="drawer-note" style="margin-top:17px"><strong>' + m.audit.filter(function (a) { return a.ok; }).length + ' / ' + m.audit.length + ' 项一致。</strong> 对 BIT 等位类型按 1 byte = 8 bit 折算；DATA 的 Program Size 由 DATA + IDATA + BIT 三者共同构成。</div>';
    html += '<div class="drawer-section"><h3>逐项结果 <span>ACTUAL vs. EXPECTED</span></h3><div class="drawer-list">' + rows + '</div></div>';
    html += '<div class="drawer-section"><h3>口径说明</h3><div class="kv-list">' + kvRow('CODE', m.summary.codeBytes + ' B · Program Size code', true) + kvRow('CONST', m.summary.constBytes + ' B · Program Size const', true) + kvRow('XDATA', m.summary.xdataBytes + ' B · Program Size xdata', true) + kvRow('DATA（逻辑）', fmtFixed(Math.floor(m.summary.internalLogicalBits / 8), m.summary.internalLogicalBits % 8) + ' · 含 BIT 位计数', true) + kvRow('内部 RAM（物理并集）', m.summary.internalPhysicalBytes + ' B · DATA / IDATA / BIT 共用 I: 地址', true) + '</div></div>';
    openDrawer(html);
  }

  // ---------------------------------------------------------------------------
  // Post-render bindings
  // ---------------------------------------------------------------------------
  let graphDragging = false, suppressGraphClick = false;
  function afterRender() {
    const m = state.model;
    if (!m) return;
    if (state.view === 'memory') {
      if (state.memory.space === 'C' || state.memory.space === 'X') bindAddressMap(state.memory.space);
      else if (state.memory.space === 'I') {
        $$('[data-ram-byte]').forEach(function (cell) {
          cell.addEventListener('pointerenter', function () {
            const inspector = $('#ram-inspector');
            if (inspector) inspector.innerHTML = ramInspectorHtml(Number(cell.dataset.ramByte));
          });
        });
      }
    } else if (state.view === 'overlay' && state.overlay.mode === 'graph') {
      bindGraph();
    }
  }
  function applyGraphTransform() {
    const tr = state.overlay.transform;
    const g = $('#graph-viewport-transform');
    if (g) g.setAttribute('transform', 'translate(' + tr.x.toFixed(2) + ' ' + tr.y.toFixed(2) + ') scale(' + tr.k.toFixed(3) + ')');
  }
  function bindGraph() {
    const stage = $('#graph-stage');
    if (!stage) return;
    let drag = null;
    stage.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 || (e.target.closest && e.target.closest('[data-node-index]'))) return;
      drag = { x: e.clientX, y: e.clientY, tx: state.overlay.transform.x, ty: state.overlay.transform.y, moved: false };
      graphDragging = false;
      stage.classList.add('is-dragging');
      try { stage.setPointerCapture(e.pointerId); } catch (_) {}
    });
    stage.addEventListener('pointermove', function (e) {
      if (!drag) return;
      const rect = stage.getBoundingClientRect();
      const dxSvg = (e.clientX - drag.x) / rect.width * 760;
      const dySvg = (e.clientY - drag.y) / rect.height * 600;
      if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 3) { drag.moved = true; graphDragging = true; }
      state.overlay.transform.x = drag.tx + dxSvg;
      state.overlay.transform.y = drag.ty + dySvg;
      applyGraphTransform();
    });
    function end(e) {
      if (!drag) return;
      if (drag.moved) { suppressGraphClick = true; setTimeout(function () { suppressGraphClick = false; }, 60); }
      drag = null; graphDragging = false;
      stage.classList.remove('is-dragging');
      try { stage.releasePointerCapture(e.pointerId); } catch (_) {}
    }
    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);
    stage.addEventListener('wheel', function (e) {
      e.preventDefault();
      const rect = stage.getBoundingClientRect();
      const sx = (e.clientX - rect.left) / rect.width * 760, sy = (e.clientY - rect.top) / rect.height * 600;
      const tr = state.overlay.transform;
      const oldK = tr.k;
      const newK = Math.max(.52, Math.min(2.6, oldK * (e.deltaY < 0 ? 1.12 : .89)));
      const wx = (sx - tr.x) / oldK, wy = (sy - tr.y) / oldK;
      tr.k = newK; tr.x = sx - wx * newK; tr.y = sy - wy * newK;
      applyGraphTransform();
    }, { passive: false });
  }

  function rerenderKeepingFocus(id) {
    const old = $('#' + id);
    const pos = old && old.setSelectionRange ? old.selectionStart : null;
    render();
    const now = $('#' + id);
    if (now) {
      now.focus({ preventScroll: true });
      if (pos != null) { try { now.setSelectionRange(pos, pos); } catch (_) {} }
    }
  }

  // ---------------------------------------------------------------------------
  // Global event wiring
  // ---------------------------------------------------------------------------
  document.addEventListener('click', function (e) {
    const t = e.target;
    if (!(t instanceof Element)) return;
    if (!$('#export-menu').hidden && !t.closest('.export-wrap')) $('#export-menu').hidden = true;
    const nav = t.closest('[data-view]');
    if (nav) { e.preventDefault(); if (state.model) go(nav.dataset.view); return; }
    const openFile = t.closest('[data-action="open-file"]');
    if (openFile) { $('#file-input').click(); return; }
    const goto = t.closest('[data-goto]');
    if (goto) { if (goto.dataset.goto === 'memory') state.memory.space = 'C'; go(goto.dataset.goto); return; }
    const gotoMem = t.closest('[data-goto-memory]');
    if (gotoMem) { state.memory.space = gotoMem.dataset.gotoMemory; state.memory.query = ''; state.memory.sortKey = gotoMem.dataset.gotoMemory === 'REMOVED' ? 'length' : 'start'; state.memory.sortDir = gotoMem.dataset.gotoMemory === 'REMOVED' ? -1 : 1; go('memory'); return; }
    const insightSeg = t.closest('[data-insight-seg]');
    if (insightSeg) { openSegmentDrawer(Number(insightSeg.dataset.insightSeg)); return; }
    const audit = t.closest('[data-action="audit"]'); if (audit) { openAuditDrawer(); return; }
    const overlayReuse = t.closest('[data-action="open-overlay-reuse"]');
    if (overlayReuse) { state.overlay.mode = 'reuse'; go('overlay'); return; }
    const spaceTab = t.closest('[data-space]');
    if (spaceTab) { state.memory.space = spaceTab.dataset.space; state.memory.query = ''; render(); return; }
    const zoom = t.closest('[data-map-zoom]');
    if (zoom && state.model) {
      const sp = state.memory.space, win = memoryWindow(sp);
      if (zoom.dataset.mapZoom === 'in') zoomAddressMap(sp, .68, .5);
      else if (zoom.dataset.mapZoom === 'out') zoomAddressMap(sp, 1.45, .5);
      else { win.start = win.fitStart; win.end = win.fitEnd; renderAddressMap(sp); }
      return;
    }
    const memSort = t.closest('[data-mem-sort]');
    if (memSort) {
      const key = memSort.dataset.memSort;
      if (state.memory.sortKey === key) state.memory.sortDir *= -1; else { state.memory.sortKey = key; state.memory.sortDir = (key === 'length' || key === 'start' || key === 'stop') ? 1 : 1; }
      render(); return;
    }
    const memRow = t.closest('[data-memory-row]');
    if (memRow) { const parts = memRow.dataset.memoryRow.split(':'); openSegmentDrawer(Number(parts[1]), parts[0] === 'removed'); return; }
    const openRemoved = t.closest('[data-open-removed]'); if (openRemoved) { openSegmentDrawer(Number(openRemoved.dataset.openRemoved), true); return; }
    const openSeg = t.closest('[data-open-seg]'); if (openSeg) { openSegmentDrawer(Number(openSeg.dataset.openSeg)); return; }
    const openSym = t.closest('[data-open-symbol]'); if (openSym) { openSymbolDrawer(Number(openSym.dataset.openSymbol)); return; }
    const locate = t.closest('[data-locate-seg]');
    if (locate) { const seg = state.model.segments[Number(locate.dataset.locateSeg)]; state.memory.space = seg.space === '?' ? 'I' : seg.space; state.selectedSegment = seg.index; closeDrawer(); go('memory'); return; }
    const modMetric = t.closest('[data-module-metric]');
    if (modMetric) { state.modules.metric = modMetric.dataset.moduleMetric; render(); return; }
    const modSort = t.closest('[data-mod-sort]');
    if (modSort) { const key = modSort.dataset.modSort; if (state.modules.sortKey === key) state.modules.sortDir *= -1; else { state.modules.sortKey = key; state.modules.sortDir = key === 'name' ? 1 : -1; } render(); return; }
    const mod = t.closest('[data-module]'); if (mod) { openModuleDrawer(mod.dataset.module); return; }
    const symFilter = t.closest('[data-symbol-filter]'); if (symFilter) { state.symbols.filter = symFilter.dataset.symbolFilter; render(); return; }
    const symSort = t.closest('[data-sym-sort]');
    if (symSort) { const key = symSort.dataset.symSort; if (state.symbols.sortKey === key) state.symbols.sortDir *= -1; else { state.symbols.sortKey = key; state.symbols.sortDir = 1; } render(); return; }
    const symRow = t.closest('[data-symbol]'); if (symRow) { openSymbolDrawer(Number(symRow.dataset.symbol)); return; }
    const ovMode = t.closest('[data-overlay-mode]'); if (ovMode) { state.overlay.mode = ovMode.dataset.overlayMode; render(); return; }
    const jumpReuse = t.closest('[data-overlay-jump-reuse]'); if (jumpReuse) { state.overlay.mode = 'reuse'; render(); return; }
    const reuseRow = t.closest('[data-reuse-node]'); if (reuseRow) { state.overlay.selected = reuseRow.dataset.reuseNode; state.overlay.mode = 'graph'; state.overlay.transform = { x: 0, y: 0, k: 1 }; render(); return; }
    const nodePick = t.closest('[data-node-pick]');
    if (nodePick) { const layout = getGraphLayout(); const n = layout.nodes[Number(nodePick.dataset.nodePick)]; if (n) { state.overlay.selected = n.id; render(); } return; }
    const openOverlay = t.closest('[data-open-overlay-node]');
    if (openOverlay) { state.overlay.mode = 'graph'; state.overlay.selected = openOverlay.dataset.openOverlayNode; state.overlay.query = ''; state.overlay.transform = { x: 0, y: 0, k: 1 }; closeDrawer(); go('overlay'); return; }
    if (t.closest('[data-graph-reset]')) { state.overlay.transform = { x: 0, y: 0, k: 1 }; const g = $('#graph-viewport-transform'); applyGraphTransform(); return; }
    const graphNode = t.closest('[data-node-index]');
    if (graphNode && !suppressGraphClick && !graphDragging) {
      const layout = getGraphLayout(), n = layout.nodes[Number(graphNode.dataset.nodeIndex)];
      if (n) { state.overlay.selected = n.id; render(); }
      return;
    }
    const clear = t.closest('[data-clear-search]');
    if (clear) {
      const which = clear.dataset.clearSearch;
      if (which === 'memory') state.memory.query = ''; else if (which === 'modules') state.modules.query = ''; else if (which === 'symbols') state.symbols.query = ''; else if (which === 'overlay') state.overlay.query = '';
      render(); return;
    }
    const exp = t.closest('[data-export]'); if (exp) { exportReport(exp.dataset.export); $('#export-menu').hidden = true; return; }
    const segAudit = null;
  });

  document.addEventListener('input', function (e) {
    const t = e.target;
    if (!(t instanceof HTMLInputElement)) return;
    if (t.id === 'memory-search') { state.memory.query = t.value; rerenderKeepingFocus('memory-search'); }
    else if (t.id === 'module-search') { state.modules.query = t.value; rerenderKeepingFocus('module-search'); }
    else if (t.id === 'symbol-search') { state.symbols.query = t.value; rerenderKeepingFocus('symbol-search'); }
    else if (t.id === 'graph-search') { state.overlay.query = t.value; state.overlay.selected = null; rerenderKeepingFocus('graph-search'); }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if ($('#detail-drawer').classList.contains('is-open')) closeDrawer();
      else if (!$('#export-menu').hidden) $('#export-menu').hidden = true;
      return;
    }
    if (e.target && e.target.id === 'graph-search' && e.key === 'Enter') {
      const q = state.overlay.query.trim().toLowerCase();
      if (!q) return;
      const layout = getGraphLayout();
      const hit = layout.nodes.find(function (n) { return (n.id + ' ' + (n.ref.moduleName || '')).toLowerCase().includes(q); });
      if (hit) { state.overlay.selected = hit.id; state.overlay.query = ''; render(); }
    }
  });
  $('#file-input').addEventListener('change', function (e) { const file = e.target.files && e.target.files[0]; if (file) readFile(file); e.target.value = ''; });
  $('#btn-open').addEventListener('click', function () { $('#file-input').click(); });
  $('#btn-export').addEventListener('click', function (e) { e.stopPropagation(); const menu = $('#export-menu'); menu.hidden = !menu.hidden; });
  $('#drawer-close').addEventListener('click', closeDrawer);
  $('#drawer-backdrop').addEventListener('click', closeDrawer);
  window.addEventListener('resize', function () {
    if (!state.model || state.view !== 'memory') return;
    if (state.memory.space === 'C' || state.memory.space === 'X') renderAddressMap(state.memory.space);
  });
  let dragDepth = 0;
  window.addEventListener('dragenter', function (e) { if (!state.model) return; if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) { e.preventDefault(); dragDepth++; $('#drop-veil').hidden = false; } });
  window.addEventListener('dragover', function (e) { if (state.model && e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) e.preventDefault(); });
  window.addEventListener('dragleave', function (e) { if (!state.model) return; dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('#drop-veil').hidden = true; });
  window.addEventListener('drop', function (e) { if (!state.model) return; e.preventDefault(); dragDepth = 0; $('#drop-veil').hidden = true; const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f) readFile(f); });

  // ---------------------------------------------------------------------------
  // Export
  // ---------------------------------------------------------------------------
  function downloadBlob(name, content, mime) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1200);
  }
  function exportBase() { return state.fileName.replace(/\.[^.]+$/, '') || 'firmware'; }
  function csvCell(value) { const s = String(value == null ? '' : value); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  function buildMarkdown() {
    const m = state.model, s = m.summary, st = overlayStats();
    const lines = [];
    lines.push('# ' + state.fileName + ' · LX51 map 分析报告');
    lines.push('');
    lines.push('- 工具：' + m.fileInfo.tool);
    lines.push('- 构建时间：' + (m.fileInfo.timestamp || '未知'));
    lines.push('- 目标：' + (m.target.cpuMode || '8051') + ' / ' + (m.target.memoryModel || '未知') + ' memory model');
    lines.push('- 链接结果：' + (m.linkStatus.raw || '未记录'));
    lines.push('- 生成时间：' + new Date().toLocaleString('zh-CN'));
    lines.push('');
    lines.push('## 1. 体积摘要');
    lines.push('');
    lines.push('| 指标 | 数值 | 说明 |');
    lines.push('| --- | ---: | --- |');
    lines.push('| 程序存储 CODE + CONST | ' + fmtInt(s.programBytes) + ' B | CODE ' + fmtInt(s.codeBytes) + ' B + CONST ' + fmtInt(s.constBytes) + ' B |');
    lines.push('| Program Size data | ' + fmtFixed(Math.floor(s.internalLogicalBits / 8), s.internalLogicalBits % 8) + ' | DATA ' + s.dataBytes + ' B + IDATA ' + s.idataBytes + ' B + BIT ' + s.bitCount + ' bit |');
    lines.push('| 内部 RAM 物理并集 | ' + s.internalPhysicalBytes + ' B / 256 B | I:0x0000–0x' + hex(m.internal.lastByte, 2) + '，DATA / IDATA / BIT 共用地址 |');
    lines.push('| XDATA | ' + fmtInt(s.xdataBytes) + ' B / 65,536 B | 含 Overlay 保留 ' + s.overlayReservedXdata + ' B |');
    lines.push('| 已移除段 | ' + fmtInt(s.removedBytes) + ' B / ' + s.removedSegmentCount + ' 段 | REMOVEUNUSED 回收，不计入镜像 |');
    lines.push('');
    lines.push('## 2. 内存类别');
    lines.push('');
    lines.push('| 类别 | 段数 | 有效字节 | BIT 位数 | 占比（按对应空间） |');
    lines.push('| --- | ---: | ---: | ---: | ---: |');
    Object.keys(m.totalsByClass).sort().forEach(function (c) {
      const x = m.totalsByClass[c];
      const count = m.segments.filter(function (g) { return g.kind !== 'gap' && g.memClass === c; }).length;
      const denom = c === 'CODE' || c === 'CONST' ? 65536 : c === 'XDATA' ? 65536 : c === 'DATA' ? 128 : c === 'IDATA' ? 256 : c === 'BIT' ? 128 * 8 : 65536;
      const pct = c === 'BIT' ? x.bits / denom * 100 : x.bytes / denom * 100;
      lines.push('| ' + c + ' | ' + count + ' | ' + fmtInt(x.bytes) + ' | ' + fmtInt(x.bits) + ' | ' + pct.toFixed(3) + '% |');
    });
    lines.push('');
    lines.push('> 注：CODE 与 CONST 共用 C: 地址空间；DATA、IDATA、BIT 共用 I: 地址空间。上表按链接器逻辑类别统计，物理格阵视图按字节去重。');
    lines.push('');
    lines.push('## 3. 模块贡献');
    lines.push('');
    lines.push('| 模块 | 类型 | 编译器 | CODE | CONST | XDATA | DATA | IDATA | BIT(bit) | 程序体积 | 已移除 |');
    lines.push('| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
    m.modules.slice().sort(function (a, b) { return b.programBytes - a.programBytes; }).forEach(function (mod) {
      lines.push('| ' + mod.label + ' | ' + mod.kind + ' | ' + (mod.compiler || '—') + (mod.compilerVersion ? ' ' + mod.compilerVersion : '') + ' | ' + mod.code + ' | ' + mod.const + ' | ' + mod.xdata + ' | ' + mod.data + ' | ' + mod.idata + ' | ' + mod.bit + ' | ' + mod.programBytes + ' | ' + mod.removedBytes + ' B / ' + mod.removedCount + ' 段 |');
    });
    lines.push('');
    lines.push('## 4. 自动洞察');
    lines.push('');
    const biggest = m.segments.filter(function (x) { return x.kind !== 'gap' && x.memClass === 'CODE'; }).sort(function (a, b) { return b.bytes - a.bytes; })[0];
    if (biggest) lines.push('- **最大代码段**：`' + biggest.name + '`，' + fmtInt(biggest.bytes) + ' B，占 CODE ' + (biggest.bytes / Math.max(1, s.codeBytes) * 100).toFixed(1) + '%，归属 ' + biggest.ownerLabel + '。');
    lines.push('- **未引用空间回收**：' + s.removedSegmentCount + ' 个段共 ' + fmtInt(s.removedBytes) + ' B。');
    if (st.reserved) lines.push('- **Overlay 复用**：' + st.users.length + ' 个函数的 XDATA 局部区逻辑需求合计 ' + st.demand + ' B；链接器只保留 ' + st.reserved + ' B，复用节省 ' + st.saved + ' B（' + (st.saved / Math.max(1, st.demand) * 100).toFixed(0) + '%）。峰值地址 X:0x' + hex(st.cells.slice().sort(function (a, b) { return b.count - a.count; })[0].address, 4) + ' 同时覆盖 ' + st.peak + ' 个函数区间。');
    lines.push('');
    lines.push('### 已移除段（按长度降序）');
    lines.push('');
    lines.push('| 长度 | 类别 | 原始段名 | 所属模块 |');
    lines.push('| ---: | --- | --- | --- |');
    m.removed.slice().sort(function (a, b) { return b.bytes - a.bytes; }).forEach(function (x) { lines.push('| ' + fmtSegLength(x) + ' | ' + x.memClass + ' | ' + x.name + ' | ' + x.ownerLabel + ' |'); });
    lines.push('');
    lines.push('## 5. Overlay 调用网络');
    lines.push('');
    lines.push('共 ' + m.overlay.nodes.length + ' 个函数/模块节点、' + m.overlay.edges.length + ' 条直接调用边；以下为有 XDATA Overlay 局部区的函数：');
    lines.push('');
    lines.push('| 函数 | 模块 | XDATA START | STOP | 长度 | 下游调用数 |');
    lines.push('| --- | --- | ---: | ---: | ---: | ---: |');
    st.users.forEach(function (row) { lines.push('| ' + row.functionName + ' | ' + row.moduleName + ' | 0x' + hex(row.xdataGroup.start.address, 4) + ' | 0x' + hex(row.xdataGroup.stop.address, 4) + ' | ' + (row.xdataGroup.stop.address - row.xdataGroup.start.address + 1) + ' B | ' + row.callees.length + ' |'); });
    lines.push('');
    lines.push('## 6. 一致性校验');
    lines.push('');
    lines.push('| 校验项 | 计算值 | 期望值 | 结果 |');
    lines.push('| --- | ---: | ---: | --- |');
    m.audit.forEach(function (a) { lines.push('| ' + a.label + ' | ' + fmtTotalBits(a.actual) + ' | ' + fmtTotalBits(a.expected) + ' | ' + (a.ok ? '通过' : '不一致') + ' |'); });
    lines.push('');
    lines.push('---');
    lines.push('');
    lines.push('由 MapLens LX v' + Parser.version + ' 在浏览器本地生成。解析口径针对 Keil LX51 LINKER/LOCATER 输出。');
    return lines.join('\n');
  }
  function buildCsv() {
    const m = state.model;
    const cols = ['状态','地址空间','内存类别','起始地址','结束地址','长度字段','有效字节','位数','对齐','重定位','段名','语义角色','所属模块','编译器/工具'];
    const rows = [cols];
    m.segments.forEach(function (seg) {
      const input = m.inputModules.find(function (x) { return x.id === seg.ownerId; });
      rows.push([seg.kind === 'gap' ? 'GAP' : 'ALLOCATED', seg.space, seg.memClass, seg.start.raw, seg.stop.raw, seg.lengthRaw, seg.bytes, seg.bits, seg.align, seg.reloc, seg.name, seg.roleLabel + (seg.functionName ? ':' + seg.functionName : ''), seg.ownerLabel, input ? input.compiler + ' ' + input.compilerVersion : '']);
    });
    m.removed.forEach(function (seg) {
      const input = m.inputModules.find(function (x) { return x.id === seg.ownerId; });
      rows.push(['REMOVED', seg.space, seg.memClass, '', '', seg.lengthRaw, seg.bytes, seg.bits, seg.align, seg.reloc, seg.name, seg.roleLabel + (seg.functionName ? ':' + seg.functionName : ''), seg.ownerLabel, input ? input.compiler + ' ' + input.compilerVersion : '']);
    });
    return '\ufeff' + rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n');
  }
  function exportReport(type) {
    const m = state.model; if (!m) return;
    const base = exportBase();
    if (type === 'md') { downloadBlob(base + '-analysis.md', buildMarkdown(), 'text/markdown;charset=utf-8'); toast('已导出 Markdown 分析报告'); }
    else if (type === 'csv') { downloadBlob(base + '-segments.csv', buildCsv(), 'text/csv;charset=utf-8'); toast('已导出段地址表 CSV'); }
    else if (type === 'json') {
      const json = JSON.stringify(m, function (key, value) {
        if (value instanceof Map) return { __type: 'Map', entries: Array.from(value.entries()) };
        if (value instanceof Set) return { __type: 'Set', values: Array.from(value.values()) };
        return value;
      }, 2);
      downloadBlob(base + '-model.json', json, 'application/json;charset=utf-8');
      toast('已导出完整 JSON 解析模型');
    }
  }

  async function boot() {
    try {
      const response = await fetch('samples/YX.map', { cache: 'no-store' });
      if (!response.ok) throw new Error('sample unavailable');
      const buffer = await response.arrayBuffer();
      loadBytes(buffer, 'YX.map');
    } catch (_) {
      state.model = null;
      updateChrome();
      render();
    }
  }
  boot();
})();
