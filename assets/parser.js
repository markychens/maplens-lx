/*
 * MapLens LX — Keil LX51 linker map parser.
 * Pure JavaScript, no DOM and no third-party dependencies.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MapLensParser = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VERSION = '1.0.0';
  const CLASS_SPACE = {
    CODE: 'C', CONST: 'C',
    XDATA: 'X', EDATA: 'X', HDATA: 'X', PDATA: 'X',
    DATA: 'I', IDATA: 'I', BIT: 'I', BDATA: 'I'
  };
  const SPACE_LABEL = { C: 'CODE', I: 'INTERNAL RAM', X: 'XDATA' };
  const CLASS_LABEL = {
    CODE: '程序代码', CONST: '常量', XDATA: '外部数据', DATA: '直接数据',
    IDATA: '间接数据', BIT: '位数据', EDATA: '扩展数据', HDATA: '大模型数据',
    PDATA: '分页数据', BDATA: '位寻址字节'
  };

  function hex(value, width) {
    return Number(value).toString(16).toUpperCase().padStart(width || 2, '0');
  }

  function parseFixed(token) {
    // "000001H.3" is LX51's fixed-point notation: 1 byte + 3 bits.
    const m = String(token).match(/^([0-9A-F]+)H(?:\.(\d+))?$/i);
    if (!m) return null;
    const base = parseInt(m[1], 16);
    const frac = m[2] ? Number(m[2]) : null;
    return {
      raw: token,
      base: base,
      bits: frac === null ? null : frac,
      totalBits: frac === null ? base * 8 : base * 8 + frac
    };
  }

  function parseAddr(token) {
    const v = parseFixed(token);
    if (!v) return null;
    return { address: v.base, bit: v.bits, raw: token };
  }

  function parseRange(token) {
    if (!token || /^-+$/.test(token)) return null;
    const a = parseAddr(token);
    return a ? { address: a.address, bit: a.bit, raw: a.raw } : null;
  }

  function basename(path) {
    const parts = String(path || '').split(/[\\/]/);
    return parts[parts.length - 1] || String(path || '');
  }

  function normalizeText(input) {
    let text = typeof input === 'string' ? input : new TextDecoder('gb18030').decode(input);
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    // Form feeds prefix LX51 page headers. Keeping them in place lets the
    // physical line count stay identical to the original listing.
    return text.replace(/\r\n?/g, '\n');
  }

  function isPageFurniture(line) {
    return /^\s*LX51 LINKER\/LOCATER\b.*\bPAGE\s+\d+\s*$/i.test(line) ||
      /^\s*LX51 LINKER\/LOCATER\b.*\b\d{2}\/\d{2}\/\d{4}\s+\d{2}:\d{2}:\d{2}\b.*\bPAGE\s+\d+\s*$/i.test(line);
  }

  function spaceForClass(memClass) {
    return CLASS_SPACE[String(memClass || '').toUpperCase()] || '?';
  }

  function decodeSegmentName(name, memClass, kind) {
    if (kind === 'gap') return { role: 'gap', roleLabel: '地址空洞' };
    if (kind === 'register-bank') return { role: 'register-bank', roleLabel: '工作寄存器区' };
    if (kind === 'linker-group') return { role: 'overlay-group', roleLabel: 'Overlay 保留区' };
    if (/^\?C\?/i.test(name)) return { role: 'runtime', roleLabel: 'C51 运行时' };
    if (/^\?C_INIT/i.test(name) || /^\?C_C51STARTUP/i.test(name)) return { role: 'startup', roleLabel: '启动代码' };
    if (name === '?STACK') return { role: 'stack', roleLabel: '栈区' };
    const m = String(name).match(/^\?([A-Z]{2})\?([^?]+)\?([^?]+)$/i);
    if (m) {
      const tag = m[1].toUpperCase();
      const roles = {
        PR: ['function', '函数代码'], CO: ['constant', '常量数据'], XD: ['xdata', '外部变量'],
        DT: ['data', '直接变量'], ID: ['idata', '间接变量'], BI: ['bit', '位变量'],
        BA: ['bdata', '位寻址变量']
      };
      if (tag === 'CO' && memClass === 'CODE' && /STARTUP/i.test(m[2])) {
        return { role: 'startup', roleLabel: '启动相关代码', functionName: null, moduleHint: m[3] };
      }
      if (roles[tag]) return { role: roles[tag][0], roleLabel: roles[tag][1], functionName: tag === 'PR' ? m[2] : null, moduleHint: m[3] };
    }
    if (/^_?[A-Z]+_GROUP_$/i.test(name)) return { role: 'overlay-group', roleLabel: 'Overlay 保留区' };
    return { role: memClass === 'CODE' ? 'code' : 'data', roleLabel: CLASS_LABEL[memClass] || memClass };
  }

  function parse(textInput) {
    const text = normalizeText(textInput);
    const rawLines = text.split('\n');
    const lines = rawLines.filter(function (line) { return !isPageFurniture(line); });
    const warnings = [];

    if (!/LX51\s+LINKER\/LOCATER/i.test(text.slice(0, 600))) {
      const error = new Error('这不是可识别的 Keil LX51 map 文件。MapLens LX 当前解析 LX51 LINKER/LOCATER 输出。');
      error.code = 'UNSUPPORTED_FORMAT';
      throw error;
    }

    function findIndex(re) {
      for (let i = 0; i < lines.length; i++) if (re.test(lines[i])) return i;
      return -1;
    }

    // ---------- Header and invocation ----------
    const firstHeader = rawLines.find(function (l) { return /LX51\s+LINKER\/LOCATER/i.test(l); }) || '';
    const headerMatch = firstHeader.replace(/\f/g, '').match(/^(.*?V([\d.]+))\s+(\d{2}\/\d{2}\/\d{4})\s+(\d{2}:\d{2}:\d{2})/i);
    const fileInfo = {
      format: 'keil-lx51',
      tool: headerMatch ? headerMatch[1].trim() : 'LX51 LINKER/LOCATER',
      version: headerMatch ? headerMatch[2] : '',
      date: headerMatch ? headerMatch[3] : '',
      time: headerMatch ? headerMatch[4] : '',
      timestamp: headerMatch ? headerMatch[3] + ' ' + headerMatch[4] : '',
      lineCount: rawLines.length,
      rawLength: typeof textInput === 'string' ? new Blob([textInput]).size : (textInput && textInput.byteLength) || text.length,
      parserVersion: VERSION
    };

    let invokedRawParts = [];
    const invLine = lines.findIndex(function (l) { return /INVOKED BY:/i.test(l); });
    if (invLine >= 0) {
      const after = lines[invLine].slice(lines[invLine].toUpperCase().indexOf('INVOKED BY:') + 11).trim();
      if (after) invokedRawParts.push(after);
      let i = invLine + 1;
      if (i < lines.length && lines[i].trim() && !/^\s*>>/.test(lines[i])) {
        invokedRawParts.push(lines[i].trim());
        i++;
      }
      for (; i < lines.length; i++) {
        if (/^\s*>>/.test(lines[i])) invokedRawParts.push(lines[i].replace(/^\s*>> ?/, ''));
        else break;
      }
    }
    const invokedRaw = invokedRawParts.join('').trim();
    const invokedTokens = invokedRaw.match(/"[^"]+"|[^\s]+/g) || [];
    const cleanTokens = invokedTokens.map(function (t) { return t.replace(/^"|"$/g, ''); });
    const invocation = {
      raw: invokedRaw,
      executable: cleanTokens[0] || '',
      args: cleanTokens.slice(1),
      flags: cleanTokens.slice(1).filter(function (t) { return /^[A-Z][A-Z0-9_]+$/.test(t) && t !== 'TO' && t !== 'PRINT'; })
    };

    const cpuLine = lines.find(function (l) { return /^\s*CPU MODE:/i.test(l); });
    const modelLine = lines.find(function (l) { return /^\s*MEMORY MODEL:/i.test(l); });
    const target = {
      cpuMode: cpuLine ? cpuLine.replace(/^\s*CPU MODE:\s*/i, '').trim() : '',
      memoryModel: modelLine ? modelLine.replace(/^\s*MEMORY MODEL:\s*/i, '').trim() : ''
    };

    // ---------- Input modules ----------
    const inputStart = findIndex(/^INPUT MODULES INCLUDED:/i);
    const activeStart = findIndex(/^ACTIVE MEMORY CLASSES OF MODULE:/i);
    const inputModules = [];
    if (inputStart >= 0) {
      const inputEnd = activeStart > inputStart ? activeStart : Math.min(lines.length, inputStart + 400);
      for (let i = inputStart + 1; i < inputEnd; i++) {
        const entry = lines[i].match(/^\s{2}(\S.*?)\s+\(([^()]+)\)\s*$/);
        if (!entry) continue;
        let compilerRaw = '';
        for (let j = i + 1; j < Math.min(inputEnd, i + 4); j++) {
          const c = lines[j].match(/^\s+COMMENT TYPE\s+\d+:\s*(.+?)\s*$/i);
          if (c) { compilerRaw = c[1]; break; }
          if (/^\s{2}\S/.test(lines[j])) break;
        }
        const v = compilerRaw.match(/V(\d+(?:\.\d+)+)/i);
        let compiler = compilerRaw;
        if (/C51/i.test(compilerRaw)) compiler = 'C51';
        else if (/AX51/i.test(compilerRaw)) compiler = 'AX51';
        else if (/A51|ASM51/i.test(compilerRaw)) compiler = 'A51';
        inputModules.push({
          index: inputModules.length,
          id: entry[2].trim(),
          path: entry[1].trim(),
          file: basename(entry[1].trim()),
          kind: /\.(lib|a)$/i.test(entry[1].trim()) ? 'library' : 'object',
          compilerRaw: compilerRaw,
          compiler: compiler,
          compilerVersion: v ? v[1] : ''
        });
      }
    }
    const moduleById = new Map();
    for (const mod of inputModules) if (!moduleById.has(mod.id)) moduleById.set(mod.id, mod);
    const knownIds = new Set(inputModules.map(function (m) { return m.id; }));

    const outputHeader = lines.find(function (l) { return /^(?:MEMORY MAP|OVERLAY MAP|PUBLIC SYMBOLS|SYMBOL TABLE) OF MODULE:/i.test(l); }) || '';
    const om = outputHeader.match(/^[^:]+:\s+(.+?)\s+\(([^()]+)\)\s*$/);
    const outputModule = om ? { path: om[1].trim(), id: om[2].trim(), file: basename(om[1].trim()) } : { path: '', id: '', file: '' };

    // ---------- Active memory classes ----------
    const activeClasses = [];
    if (activeStart >= 0) {
      for (let i = activeStart + 1; i < lines.length; i++) {
        if (/^MEMORY MAP OF MODULE:/i.test(lines[i])) break;
        const m = lines[i].match(/^([CIX]):([0-9A-F]+)H(?:\.(\d+))?\s+([CIX]):([0-9A-F]+)H(?:\.(\d+))?\s+([CIX]):([0-9A-F]+)H(?:\.(\d+))?\s+([0-9A-F]+)H(?:\.(\d+))?\s+(\S+)\s*$/i);
        if (!m) continue;
        const usedHex = parseInt(m[10], 16);
        const usedFrac = m[11] !== undefined ? Number(m[11]) : null;
        const name = m[12].toUpperCase();
        activeClasses.push({
          name: name,
          label: CLASS_LABEL[name] || name,
          space: m[1].toUpperCase(),
          base: { address: parseInt(m[2], 16), bit: m[3] !== undefined ? Number(m[3]) : null },
          start: { address: parseInt(m[5], 16), bit: m[6] !== undefined ? Number(m[6]) : null },
          end: { address: parseInt(m[8], 16), bit: m[9] !== undefined ? Number(m[9]) : null },
          used: {
            raw: m[10] + 'H' + (usedFrac !== null ? '.' + usedFrac : ''),
            hex: usedHex,
            bytes: name === 'BIT' ? Math.floor((usedHex * 8 + (usedFrac || 0)) / 8) : usedHex,
            bits: usedFrac,
            totalBits: usedHex * 8 + (usedFrac || 0)
          }
        });
      }
    }

    // ---------- Memory map and removed segments ----------
    const segments = [];
    const removed = [];
    const memStart = findIndex(/^MEMORY MAP OF MODULE:/i);
    const overlayStart = findIndex(/^OVERLAY MAP OF MODULE:/i);
    let rawMode = 'allocated';
    let mapSpace = '?';
    if (memStart >= 0) {
      const memEnd = overlayStart > memStart ? overlayStart : lines.length;
      for (let i = memStart + 1; i < memEnd; i++) {
        const line = lines[i];
        if (/C\s+O\s+D\s+E\s+M\s+E\s+M\s+O\s+R\s+Y/i.test(line)) { mapSpace = 'C'; continue; }
        if (/X\s+D\s+A\s+T\s+A\s+M\s+E\s+M\s+O\s+R\s+Y/i.test(line)) { mapSpace = 'X'; continue; }
        if (/D\s+A\s+T\s+A\s+M\s+E\s+M\s+O\s+R\s+Y/i.test(line)) { mapSpace = 'I'; continue; }
        if (/R E M O V E D\s+S E G M E N T S/i.test(line)) { rawMode = 'removed'; continue; }
        if (rawMode === 'removed') {
          const dm = line.match(/^\s*\*DEL\*:\s*([0-9A-F]+H(?:\.[0-9]+)?)\s+(\S+)\s+(\S+)\s+(\S+)\s+(.+?)\s*$/i);
          if (!dm) continue;
          const fixed = parseFixed(dm[1]);
          const cls = dm[4].toUpperCase();
          const name = dm[5].trim();
          const rec = {
            index: removed.length,
            lengthRaw: dm[1],
            length: { bytes: cls === 'BIT' ? 0 : fixed.base, bits: cls === 'BIT' ? fixed.totalBits : 0, totalBits: fixed.totalBits },
            align: dm[2], reloc: dm[3], memClass: cls, space: spaceForClass(cls), name: name,
            removed: true
          };
          rec.semantic = decodeSegmentName(name, cls, 'allocated');
          Object.assign(rec, rec.semantic);
          removed.push(rec);
          continue;
        }
        // A gap row omits its memory-class column:
        //   000021H.3 000021H 000000H.5 --- --- **GAP**
        const gm = line.match(/^([0-9A-F]+H(?:\.[0-9]+)?)\s+([0-9A-F]+H(?:\.[0-9]+)?)\s+([0-9A-F]+H(?:\.[0-9]+)?)\s+(\S+)\s+(\S+)\s+\*\*GAP\*\*\s*$/i);
        if (gm) {
          const start = parseAddr(gm[1]), stop = parseAddr(gm[2]), len = parseFixed(gm[3]);
          const bits = len.totalBits;
          const startBit = start.bit !== null ? start.address * 8 + start.bit : start.address * 8;
          const rec = {
            index: segments.length, start: start, stop: stop, lengthRaw: gm[3], length: len,
            bytes: 0, bits: bits, align: gm[4], reloc: gm[5], memClass: '---',
            space: mapSpace === '?' ? 'I' : mapSpace, name: '**GAP**', rawName: '**GAP**', kind: 'gap', removed: false,
            semantic: { role: 'gap', roleLabel: '地址空洞' }, role: 'gap', roleLabel: '地址空洞',
            startBit: startBit, endBit: startBit + bits - 1
          };
          rec.stopAddress = Math.floor(rec.endBit / 8);
          segments.push(rec);
          continue;
        }
        // Avoid accidentally consuming the "* * * *" visual headers.
        const m = line.match(/^([0-9A-F]+H(?:\.[0-9]+)?)\s+([0-9A-F]+H(?:\.[0-9]+)?)\s+([0-9A-F]+H(?:\.[0-9]+)?)\s+(\S+)\s+(\S+)\s+(\S+)\s+(.+?)\s*$/i);
        if (!m) continue;
        const start = parseAddr(m[1]);
        const stop = parseAddr(m[2]);
        const len = parseFixed(m[3]);
        const cls = m[6].toUpperCase();
        let name = m[7].trim();
        let kind = 'allocated';
        if (/\*\*GAP\*\*/i.test(name)) kind = 'gap';
        else if (/^"?REG\s+BANK/i.test(name)) kind = 'register-bank';
        else if (/^_?(?:BIT|XDATA)_GROUP_$/i.test(name)) kind = 'linker-group';
        const isBit = cls === 'BIT';
        const bytes = isBit ? 0 : len.base;
        const bits = isBit ? len.totalBits : 0;
        const rec = {
          index: segments.length,
          start: start,
          stop: stop,
          lengthRaw: m[3],
          length: len,
          bytes: bytes,
          bits: bits,
          align: m[4],
          reloc: m[5],
          memClass: cls,
          space: kind === 'gap' ? (mapSpace === '?' ? spaceForClass(cls) : mapSpace) : spaceForClass(cls),
          name: name.replace(/^"|"$/g, ''),
          rawName: name,
          kind: kind,
          removed: false
        };
        rec.semantic = decodeSegmentName(rec.name, cls, kind);
        Object.assign(rec, rec.semantic);
        rec.startBit = start.bit !== null ? start.address * 8 + start.bit : start.address * 8;
        rec.endBit = rec.startBit + (isBit || kind === 'gap' ? bits : bytes * 8) - 1;
        rec.stopAddress = isBit || kind === 'gap' ? Math.floor(rec.endBit / 8) : start.address + Math.max(0, bytes - 1);
        segments.push(rec);
      }
    }

    // ---------- Owner inference ----------
    function ownerDesc(id, label, pseudo) {
      if (pseudo) return { ownerId: id, ownerLabel: label, ownerPseudo: true };
      const mod = moduleById.get(id);
      return { ownerId: id, ownerLabel: mod ? mod.file : label || id, ownerPseudo: false };
    }
    function inferOwner(name, memClass, kind) {
      const upper = String(name || '').toUpperCase();
      if (kind === 'gap') return ownerDesc(null, null, true);
      if (kind === 'linker-group') return ownerDesc('__OVERLAY__', 'Overlay 保留区', true);
      if (/^\?C\?/.test(upper) || upper === '?STACK' || /^\?C_INIT/.test(upper) || /^\?C_C51STARTUP/.test(upper)) {
        return ownerDesc('__RUNTIME__', 'C51L.LIB · Runtime', true);
      }
      if (/^"?REG\s+BANK/i.test(name)) {
        const startId = inputModules.find(function (m) { return /STARTUP/i.test(m.file) || /\?C_STARTUP/i.test(m.id); });
        return startId ? ownerDesc(startId.id, startId.file, false) : ownerDesc('__RUNTIME__', 'C51L.LIB · Runtime', true);
      }
      const tokens = upper.replace(/^\?/, '').split('?').filter(Boolean);
      for (let i = tokens.length - 1; i >= 0; i--) {
        const token = tokens[i];
        if (/^\d+$/.test(token)) continue;
        if (knownIds.has(token)) return ownerDesc(token, token, false);
        for (const id of knownIds) {
          const plain = id.replace(/^\?/, '').toUpperCase();
          if (plain === token || plain.endsWith('_' + token)) return ownerDesc(id, token, false);
        }
      }
      if (/STARTUP/.test(upper)) {
        const startId = inputModules.find(function (m) { return /STARTUP/i.test(m.id); });
        if (startId) return ownerDesc(startId.id, startId.file, false);
      }
      return ownerDesc('__OTHER__', '未归类 / Linker', true);
    }
    segments.forEach(function (seg) { Object.assign(seg, inferOwner(seg.name, seg.memClass, seg.kind)); });
    removed.forEach(function (seg) {
      Object.assign(seg, inferOwner(seg.name, seg.memClass, 'allocated'));
      seg.bytes = seg.length.bytes;
      seg.bits = seg.length.bits;
    });

    // ---------- Overlay map / static call graph ----------
    const overlayRows = [];
    let overlayEnd = findIndex(/^PUBLIC SYMBOLS OF MODULE:/i);
    if (overlayStart >= 0) {
      if (overlayEnd < overlayStart) overlayEnd = lines.length;
      let current = null;
      for (let i = overlayStart + 1; i < overlayEnd; i++) {
        const line = lines[i];
        if (!line.trim() || /^=+$/.test(line.trim())) continue;
        const child = line.match(/^\s*\+-->\s+(\S+)\s*$/);
        if (child) {
          if (current && current.callees.indexOf(child[1]) < 0) current.callees.push(child[1]);
          continue;
        }
        const row = line.match(/^(\S+)\s+(-----|[0-9A-F]+H)\s+(-----|[0-9A-F]+H)\s+(-----|[0-9A-F]+H)\s+(-----|[0-9A-F]+H)\s*$/i);
        if (row && row[1] !== 'FUNCTION/MODULE') {
          const slash = row[1].lastIndexOf('/');
          current = {
            id: row[1],
            name: row[1],
            functionName: slash >= 0 ? row[1].slice(0, slash) : row[1],
            moduleName: slash >= 0 ? row[1].slice(slash + 1) : '',
            bitGroup: row[2].startsWith('-') ? null : { start: parseRange(row[2]), stop: parseRange(row[3]), rawStart: row[2], rawStop: row[3] },
            xdataGroup: row[4].startsWith('-') ? null : { start: parseRange(row[4]), stop: parseRange(row[5]), rawStart: row[4], rawStop: row[5] },
            callees: []
          };
          overlayRows.push(current);
        }
      }
    }
    const overlayNodeMap = new Map();
    function ensureNode(name) {
      if (!overlayNodeMap.has(name)) {
        const slash = name.lastIndexOf('/');
        overlayNodeMap.set(name, {
          id: name, name: name,
          functionName: slash >= 0 ? name.slice(0, slash) : name,
          moduleName: slash >= 0 ? name.slice(slash + 1) : '',
          row: null, callees: [], callers: []
        });
      }
      return overlayNodeMap.get(name);
    }
    overlayRows.forEach(function (row) {
      const node = ensureNode(row.id);
      node.row = row;
      node.callees = row.callees.slice();
    });
    overlayRows.forEach(function (row) {
      row.callees.forEach(function (target) {
        const to = ensureNode(target);
        const from = overlayNodeMap.get(row.id);
        if (to.callers.indexOf(row.id) < 0) to.callers.push(row.id);
        if (!from.callees.includes(target)) from.callees.push(target);
      });
    });
    const overlayNodes = Array.from(overlayNodeMap.values());
    const overlayEdges = [];
    overlayNodes.forEach(function (from) {
      from.callees.forEach(function (to) { overlayEdges.push({ source: from.id, target: to, from: to }); });
    });
    const overlay = {
      rows: overlayRows,
      nodes: overlayNodes,
      edges: overlayEdges,
      nodeMap: overlayNodeMap,
      xdataUsers: overlayRows.filter(function (r) { return !!r.xdataGroup; }),
      bitUsers: overlayRows.filter(function (r) { return !!r.bitGroup; })
    };

    // Attach overlay rows to their memory-map code segments.
    segments.forEach(function (seg) {
      if (seg.role !== 'function') return;
      const candidate = overlayRows.find(function (row) {
        return row.functionName.toUpperCase() === String(seg.functionName || '').toUpperCase() &&
          (!row.moduleName || !seg.moduleHint || row.moduleName.toUpperCase() === String(seg.moduleHint).toUpperCase());
      });
      if (candidate) { seg.overlay = candidate; candidate.segmentIndex = seg.index; }
    });

    // ---------- Public symbols ----------
    const symbols = [];
    const pubStart = findIndex(/^PUBLIC SYMBOLS OF MODULE:/i);
    const symStart = findIndex(/^SYMBOL TABLE OF MODULE:/i);
    if (pubStart >= 0) {
      const pubEnd = symStart > pubStart ? symStart : lines.length;
      for (let i = pubStart + 1; i < pubEnd; i++) {
        const line = lines[i];
        if (!/\b(?:CODE|DATA|BIT|XDATA|CONST|NUMBER|IDATA)\b/.test(line)) continue;
        const m = line.match(/^\s*(?:(\*DEL\*|\*SFR\*):?\s*)?([0-9A-F]+)H(?:\.(\d+))?\s+(\S+)\s+(NEAR LAB|BYTE|WORD|BIT|DWORD|INT|CHAR|LONG|FLOAT|DOUBLE|---|POINTER|\S+)\s+(\S.*?)\s*$/i);
        if (!m) continue;
        const flag = m[1] ? m[1].replace(/[:*]/g, '').toUpperCase() : '';
        const memClass = m[4].toUpperCase();
        let type = m[5];
        let name = m[6];
        // Defensive fallback for an unknown two-word type such as FAR LAB.
        if (type === 'NEAR' || type === 'FAR') {
          const fix = name.match(/^(\S+)\s+(.+)$/);
          if (fix) { type += ' ' + fix[1]; name = fix[2]; }
        }
        const rawValue = parseInt(m[2], 16);
        let space = null;
        let address = null;
        if (memClass === 'NUMBER') space = 'NUMBER';
        else if (memClass === 'SFR' || flag === 'SFR') { space = 'SFR'; address = rawValue & 0xffff; }
        else if (memClass === 'CODE' || memClass === 'CONST') { space = 'C'; address = rawValue & 0xffff; }
        else if (memClass === 'XDATA') { space = 'X'; address = rawValue & 0xffff; }
        else if (memClass === 'DATA' || memClass === 'BIT' || memClass === 'IDATA') { space = 'I'; address = rawValue & 0xffff; }
        else { space = spaceForClass(memClass); address = rawValue & 0xffff; }
        const rec = {
          index: symbols.length,
          name: name.trim(),
          valueRaw: m[2] + 'H' + (m[3] !== undefined ? '.' + m[3] : ''),
          value: rawValue, bit: m[3] !== undefined ? Number(m[3]) : null,
          memClass: memClass, type: type, space: space, address: address,
          removed: flag === 'DEL', sfr: flag === 'SFR' || space === 'SFR'
        };
        symbols.push(rec);
      }
    }

    // ---------- Compiler symbol table: source line records ----------
    const functions = [];
    const functionsByModule = new Map();
    if (symStart >= 0) {
      let currentModule = null;
      let currentBlock = null;
      function finishBlock() {
        if (!currentBlock) return;
        if (currentBlock.lines.length) {
          const fn = {
            moduleId: currentModule,
            address: currentBlock.address,
            addressHex: hex(currentBlock.address, 4),
            lines: currentBlock.lines,
            startLine: Math.min.apply(null, currentBlock.lines.map(function (l) { return l.line; })),
            endLine: Math.max.apply(null, currentBlock.lines.map(function (l) { return l.line; }))
          };
          functions.push(fn);
          if (!functionsByModule.has(currentModule)) functionsByModule.set(currentModule, []);
          functionsByModule.get(currentModule).push(fn);
        }
        currentBlock = null;
      }
      for (let i = symStart + 1; i < lines.length; i++) {
        const line = lines[i];
        const moduleMark = line.match(/^\s+---\s+MODULE\s+---\s+---\s+(\S+)\s*$/i);
        if (moduleMark) { finishBlock(); currentModule = moduleMark[1]; continue; }
        if (/^Program Size:/i.test(line)) break;
        const block = line.match(/^\s+([0-9A-F]+)H\s+BLOCK\s+CODE\b.*\bLVL=(\d+)\s*$/i);
        if (block) {
          if (Number(block[2]) === 0) {
            finishBlock();
            currentBlock = { address: parseInt(block[1], 16) & 0xffff, lines: [] };
          }
          continue;
        }
        if (!currentBlock) continue;
        const lineRec = line.match(/^\s+([0-9A-F]+)H\s+LINE\s+CODE\s+---\s+#(\d+)\s*$/i);
        if (lineRec) {
          currentBlock.lines.push({ address: parseInt(lineRec[1], 16) & 0xffff, line: Number(lineRec[2]) });
          continue;
        }
        const blockEnd = line.match(/^\s+---\s+BLOCKEND\s+---\s+---\s+LVL=(\d+)\s*$/i);
        if (blockEnd && Number(blockEnd[1]) === 0) finishBlock();
      }
      finishBlock();
    }

    // ---------- Program size and link status ----------
    const sizeLine = lines.find(function (l) { return /^\s*Program Size:/i.test(l); }) || '';
    const programSize = { raw: sizeLine.trim(), present: !!sizeLine, code: null, const: null, xdata: null, data: null };
    if (sizeLine) {
      const get = function (key) {
        const m = sizeLine.match(new RegExp('\\b' + key + '=(\\d+(?:\\.\\d+)?)', 'i'));
        return m ? m[1] : null;
      };
      const parseDec = function (v) {
        if (v === null) return null;
        if (v.indexOf('.') < 0) return { raw: v, bytes: Number(v), bits: 0, totalBits: Number(v) * 8 };
        const p = v.split('.');
        return { raw: v, bytes: Number(p[0]), bits: Number(p[1]), totalBits: Number(p[0]) * 8 + Number(p[1]) };
      };
      programSize.code = parseDec(get('code'));
      programSize.const = parseDec(get('const'));
      programSize.xdata = parseDec(get('xdata'));
      programSize.data = parseDec(get('data'));
    }
    const completeLine = lines.find(function (l) { return /LX51 RUN COMPLETE\./i.test(l); }) || '';
    const cm = completeLine.match(/LX51 RUN COMPLETE\.\s+(\d+)\s+WARNING\(S\),\s+(\d+)\s+ERROR\(S\)/i);
    const linkStatus = {
      complete: !!cm,
      warnings: cm ? Number(cm[1]) : null,
      errors: cm ? Number(cm[2]) : null,
      raw: completeLine.trim()
    };

    // Other diagnostics emitted by LX51 (warnings/errors) outside the summary line.
    lines.forEach(function (line) {
      if (/^\s*(?:WARNING|ERROR)\s+[A-Z]?\d+/i.test(line) && !/WARNING\(S\)/i.test(line)) warnings.push(line.trim());
    });

    // ---------- Aggregates ----------
    const allocated = segments.filter(function (s) { return s.kind !== 'gap'; });
    const totalsByClass = {};
    allocated.forEach(function (seg) {
      if (!totalsByClass[seg.memClass]) totalsByClass[seg.memClass] = { bytes: 0, bits: 0 };
      totalsByClass[seg.memClass].bytes += seg.bytes;
      totalsByClass[seg.memClass].bits += seg.bits;
    });
    const totalBitsByClass = {};
    Object.keys(totalsByClass).forEach(function (k) { totalBitsByClass[k] = totalsByClass[k].bytes * 8 + totalsByClass[k].bits; });

    const removedByClass = {};
    removed.forEach(function (seg) {
      if (!removedByClass[seg.memClass]) removedByClass[seg.memClass] = { bytes: 0, bits: 0, count: 0 };
      removedByClass[seg.memClass].bytes += seg.bytes;
      removedByClass[seg.memClass].bits += seg.bits;
      removedByClass[seg.memClass].count++;
    });

    const internal = { usedBytes: 0, significantEnd: -1, lastByteAllocated: -1, bitsAllocated: 0 };
    const iBytes = new Map();
    allocated.forEach(function (seg) {
      if (seg.space !== 'I') return;
      if (seg.memClass === 'BIT') {
        internal.bitsAllocated += seg.bits;
        for (let a = seg.start.address; a <= seg.stopAddress; a++) {
          if (!iBytes.has(a)) iBytes.set(a, { byteSegments: [], bits: 0, bitMask: 0 });
          let cnt = 0;
          let mask = 0;
          for (let b = 0; b < 8; b++) {
            const bitPos = a * 8 + b;
            if (bitPos >= seg.startBit && bitPos <= seg.endBit) { cnt++; mask |= (1 << b); }
          }
          iBytes.get(a).bits |= cnt ? ((1 << cnt) - 1) : 0;
          iBytes.get(a).bitMask |= mask;
        }
      } else if (seg.bytes > 0) {
        for (let a = seg.start.address; a < seg.start.address + seg.bytes; a++) {
          if (!iBytes.has(a)) iBytes.set(a, { byteSegments: [], bits: 0, bitMask: 0 });
          iBytes.get(a).byteSegments.push(seg.index);
        }
      }
    });
    internal.usedBytes = iBytes.size;
    internal.addresses = Array.from(iBytes.keys()).sort(function (a, b) { return a - b; });
    if (internal.addresses.length) {
      internal.firstByte = internal.addresses[0];
      internal.lastByte = internal.addresses[internal.addresses.length - 1];
      internal.spanBytes = internal.lastByte - internal.firstByte + 1;
    } else { internal.firstByte = null; internal.lastByte = null; internal.spanBytes = 0; }
    internal.capacityBytes = 256;
    internal.occupied = iBytes;

    const ownedSpaces = { C: 'C', I: 'I', X: 'X' };
    const spaces = {};
    Object.keys(ownedSpaces).forEach(function (space) {
      const list = allocated.filter(function (s) { return s.space === space; });
      const actives = activeClasses.filter(function (a) { return a.space === space; });
      const capacity = actives.length ? actives[0].end.address - actives[0].start.address + 1 : null;
      spaces[space] = {
        id: space, label: SPACE_LABEL[space],
        segments: list,
        capacity: space === 'I' ? 256 : capacity,
        minAddress: list.length ? Math.min.apply(null, list.map(function (s) { return s.start.address; })) : 0,
        maxAddress: list.length ? Math.max.apply(null, list.map(function (s) { return s.stopAddress; })) : 0
      };
    });

    const audit = [];
    function addAudit(key, label, expected, actual, unit) {
      audit.push({ key: key, label: label, expected: expected, actual: actual, unit: unit, ok: expected === actual });
    }
    if (programSize.present) {
      addAudit('code', 'Program Size · code', programSize.code && programSize.code.totalBits, totalBitsByClass.CODE || 0, 'bit');
      addAudit('const', 'Program Size · const', programSize.const && programSize.const.totalBits, totalBitsByClass.CONST || 0, 'bit');
      addAudit('xdata', 'Program Size · xdata', programSize.xdata && programSize.xdata.totalBits, totalBitsByClass.XDATA || 0, 'bit');
      addAudit('data', 'Program Size · data', programSize.data && programSize.data.totalBits,
        (totalBitsByClass.DATA || 0) + (totalBitsByClass.IDATA || 0) + (totalBitsByClass.BIT || 0), 'bit');
    }
    activeClasses.forEach(function (a) {
      addAudit('active-' + a.name, a.name + ' active table', a.used.totalBits, totalBitsByClass[a.name] || 0, 'bit');
    });

    // ---------- Module aggregates ----------
    const modulesMap = new Map();
    function ensureModule(id, label, meta) {
      if (!modulesMap.has(id)) {
        modulesMap.set(id, Object.assign({
          id: id, label: label || id, file: label || id, kind: 'object', compiler: '', compilerVersion: '',
          code: 0, const: 0, xdata: 0, data: 0, idata: 0, bit: 0, other: 0,
          totalBytes: 0, programBytes: 0, ramBytes: 0, removedBytes: 0, removedCount: 0,
          segments: [], removed: []
        }, meta || {}));
      }
      return modulesMap.get(id);
    }
    segments.forEach(function (seg) {
      if (seg.kind === 'gap') return;
      const info = moduleById.get(seg.ownerId);
      const mod = ensureModule(seg.ownerId, seg.ownerLabel, info ? {
        file: info.file, kind: info.kind, compiler: info.compiler, compilerVersion: info.compilerVersion, path: info.path
      } : { kind: seg.ownerPseudo ? 'system' : 'object' });
      mod.segments.push(seg.index);
      if (seg.memClass === 'CODE') mod.code += seg.bytes;
      else if (seg.memClass === 'CONST') mod.const += seg.bytes;
      else if (seg.memClass === 'XDATA') mod.xdata += seg.bytes;
      else if (seg.memClass === 'DATA') mod.data += seg.bytes;
      else if (seg.memClass === 'IDATA') mod.idata += seg.bytes;
      else if (seg.memClass === 'BIT') mod.bit += seg.bits;
      else mod.other += seg.bytes + seg.bits / 8;
    });
    removed.forEach(function (seg) {
      const info = moduleById.get(seg.ownerId);
      const mod = ensureModule(seg.ownerId, seg.ownerLabel, info ? {
        file: info.file, kind: info.kind, compiler: info.compiler, compilerVersion: info.compilerVersion, path: info.path
      } : { kind: seg.ownerPseudo ? 'system' : 'object' });
      mod.removed.push(seg.index);
      mod.removedBytes += seg.bytes;
      mod.removedCount++;
    });
    const modules = Array.from(modulesMap.values()).map(function (mod) {
      mod.programBytes = mod.code + mod.const;
      mod.ramBytes = mod.data + mod.idata + mod.xdata + mod.bit / 8;
      mod.totalBytes = mod.programBytes + mod.ramBytes + mod.other;
      return mod;
    }).sort(function (a, b) { return b.totalBytes - a.totalBytes || a.label.localeCompare(b.label); });

    // ---------- Enrich symbols with owner / containing segment ----------
    const symbolTable = { functions: functions, functionsByModule: functionsByModule };
    function segmentContains(seg, sym) {
      if (seg.kind === 'gap') return false;
      if (seg.space === 'C') return sym.space === 'C' && sym.address >= seg.start.address && sym.address <= seg.stopAddress;
      if (seg.space === 'X') return sym.space === 'X' && sym.address >= seg.start.address && sym.address <= seg.stopAddress;
      if (seg.space === 'I') {
        if (sym.space !== 'I' || sym.address === null) return false;
        if (seg.memClass === 'BIT') {
          if (sym.memClass !== 'BIT' || sym.bit === null) return false;
          const bitPos = sym.address * 8 + sym.bit;
          return bitPos >= seg.startBit && bitPos <= seg.endBit;
        }
        if (sym.bit !== null) return false;
        return sym.address >= seg.start.address && sym.address < seg.start.address + seg.bytes;
      }
      return false;
    }
    symbols.forEach(function (sym) {
      let seg = null;
      if (!sym.removed && sym.space !== 'NUMBER' && sym.space !== 'SFR') seg = allocated.find(function (s) { return segmentContains(s, sym); }) || null;
      if (sym.removed) {
        const lower = sym.name.toLowerCase();
        const rm = removed.find(function (r) { return r.role === 'function' && String(r.functionName || '').toLowerCase() === lower; });
        if (rm) { sym.removedSegmentIndex = rm.index; sym.ownerId = rm.ownerId; sym.ownerLabel = rm.ownerLabel; sym.containingSegmentIndex = null; return; }
      }
      sym.containingSegmentIndex = seg ? seg.index : null;
      sym.ownerId = seg ? seg.ownerId : null;
      sym.ownerLabel = seg ? seg.ownerLabel : '';
    });
    // Link each source-line block back to the matching function segment.
    functions.forEach(function (fn) {
      fn.segmentIndex = allocated.findIndex(function (s) { return s.role === 'function' && s.ownerId === fn.moduleId && s.start.address === fn.address; });
      if (fn.segmentIndex >= 0) fn.segmentIndex = segments.indexOf(allocated[fn.segmentIndex]) >= 0 ? segments.indexOf(allocated[fn.segmentIndex]) : null;
    });

    const summary = {
      programBytes: (programSize.code ? programSize.code.bytes : (totalsByClass.CODE ? totalsByClass.CODE.bytes : 0)) +
        (programSize.const ? programSize.const.bytes : (totalsByClass.CONST ? totalsByClass.CONST.bytes : 0)),
      codeBytes: totalsByClass.CODE ? totalsByClass.CODE.bytes : 0,
      constBytes: totalsByClass.CONST ? totalsByClass.CONST.bytes : 0,
      xdataBytes: totalsByClass.XDATA ? totalsByClass.XDATA.bytes : 0,
      dataBytes: totalsByClass.DATA ? totalsByClass.DATA.bytes : 0,
      idataBytes: totalsByClass.IDATA ? totalsByClass.IDATA.bytes : 0,
      bitCount: totalsByClass.BIT ? totalsByClass.BIT.bits : 0,
      internalLogicalBits: (totalsByClass.DATA ? totalsByClass.DATA.bytes * 8 : 0) +
        (totalsByClass.IDATA ? totalsByClass.IDATA.bytes * 8 : 0) + (totalsByClass.BIT ? totalsByClass.BIT.bits : 0),
      internalPhysicalBytes: internal.usedBytes,
      allocatedSegmentCount: allocated.length,
      removedSegmentCount: removed.length,
      removedBytes: removed.reduce(function (n, s) { return n + s.bytes; }, 0),
      removedBits: removed.reduce(function (n, s) { return n + s.bits; }, 0),
      overlayReservedXdata: allocated.filter(function (s) { return s.kind === 'linker-group' && s.memClass === 'XDATA'; }).reduce(function (n, s) { return n + s.bytes; }, 0),
      overlayXdataUsers: overlayRows.filter(function (r) { return !!r.xdataGroup; }).length,
      symbolCount: symbols.length,
      sfrCount: symbols.filter(function (s) { return s.sfr; }).length,
      removedSymbolCount: symbols.filter(function (s) { return s.removed && !s.sfr; }).length,
      overlayNodeCount: overlayNodes.length,
      overlayEdgeCount: overlayEdges.length,
      functionsWithLines: functions.length
    };

    return {
      parserVersion: VERSION,
      fileInfo: fileInfo, invocation: invocation, target: target,
      inputModules: inputModules, outputModule: outputModule,
      activeClasses: activeClasses, programSize: programSize, linkStatus: linkStatus,
      segments: segments, removed: removed, overlay: overlay,
      symbols: symbols, symbolTable: symbolTable,
      modules: modules, totalsByClass: totalsByClass, removedByClass: removedByClass,
      internal: internal, spaces: spaces, audit: audit, summary: summary,
      warnings: warnings
    };
  }

  return {
    version: VERSION,
    parse: parse,
    normalizeText: normalizeText,
    hex: hex,
    spaceForClass: spaceForClass,
    CLASS_SPACE: CLASS_SPACE,
    CLASS_LABEL: CLASS_LABEL,
    SPACE_LABEL: SPACE_LABEL
  };
});
