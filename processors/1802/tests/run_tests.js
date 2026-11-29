'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { CDP1802, assemble } = require('../src/cdp1802.js');
const { Realtime1802Clock } = require('../src/realtime-clock.js');
const { GalileoNativePrimitives } = require('../src/galileo-native.js');
const {
  GalileoMagnetometer,
  parseArchiveImage,
  crc32,
} = require('../src/galileo-mag.js');

const numParser = (t) => (/^\d+$/.test(t) ? parseInt(t, 10) : null);

// --- CPU core & clock ---

test('Q SEQ/REQ and branch behavior', () => {
  const m = new Uint8Array(65536);
  const edges = [];
  m.set([0x7b, 0x31, 0x04, 0x00, 0x7a, 0x39, 0x08, 0x00, 0x00]);
  const c = new CDP1802(m, { q: (v) => edges.push(v) });
  c.step();
  assert.equal(c.Q, 1);
  c.step();
  assert.equal(c.PC, 4);
  c.step();
  assert.equal(c.Q, 0);
  c.step();
  assert.equal(c.PC, 8);
  assert.equal(edges.join(','), '0,1,0');
});

test('OUT4 advances RX; INP4 stores without increment', () => {
  const m = new Uint8Array(65536);
  const out = [];
  m.set([0x64, 0x6c]);
  m[0x100] = 0xa5;
  const c = new CDP1802(m, {
    input: { 4: () => 0x5a },
    output: { 4: (v) => out.push(v) },
  });
  c.X = 2;
  c.R[2] = 0x100;
  c.step();
  assert.equal(out[0], 0xa5);
  assert.equal(c.R[2], 0x101);
  c.step();
  assert.equal(c.D, 0x5a);
  assert.equal(m[0x101], 0x5a);
  assert.equal(c.R[2], 0x101);
});

test('255 defined opcodes + undefined $68', () => {
  const m = new Uint8Array(65536);
  const c = new CDP1802(m);
  const undef = [];
  for (let op = 0; op < 256; op++) {
    m[0] = op;
    if (c.disassembleAt(0).text.includes('undefined')) undef.push(op);
  }
  assert.deepEqual(undef, [0x68]);
});

test('ADDI carry / DF', () => {
  const m = new Uint8Array(65536);
  m.set([0xfc, 0x02]);
  const c = new CDP1802(m);
  c.D = 0xfe;
  c.step();
  assert.equal(c.D, 0);
  assert.equal(c.DF, 1);
});

test('Long branch is 3 machine cycles', () => {
  const m = new Uint8Array(65536);
  m.set([0xc0, 0x12, 0x34]);
  const c = new CDP1802(m);
  c.step();
  assert.equal(c.PC, 0x1234);
  assert.equal(c.lastCycles, 3);
});

test('1 MHz => 125k machine cycles/s and 1.600 MHz Galileo => 200k machine cycles/s', () => {
  const m = new Uint8Array(65536);
  const c = new CDP1802(m);
  const r1 = new Realtime1802Clock(c, { clockHz: 1_000_000 });
  assert.equal(r1.machineCyclesForMs(1000), 125000);
  const rGal = new Realtime1802Clock(c, { clockHz: 1_600_000 });
  assert.equal(rGal.machineCyclesForMs(1000), 200000);
});

test('DMA uses R0', () => {
  const m = new Uint8Array(65536);
  const c = new CDP1802(m);
  c.R[0] = 0x88;
  c.dmaIn(0x5a);
  assert.equal(m[0x88], 0x5a);
  assert.equal(c.R[0], 0x89);
});

test('Interrupt entry saves T=(X<<4)|P, sets X=2, P=1, IE=0', () => {
  const m = new Uint8Array(65536);
  const c = new CDP1802(m);
  c.X = 7;
  c.P = 4;
  c.R[1] = 0x1234;
  c.interrupt();
  assert.equal(c.T, 0x74);
  assert.equal(c.X, 2);
  assert.equal(c.P, 1);
  assert.equal(c.IE, 0);
});

// --- Galileo native 1802 microFORTH primitives & threaded colons ---

test('Galileo native + runs on CDP1802', () => {
  const m = new Uint8Array(65536);
  const g = new GalileoNativePrimitives(m, CDP1802, assemble);
  const st = [2, 3];
  g.exec('+', st);
  assert.deepEqual(st, [5]);
  assert.ok(g.lastSteps >= 5, `expected >= 5 native steps, got ${g.lastSteps}`);
});

test('Galileo native DUP/DROP stack', () => {
  const m = new Uint8Array(65536);
  const g = new GalileoNativePrimitives(m, CDP1802, assemble);
  const st = [0x1234];
  g.exec('DUP', st);
  assert.deepEqual(st, [0x1234, 0x1234]);
  g.exec('DROP', st);
  assert.deepEqual(st, [0x1234]);
});

test('Galileo native !/@ shares memory', () => {
  const m = new Uint8Array(65536);
  const g = new GalileoNativePrimitives(m, CDP1802, assemble);
  const st = [0xbeef, 0x4100];
  g.exec('!', st);
  assert.equal(m[0x4100], 0xbe);
  assert.equal(m[0x4101], 0xef);
  st.push(0x4100);
  g.exec('@', st);
  assert.equal(st.pop(), 0xbeef);
});

test('Galileo native signed flags', () => {
  const m = new Uint8Array(65536);
  const g = new GalileoNativePrimitives(m, CDP1802, assemble);
  const a = [0];
  g.exec('0=', a);
  assert.equal(a[0], 1);
  const b = [0xffff];
  g.exec('0<', b);
  assert.equal(b[0], 1);
});

test('Galileo native multiply/divide', () => {
  const m = new Uint8Array(65536);
  const g = new GalileoNativePrimitives(m, CDP1802, assemble);
  const a = [12, 13];
  g.exec('*', a);
  assert.equal(a[0], 156);
  const b = [100, 7];
  g.exec('/', b);
  assert.equal(b[0], 14);
});

test('Galileo native SWAP/ROT/comparison', () => {
  const m = new Uint8Array(65536);
  const g = new GalileoNativePrimitives(m, CDP1802, assemble);
  const a = [1, 2];
  g.exec('SWAP', a);
  assert.deepEqual(a, [2, 1]);
  const b = [1, 2, 3];
  g.exec('ROT', b);
  assert.deepEqual(b, [2, 3, 1]);
  const c = [0xffff, 1];
  g.exec('<', c);
  assert.equal(c[0], 1);
});

test('Galileo native threaded colon', () => {
  const m = new Uint8Array(65536);
  const g = new GalileoNativePrimitives(m, CDP1802, assemble);
  const cfa = g.compileColon('SQUARE', ['DUP', '*'], numParser);
  assert.ok(cfa, 'compile failed');
  const a = [12];
  g.execColon('SQUARE', a);
  assert.deepEqual(a, [144]);
  assert.equal(g.threadedCalls, 1);
});

// --- Galileo MAG MMIO & archive utilities ---

test('Galileo archive parser + CRC utility', () => {
  const s = '0000 71 00 C0 04\n0004 02 D3 4D B9';
  const a = parseArchiveImage(s, 4, 0);
  assert.equal(a.length, 8);
  assert.equal(a[0], 0x71);
  assert.equal(a[7], 0xb9);
  assert.equal(crc32(new Uint8Array([1, 2, 3])), '55BC801D');
});

test('Galileo multiplier MMIO', () => {
  const m = new Uint8Array(65536);
  const g = new GalileoMagnetometer(m);
  g.active = true;
  g.memoryWrite(0x7200, 12);
  g.memoryWrite(0x7201, 13);
  assert.equal(g.memoryRead(0x7202), 156);
  assert.equal(g.memoryRead(0x7203), 0);
});

test('Galileo ENABLE-INT codefield $7033', () => {
  const m = new Uint8Array(65536);
  const g = new GalileoMagnetometer(m);
  g.active = true;
  assert.equal(g.memoryRead(0x7033), 0x70);
});

test('Galileo Bank 0/4 hardware swap', () => {
  const m = new Uint8Array(65536);
  const g = new GalileoMagnetometer(m);
  g.active = true;
  m[0x0010] = 0xa0;
  m[0x4010] = 0xb4;
  assert.equal(g.memoryRead(0x0010), undefined, 'normal bank should fall through');
  g.memoryWrite(0x74f0, 0xbb);
  assert.equal(g.memoryRead(0x0010), 0xb4);
  assert.equal(g.memoryRead(0x4010), 0xa0);
  g.memoryWrite(0x0010, 0x55);
  assert.equal(m[0x4010], 0x55);
  g.memoryWrite(0x74f0, 0xaa);
  assert.equal(g.memoryRead(0x0010), undefined, 'bank swap did not release');
});

test('Galileo RAM protection MMIO', () => {
  const m = new Uint8Array(65536);
  const g = new GalileoMagnetometer(m);
  g.active = true;
  g.memoryWrite(0x7710, 0xbb);
  assert.equal(g.protect[1], true);
  assert.equal(g.memoryWrite(0x4100, 0x55), true, 'protected write not consumed');
});

test('Galileo $7002/$7003 status bits', () => {
  const m = new Uint8Array(65536);
  const g = new GalileoMagnetometer(m);
  g.active = true;
  g.memoryWrite(0x74f1, 0xab);
  g.memoryWrite(0x74f5, 0xab);
  g.memoryWrite(0x74f6, 0xab);
  assert.equal(g.memoryRead(0x7002), 0x22);
  assert.equal(g.memoryRead(0x7003), 0x01);
});

test('Galileo flipper interlock', () => {
  const m = new Uint8Array(65536);
  const g = new GalileoMagnetometer(m);
  g.active = true;
  g.memoryWrite(0x74f6, 0xab);
  g.memoryWrite(0x74f8, 0xab);
  g.memoryWrite(0x74fa, 0xab);
  assert.equal(g.memoryRead(0x7003) & 0x1f, 0x09);
  g.memoryWrite(0x74f6, 0xaa);
  assert.equal(g.memoryRead(0x7003) & 0x1f, 0);
});

test('Galileo documented ADC channel mapping', () => {
  const m = new Uint8Array(65536);
  const g = new GalileoMagnetometer(m);
  g.active = true;
  g.fields = [1, 2, 3, 4, 5, 6];
  assert.equal(g.adcFor(0), 2049);
  assert.equal(g.adcFor(2), 2051);
  assert.equal(g.adcFor(4), 2052);
  assert.equal(g.adcFor(6), 2054);
  assert.equal(g.adcFor(3), 2048);
});
