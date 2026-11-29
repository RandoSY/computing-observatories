'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { CDP1802, assemble, hex } = require('../src/cdp1802.js');
const { Realtime1802Clock } = require('../src/realtime-clock.js');
const { GalileoNativePrimitives } = require('../src/galileo-native.js');
const { GalileoMagnetometer } = require('../src/galileo-mag.js');

const ROOT = path.resolve(__dirname, '..');
const TRACE_DIR = path.join(ROOT, 'validation', 'golden-trace');
const SIM_DIR = path.join(TRACE_DIR, 'simulated');
const BENCH_DIR = path.join(TRACE_DIR, 'bench-captures');
const SHA_FILE = path.join(TRACE_DIR, 'SHA256SUMS.txt');

const PROVENANCE = {
  source_repository: 'RandoSY/project-atlas',
  source_branch: 'atlas-web-preview',
  source_path: 'web/atlas/cosmac-elf/index.html',
  source_commit: '72120e5',
  observatory_path: 'processors/1802',
};

function sha256Hex(bufOrStr) {
  return crypto.createHash('sha256').update(bufOrStr).digest('hex');
}

function stepRecord(stepNum, cpu, res) {
  return {
    step: stepNum,
    pc: hex(res.pc, 4),
    opcode: hex(res.opcode, 2),
    mnemonic: res.mnemonic,
    cycles: res.cycles,
    D: hex(cpu.D, 2),
    DF: cpu.DF,
    Q: cpu.Q,
    P: cpu.P,
    X: cpu.X,
    R0: hex(cpu.R[0], 4),
    R1: hex(cpu.R[1], 4),
    R2: hex(cpu.R[2], 4),
    R3: hex(cpu.R[3], 4),
  };
}

function buildScenario01() {
  const source = [
    '; Classic COSMAC ELF Q + Port 4 I/O golden trace',
    '.ORG $0000',
    '  LDI $10',
    '  PLO R2',
    '  LDI $00',
    '  PHI R2',
    '  SEX R2',
    '  SEQ',
    '  OUT 4',
    '  INP 4',
    '  ADI $06',
    '  STR R2',
    '  REQ',
    '  IDL',
    '.ORG $0010',
    '  .BYTE $A5',
  ].join('\n');

  const mem = new Uint8Array(65536);
  const asm = assemble(source, 0);
  for (const b of asm.bytes) mem[b.address] = b.value;

  const port4Outputs = [];
  const qEdges = [];
  const cpu = new CDP1802(mem, {
    q: (v) => qEdges.push(v),
    input: { 4: () => 0x5a },
    output: { 4: (v) => port4Outputs.push(hex(v, 2)) },
  });
  cpu.traceEnabled = true;

  const clock = new Realtime1802Clock(cpu, { clockHz: 1_000_000 });
  const stepTrace = [];
  let stepNum = 0;
  while (!cpu.idle && !cpu.halted && stepNum < 100) {
    const res = cpu.step();
    stepNum++;
    stepTrace.push(stepRecord(stepNum, cpu, res));
  }
  assert.equal(cpu.idle, true, 'Scenario 01 should terminate in IDL');

  const busEvents = cpu.trace.map((e) => ({
    seq: e.seq,
    kind: e.kind,
    address: hex(e.address, 4),
    value: hex(e.value, 2),
  }));

  return {
    schema_version: 'atlas-observatory-trace/v1',
    observatory: 'cosmac-1802-galileo',
    scenario: '01_elf_q_and_io',
    description: 'Classic COSMAC ELF assembly sequence exercising R2 pointer setup, Q flip-flop (SEQ/REQ), Port 4 OUT/INP, arithmetic ADI, and IDL.',
    evidence_tier: 'software-simulated',
    clock_hz: clock.clockHz,
    machine_cycles_per_second: clock.machineCyclesForMs(1000),
    provenance: PROVENANCE,
    assembled_bytes: asm.bytes.map((b) => ({
      address: hex(b.address, 4),
      value: hex(b.value, 2),
    })),
    port4_outputs: port4Outputs,
    q_edges: qEdges,
    step_trace: stepTrace,
    bus_events: busEvents,
    final_state: {
      D: hex(cpu.D, 2),
      DF: cpu.DF,
      Q: cpu.Q,
      P: cpu.P,
      X: cpu.X,
      PC: hex(cpu.PC, 4),
      R0: hex(cpu.R[0], 4),
      R2: hex(cpu.R[2], 4),
      cycles: cpu.cycles,
      instructions: cpu.instructions,
      idle: cpu.idle,
      halted: cpu.halted,
      mem_0010_0013: Array.from(mem.slice(0x0010, 0x0014), (v) => hex(v, 2)),
    },
  };
}

function buildScenario02() {
  const numParser = (t) => (/^\d+$/.test(t) ? parseInt(t, 10) : null);

  // Run 1: through GalileoNativePrimitives.execColon
  const mem1 = new Uint8Array(65536);
  const g = new GalileoNativePrimitives(mem1, CDP1802, assemble);
  const cfa = g.compileColon('SQUARE', ['DUP', '*'], numParser);
  assert.ok(cfa, 'compileColon SQUARE failed');
  const stack = [12];
  g.execColon('SQUARE', stack);
  assert.deepEqual(stack, [144]);

  // Run 2: independent fresh CDP1802 on an identical image with identical entry state
  // to verify step-by-step determinism and compute the instruction-stream SHA-256 digest.
  const mem2 = new Uint8Array(65536);
  const g2 = new GalileoNativePrimitives(mem2, CDP1802, assemble);
  const cfa2 = g2.compileColon('SQUARE', ['DUP', '*'], numParser);
  assert.equal(cfa2, cfa);

  const sp = g2._pack([12]);
  g2._word(g2.thread, cfa2);
  g2._word(g2.thread + 2, g2.labels.CFA_STOP);

  const cpu = new CDP1802(mem2, {});
  cpu.reset(false);
  cpu.R.fill(0);
  cpu.D = 0;
  cpu.DF = 0;
  cpu.T = 0;
  cpu.IE = 1;
  cpu.Q = 0;
  cpu.idle = false;
  cpu.halted = false;
  cpu.pendingInterrupt = false;
  cpu.instructions = 0;
  cpu.cycles = 0;
  cpu.R[14] = sp;
  cpu.R[13] = g2.thread;
  cpu.R[15] = g2.labels.NEXT;
  cpu.R[2] = 0xf000;
  cpu.P = 15;
  cpu.X = 0;

  const streamLines = [];
  let steps = 0;
  while (!cpu.idle && !cpu.halted && steps < 2000000) {
    const r = cpu.step();
    if (!r || r.cycles <= 0) break;
    steps++;
    streamLines.push(`${hex(r.pc, 4)}:${hex(r.opcode, 2)}:${hex(cpu.D, 2)}:${cpu.DF}`);
  }
  assert.equal(cpu.idle, true, 'Threaded colon should finish at CFA_STOP (IDL)');
  const resultStack = g2._unpack(cpu.R[14]);

  // Cross-check both runs agree identically
  assert.equal(steps, g.lastSteps);
  assert.deepEqual(resultStack, stack);
  const snap1 = g.lastSnapshot;
  const snap2 = cpu.snapshot();
  assert.deepEqual(snap2, snap1);

  const clock = new Realtime1802Clock(cpu, { clockHz: 1_600_000 });

  return {
    schema_version: 'atlas-observatory-trace/v1',
    observatory: 'cosmac-1802-galileo',
    scenario: '02_galileo_native_square',
    description: 'Galileo / GLL-MAG native 1802 threaded-colon execution (: SQUARE DUP * ; 12 SQUARE -> 144) verifying step count, machine cycles, register snapshot, and full execution-stream digest.',
    evidence_tier: 'software-simulated',
    clock_hz: clock.clockHz,
    machine_cycles_per_second: clock.machineCyclesForMs(1000),
    provenance: PROVENANCE,
    forth_word: 'SQUARE',
    forth_definition: ': SQUARE DUP * ;',
    input_stack: [12],
    output_stack: stack,
    compiled_cfa: hex(cfa, 4),
    native_instructions: g.lastSteps,
    machine_cycles: snap1.cycles,
    threaded_calls: g.threadedCalls,
    execution_stream_sha256: sha256Hex(streamLines.join('\n') + '\n'),
    first_16_steps: streamLines.slice(0, 16),
    last_16_steps: streamLines.slice(-16),
    final_snapshot: {
      P: snap1.P,
      X: snap1.X,
      D: hex(snap1.D, 2),
      DF: snap1.DF,
      PC: hex(snap1.PC, 4),
      R2_return_stack: hex(snap1.R[2], 4),
      R9_W: hex(snap1.R[9], 4),
      R13_I: hex(snap1.R[13], 4),
      R14_S: hex(snap1.R[14], 4),
      R15_NEXT: hex(snap1.R[15], 4),
      idle: snap1.idle,
      halted: snap1.halted,
    },
  };
}

function buildScenario03() {
  // Place program at $2000 (reached via LBR $2000 at $0000) so Bank 0/4 swap
  // ($0000..$0FFF <-> $4000..$4FFF) never disturbs instruction fetches.
  const source = [
    '; Galileo Magnetometer MMIO cycle at 1.600 MHz',
    '.ORG $0000',
    '  LBR $2000',
    '.ORG $0010',
    '  .BYTE $A0',
    '.ORG $4010',
    '  .BYTE $B4',
    '.ORG $4100',
    '  .BYTE $42',
    '.ORG $2000',
    '  ; R4 = $4200 observation output buffer',
    '  LDI $42',
    '  PHI R4',
    '  LDI $00',
    '  PLO R4',
    '  ; 1. Hardware multiplier MMIO ($7200 * $7201 -> $7202..$7203)',
    '  LDI $72',
    '  PHI R3',
    '  LDI $00',
    '  PLO R3',
    '  LDI $0C',
    '  STR R3',
    '  INC R3',
    '  LDI $0D',
    '  STR R3',
    '  INC R3',
    '  LDA R3',
    '  STR R4',
    '  INC R4',
    '  LDN R3',
    '  STR R4',
    '  INC R4',
    '  ; 2. Read ADC channel 0 ($7000 low, $7001 high)',
    '  LDI $70',
    '  PHI R3',
    '  LDI $00',
    '  PLO R3',
    '  LDA R3',
    '  STR R4',
    '  INC R4',
    '  LDN R3',
    '  STR R4',
    '  INC R4',
    '  ; 3. Flipper power & interlock ($74F6, $74F8, $74FA, read $7003)',
    '  LDI $74',
    '  PHI R3',
    '  LDI $F6',
    '  PLO R3',
    '  LDI $AB',
    '  STR R3',
    '  LDI $F8',
    '  PLO R3',
    '  LDI $AB',
    '  STR R3',
    '  LDI $FA',
    '  PLO R3',
    '  LDI $AB',
    '  STR R3',
    '  LDI $70',
    '  PHI R3',
    '  LDI $03',
    '  PLO R3',
    '  LDN R3',
    '  STR R4',
    '  INC R4',
    '  ; 4. Enable RAM page-1 protection ($7710 <- $BB) and attempt write to $4100',
    '  LDI $77',
    '  PHI R3',
    '  LDI $10',
    '  PLO R3',
    '  LDI $BB',
    '  STR R3',
    '  LDI $41',
    '  PHI R3',
    '  LDI $00',
    '  PLO R3',
    '  LDI $99',
    '  STR R3',
    '  LDN R3',
    '  STR R4',
    '  INC R4',
    '  ; 5. Bank 0/4 swap ($74F0 <- $BB): save swapped $0010 ($B4) and $4010 ($A0) in R6,',
    '  ;    since $4000-$4FFF is mapped to ROM while swapped; then restore ($AA) and log to $4206-$4207',
    '  LDI $74',
    '  PHI R3',
    '  LDI $F0',
    '  PLO R3',
    '  LDI $BB',
    '  STR R3',
    '  LDI $00',
    '  PHI R5',
    '  LDI $10',
    '  PLO R5',
    '  LDN R5',
    '  PLO R6',
    '  LDI $40',
    '  PHI R5',
    '  LDN R5',
    '  PHI R6',
    '  LDI $AA',
    '  STR R3',
    '  GLO R6',
    '  STR R4',
    '  INC R4',
    '  GHI R6',
    '  STR R4',
    '  INC R4',
    '  IDL',
  ].join('\n');

  const mem = new Uint8Array(65536);
  const asm = assemble(source, 0);
  for (const b of asm.bytes) mem[b.address] = b.value;

  const events = [];
  const gal = new GalileoMagnetometer(mem, { onEvent: (s) => events.push(s) });
  gal.active = true;
  gal.fields = [1, 2, 3, 4, 5, 6];

  const cpu = new CDP1802(mem, {
    memoryRead: (a, k) => gal.memoryRead(a, k),
    memoryWrite: (a, v, k) => gal.memoryWrite(a, v, k),
  });
  cpu.traceEnabled = true;

  const clock = new Realtime1802Clock(cpu, { clockHz: 1_600_000 });
  const stepTrace = [];
  let stepNum = 0;
  while (!cpu.idle && !cpu.halted && stepNum < 500) {
    const res = cpu.step();
    stepNum++;
    stepTrace.push(stepRecord(stepNum, cpu, res));
  }
  assert.equal(cpu.idle, true, 'Scenario 03 should terminate in IDL');

  const mmioBusEvents = cpu.trace
    .filter((e) => e.mmio)
    .map((e) => ({
      seq: e.seq,
      kind: e.kind,
      address: hex(e.address, 4),
      value: hex(e.value, 2),
    }));

  // Expected captured bytes in $4200..$4207:
  // [0..1] 12*13 = 156 (9C 00), [2..3] adcFor(0)=2049 (01 08),
  // [4] $7003 status (09), [5] $4100 after blocked write (42),
  // [6] swapped $0010 (B4), [7] swapped $4010 (A0)
  const observedBuffer = Array.from(mem.slice(0x4200, 0x4208), (v) => hex(v, 2));
  assert.deepEqual(observedBuffer, ['9C', '00', '01', '08', '09', '42', 'B4', 'A0']);

  return {
    schema_version: 'atlas-observatory-trace/v1',
    observatory: 'cosmac-1802-galileo',
    scenario: '03_galileo_mag_mmio_cycle',
    description: '1802 assembly program driving Galileo Magnetometer MMIO at 1.600 MHz: hardware multiplier, ADC channel 0, flipper interlock, RAM page-1 write protection, and Bank 0/4 swap.',
    evidence_tier: 'software-simulated',
    clock_hz: clock.clockHz,
    machine_cycles_per_second: clock.machineCyclesForMs(1000),
    provenance: PROVENANCE,
    initial_fields: [1, 2, 3, 4, 5, 6],
    step_count: stepTrace.length,
    step_trace: stepTrace,
    mmio_bus_events: mmioBusEvents,
    galileo_events: events,
    observed_buffer_4200_4207: observedBuffer,
    final_state: {
      D: hex(cpu.D, 2),
      DF: cpu.DF,
      PC: hex(cpu.PC, 4),
      R3: hex(cpu.R[3], 4),
      R4: hex(cpu.R[4], 4),
      R5: hex(cpu.R[5], 4),
      cycles: cpu.cycles,
      instructions: cpu.instructions,
      status_7002: hex(gal.status7002(), 2),
      status_7003: hex(gal.status7003(), 2),
      ram_4100_preserved: hex(mem[0x4100], 2),
      protect_page1: gal.protect[1],
      bank_swapped: !!gal.switches.get(0x74f0),
      idle: cpu.idle,
    },
  };
}

function buildAllTraces() {
  return [
    ['01_elf_q_and_io.json', buildScenario01()],
    ['02_galileo_native_square.json', buildScenario02()],
    ['03_galileo_mag_mmio_cycle.json', buildScenario03()],
  ];
}

function generate() {
  fs.mkdirSync(SIM_DIR, { recursive: true });
  const traces = buildAllTraces();
  const shaLines = [];
  for (const [name, data] of traces) {
    const outPath = path.join(SIM_DIR, name);
    const json = JSON.stringify(data, null, 2) + '\n';
    fs.writeFileSync(outPath, json, 'utf8');
    shaLines.push(`${sha256Hex(json)}  simulated/${name}`);
    console.log(`Generated ${path.relative(ROOT, outPath)} (${json.length} bytes)`);
  }
  const manifest = shaLines.sort((a, b) => a.split('  ')[1].localeCompare(b.split('  ')[1])).join('\n') + '\n';
  fs.writeFileSync(SHA_FILE, manifest, 'utf8');
  console.log(`Generated ${path.relative(ROOT, SHA_FILE)}`);
}

function validateBenchCaptures() {
  if (!fs.existsSync(BENCH_DIR)) return 0;
  const files = fs.readdirSync(BENCH_DIR).filter((f) => f.endsWith('.json')).sort();
  for (const file of files) {
    const raw = fs.readFileSync(path.join(BENCH_DIR, file), 'utf8');
    const doc = JSON.parse(raw);
    assert.equal(doc.evidence_tier, 'bench-captured', `${file}: evidence_tier must be "bench-captured"`);
    for (const key of ['hardware', 'capture_date', 'operator', 'clock_hz', 'observations']) {
      assert.ok(key in doc && doc[key] !== '' && doc[key] !== null, `${file}: missing required bench-capture field "${key}"`);
    }
    assert.ok(Number.isFinite(doc.clock_hz) && doc.clock_hz > 0, `${file}: clock_hz must be positive number`);
  }
  return files.length;
}

function verify() {
  const traces = buildAllTraces();
  const expectedManifestLines = [];

  for (const [name, actualData] of traces) {
    const filePath = path.join(SIM_DIR, name);
    assert.ok(fs.existsSync(filePath), `Missing golden trace: ${filePath}`);
    const committedText = fs.readFileSync(filePath, 'utf8');
    const committedData = JSON.parse(committedText);
    assert.deepEqual(actualData, committedData, `Trace mismatch in ${name}`);
    assert.equal(JSON.stringify(actualData, null, 2) + '\n', committedText, `Canonical formatting mismatch in ${name}`);
    expectedManifestLines.push(`${sha256Hex(committedText)}  simulated/${name}`);
    console.log(`PASS simulated/${name}`);
  }

  assert.ok(fs.existsSync(SHA_FILE), `Missing checksum manifest: ${SHA_FILE}`);
  const committedManifest = fs.readFileSync(SHA_FILE, 'utf8');
  const expectedManifest = expectedManifestLines
    .sort((a, b) => a.split('  ')[1].localeCompare(b.split('  ')[1]))
    .join('\n') + '\n';
  assert.equal(committedManifest, expectedManifest, 'SHA256SUMS.txt does not match simulated traces');
  console.log('PASS SHA256SUMS.txt');

  const benchCount = validateBenchCaptures();
  console.log(`PASS bench-captures schema check (${benchCount} capture file(s))`);
}

const args = new Set(process.argv.slice(2));
if (args.has('--generate')) {
  generate();
} else if (args.size === 0 || args.has('--verify')) {
  verify();
} else {
  console.error('Usage: node golden_traces.js [--verify | --generate]');
  process.exit(2);
}
