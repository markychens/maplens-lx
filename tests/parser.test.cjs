const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Parser = require('../assets/parser.js');

const fixturePath = path.join(__dirname, '..', 'samples', 'YX.map');
const fixtureBytes = fs.readFileSync(fixturePath);
const model = Parser.parse(fixtureBytes);

test('reads the LX51 header, target, status and wrapped invocation', () => {
  assert.equal(model.fileInfo.format, 'keil-lx51');
  assert.equal(model.fileInfo.version, '4.66.100.0');
  assert.equal(model.fileInfo.timestamp, '12/28/2026 23:06:30');
  assert.equal(model.fileInfo.rawLength, 253319);
  assert.equal(model.fileInfo.lineCount, 4946);
  assert.equal(model.target.cpuMode, '8051 MODE');
  assert.equal(model.target.memoryModel, 'LARGE');
  assert.match(model.invocation.executable, /LX51\.EXE$/);
  assert.deepEqual(model.invocation.flags, ['REMOVEUNUSED']);
  assert.ok(model.invocation.args.includes('.\\Objects\\main.obj,'));
  assert.ok(model.invocation.args.includes('..\\TKLIB\\YX_TK_LP_V224-0226.LIB'));
  assert.equal(model.linkStatus.complete, true);
  assert.equal(model.linkStatus.warnings, 0);
  assert.equal(model.linkStatus.errors, 0);
  assert.equal(model.inputModules.length, 31);
  assert.equal(model.outputModule.file, 'YX');
});

test('derives the same totals as LX51 Program Size and Active Memory Classes', () => {
  assert.equal(model.summary.programBytes, 10144);
  assert.equal(model.summary.codeBytes, 9701);
  assert.equal(model.summary.constBytes, 443);
  assert.equal(model.summary.xdataBytes, 149);
  assert.equal(model.summary.dataBytes, 36);
  assert.equal(model.summary.idataBytes, 42);
  assert.equal(model.summary.bitCount, 11);
  assert.equal(model.summary.internalLogicalBits, 635);
  assert.equal(model.summary.internalPhysicalBytes, 80);
  assert.equal(model.programSize.raw, 'Program Size: data=79.3 xdata=149 const=443 code=9701');
  assert.equal(model.audit.length, 10);
  assert.deepEqual(model.audit.filter((a) => !a.ok), []);
  assert.equal(model.activeClasses.length, 6);
});

test('keeps every allocated, bit-addressed and gap segment', () => {
  assert.equal(model.segments.length, 103);
  assert.equal(model.summary.allocatedSegmentCount, 101);
  const gaps = model.segments.filter((s) => s.kind === 'gap');
  assert.equal(gaps.length, 2);
  assert.deepEqual(gaps.map((s) => [s.space, s.length.totalBits]), [['I', 5], ['C', 8]]);
  const bits = model.segments.filter((s) => s.memClass === 'BIT' && s.kind !== 'gap');
  assert.equal(bits.reduce((n, s) => n + s.bits, 0), 11);
  const bank = model.segments.find((s) => s.kind === 'register-bank');
  assert.equal(bank.bytes, 8);
  assert.equal(bank.ownerLabel, 'STARTUP.obj');
  const overlayGroup = model.segments.find((s) => s.name === '_XDATA_GROUP_');
  assert.equal(overlayGroup.bytes, 23);
  assert.equal(overlayGroup.kind, 'linker-group');
  const startupConst = model.segments.find((s) => s.name === '?CO?STARTUP?3');
  assert.equal(startupConst.role, 'startup');
  assert.equal(startupConst.ownerLabel, 'STARTUP.obj');
});

test('models the physical overlap of DATA, IDATA and BIT on internal RAM', () => {
  assert.equal(model.internal.firstByte, 0);
  assert.equal(model.internal.lastByte, 79);
  assert.equal(model.internal.spanBytes, 80);
  assert.equal(model.internal.usedBytes, 80);
  assert.equal(model.internal.bitsAllocated, 11);
  assert.equal(model.internal.occupied.size, 80);
  assert.equal(model.internal.occupied.get(0x20).bitMask, 0xff);
  assert.equal(model.internal.occupied.get(0x21).bitMask, 0x07);
  assert.equal(model.internal.occupied.get(0x21).byteSegments.length, 0);
  assert.equal(model.internal.occupied.get(0x22).byteSegments.length, 1);
  assert.equal(model.segments[model.internal.occupied.get(0x22).byteSegments[0]].memClass, 'DATA');
  assert.equal(model.internal.occupied.get(0x4f).byteSegments.length, 1);
  assert.equal(model.segments[model.internal.occupied.get(0x4f).byteSegments[0]].name, '?STACK');
});

test('attributes allocated and removed segments to the right contribution units', () => {
  assert.equal(model.modules.length, 16);
  const sum = (key) => model.modules.reduce((n, mod) => n + mod[key], 0);
  assert.equal(sum('programBytes'), 10144);
  assert.equal(sum('xdata'), 149);
  assert.equal(sum('removedBytes'), 1189);
  const tk = model.modules.find((m) => m.id === 'TK');
  assert.equal(tk.label, 'YX_TK_LP_V224-0226.LIB');
  assert.equal(tk.kind, 'library');
  assert.equal(tk.compiler, 'C51');
  assert.equal(tk.compilerVersion, '9.60.0.0');
  assert.equal(tk.code, 3486);
  assert.equal(tk.removedBytes, 867);
  assert.equal(tk.removedCount, 13);
  const main = model.modules.find((m) => m.id === 'MAIN');
  assert.equal(main.programBytes, 3039);
  assert.equal(main.xdata, 25);
  assert.equal(main.data, 21);
  const runtime = model.modules.find((m) => m.id === '__RUNTIME__');
  assert.equal(runtime.code, 1040);
  assert.equal(runtime.idata, 1);
  assert.equal(model.modules.find((m) => m.id === 'ADC').code, 235);
});

test('parses removed fragments and their reclaimable sizes', () => {
  assert.equal(model.removed.length, 29);
  assert.equal(model.summary.removedBytes, 1189);
  assert.equal(model.removedByClass.CODE.bytes, 1175);
  assert.equal(model.removedByClass.CODE.count, 25);
  assert.equal(model.removedByClass.XDATA.bytes, 14);
  assert.equal(model.removedByClass.XDATA.count, 4);
  const biggest = model.removed.slice().sort((a, b) => b.bytes - a.bytes)[0];
  assert.equal(biggest.name, '?PR?TOUCHKEY_ADJUST_WATER?TK');
  assert.equal(biggest.bytes, 178);
  assert.equal(biggest.ownerLabel, 'YX_TK_LP_V224-0226.LIB');
  assert.ok(model.removed.every((s) => s.removed === true));
});

test('builds the Overlay call graph and quantifies XDATA reuse', () => {
  assert.equal(model.overlay.rows.length, 64);
  assert.equal(model.overlay.nodes.length, 65);
  assert.equal(model.overlay.edges.length, 65);
  assert.equal(model.overlay.xdataUsers.length, 15);
  assert.equal(model.overlay.bitUsers.length, 0);
  const main = model.overlay.nodeMap.get('MAIN/MAIN');
  assert.equal(main.callees.length, 11);
  assert.ok(main.callees.includes('_DELAY/MAIN'));
  assert.ok(main.callees.includes('TOUCHKEY_INIT/TK'));
  const app = model.overlay.nodeMap.get('APP_HANDLER/MAIN');
  assert.deepEqual(app.row.xdataGroup.start, { address: 0x69, bit: null, raw: '0069H' });
  assert.equal(app.row.xdataGroup.stop.address, 0x6f);
  assert.equal(app.row.callees.length, 12);
  const users = model.overlay.xdataUsers;
  const demand = users.reduce((n, r) => n + r.xdataGroup.stop.address - r.xdataGroup.start.address + 1, 0);
  assert.equal(demand, 59);
  assert.equal(model.summary.overlayReservedXdata, 23);
  let peak = 0;
  for (let a = 0x64; a <= 0x7a; a++) peak = Math.max(peak, users.filter((r) => a >= r.xdataGroup.start.address && a <= r.xdataGroup.stop.address).length);
  assert.equal(peak, 9);
  const segment = model.segments.find((s) => s.name === '?PR?APP_HANDLER?MAIN');
  assert.equal(segment.overlay.id, 'APP_HANDLER/MAIN');
});

test('parses public symbols, SFRs and removed symbol ownership', () => {
  assert.equal(model.symbols.length, 403);
  assert.equal(model.summary.sfrCount, 199);
  assert.equal(model.summary.removedSymbolCount, 25);
  const app = model.symbols.find((s) => s.name === 'app_handler');
  assert.equal(app.valueRaw, '0100002EH');
  assert.equal(app.space, 'C');
  assert.equal(app.address, 0x2e);
  assert.equal(app.ownerLabel, 'main.obj');
  assert.equal(model.segments[app.containingSegmentIndex].name, '?PR?APP_HANDLER?MAIN');
  const adcValue = model.symbols.find((s) => s.name === 'adc_value');
  assert.equal(adcValue.space, 'X');
  assert.equal(adcValue.address, 0x8f);
  assert.equal(adcValue.ownerLabel, 'adc.obj');
  const acc = model.symbols.find((s) => s.name === 'ACC');
  assert.equal(acc.sfr, true);
  assert.equal(acc.address, 0xe0);
  const removed = model.symbols.find((s) => s.name === '_adc_getResult');
  assert.equal(removed.removed, true);
  assert.equal(removed.ownerLabel, 'devTemp.obj');
  assert.equal(model.removed[removed.removedSegmentIndex].name, '?PR?_ADC_GETRESULT?DEVTEMP');
});

test('extracts source-line records for top-level function blocks', () => {
  assert.equal(model.symbolTable.functions.length, 65);
  const appSeg = model.segments.find((s) => s.name === '?PR?APP_HANDLER?MAIN');
  const fn = model.symbolTable.functions.find((f) => f.segmentIndex === appSeg.index);
  assert.ok(fn);
  assert.equal(fn.moduleId, 'MAIN');
  assert.equal(fn.address, 0x2e);
  assert.equal(fn.lines.length, 453);
  assert.equal(fn.startLine, 244);
  assert.equal(fn.endLine, 800);
  assert.deepEqual(fn.lines[0], { address: 0x2e, line: 244 });
});

test('rejects non-LX51 input with a useful error code', () => {
  assert.throws(() => Parser.parse('          Memory Map of the image\n    Image Entry point : 0x08000000\n'), (error) => error.code === 'UNSUPPORTED_FORMAT' && /LX51/.test(error.message));
});

test('handles a compact LF/CRLF LX51 variant with warnings and no overlay data', () => {
  const small = [
    'LX51 LINKER/LOCATER V4.60.0.0                               01/02/2024  03:04:05  PAGE 1',
    'LX51 LINKER/LOCATER V4.60.0.0, INVOKED BY:',
    'C:\\KEIL\\LX51.EXE .\\main.obj TO .\\fw REMOVEUNUSED',
    'CPU MODE:     8051 MODE',
    'MEMORY MODEL: SMALL',
    'INPUT MODULES INCLUDED:',
    '  .\\Objects\\main.obj (MAIN)',
    '         COMMENT TYPE 0: C51 V9.60.0.0',
    'ACTIVE MEMORY CLASSES OF MODULE:  .\\Objects\\fw (MAIN)',
    'BASE        START       END         USED      MEMORY CLASS',
    '==========================================================',
    'C:000000H   C:000000H   C:00FFFFH   000010H   CODE',
    'I:000000H   I:000000H   I:00007FH   000008H   DATA',
    'MEMORY MAP OF MODULE:  .\\Objects\\fw (MAIN)',
    'START     STOP      LENGTH    ALIGN  RELOC    MEMORY CLASS   SEGMENT NAME',
    '* * * * * * * * * * *   D A T A   M E M O R Y   * * * * * * * * * * * * *',
    '000000H   000007H   000008H   ---    AT..     DATA           "REG BANK 0"',
    '* * * * * * * * * * *   C O D E   M E M O R Y   * * * * * * * * * * * * *',
    '000000H   00000FH   000010H   BYTE   UNIT     CODE           ?PR?MAIN?MAIN',
    'OVERLAY MAP OF MODULE:   .\\Objects\\fw (MAIN)',
    'FUNCTION/MODULE                      BIT_GROUP   XDATA_GROUP',
    '--> CALLED FUNCTION/MODULE          START  STOP  START  STOP',
    'MAIN/MAIN                           ----- -----  ----- -----',
    '  +--> MAIN/MAIN',
    'PUBLIC SYMBOLS OF MODULE:  .\\Objects\\fw (MAIN)',
    '      VALUE       CLASS    TYPE      PUBLIC SYMBOL NAME',
    '      =================================================',
    '      01000000H   CODE     NEAR LAB  main',
    '      00000000H   NUMBER   ---       ?C?CODESEG',
    'SYMBOL TABLE OF MODULE:  .\\Objects\\fw (MAIN)',
    '      VALUE       REP       CLASS    TYPE      SYMBOL NAME',
    '      ---         MODULE    ---      ---       MAIN',
    '      01000000H   BLOCK     CODE     NEAR LAB  LVL=0',
    '      01000000H   LINE      CODE     ---       #10',
    '      01000003H   LINE      CODE     ---       #11',
    '      ---         BLOCKEND  ---      ---       LVL=0',
    'WARNING L1: UNRESOLVED EXTERNAL SYMBOL',
    'Program Size: data=8.0 xdata=0 const=0 code=16',
    'LX51 RUN COMPLETE.  1 WARNING(S),  0 ERROR(S)',
    ''
  ].join('\r\n');
  const m = Parser.parse(small);
  assert.equal(m.fileInfo.version, '4.60.0.0');
  assert.equal(m.target.memoryModel, 'SMALL');
  assert.equal(m.summary.programBytes, 16);
  assert.equal(m.summary.internalPhysicalBytes, 8);
  assert.equal(m.segments.filter((s) => s.kind !== 'gap').length, 2);
  assert.equal(m.overlay.nodes.length, 1);
  assert.equal(m.overlay.edges[0].source, 'MAIN/MAIN');
  assert.equal(m.overlay.edges[0].target, 'MAIN/MAIN');
  assert.equal(m.symbols.length, 2);
  assert.equal(m.symbolTable.functions.length, 1);
  assert.equal(m.linkStatus.warnings, 1);
  assert.equal(m.warnings.length, 1);
  assert.ok(m.audit.every((a) => a.ok));
});
