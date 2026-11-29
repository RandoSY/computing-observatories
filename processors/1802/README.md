# RCA CDP1802 / COSMAC ELF & Galileo MAG Observatory

This directory is the canonical repository-local software package and golden-trace reference template for the **RCA CDP1802 COSMAC** observatory, including the **Galileo Magnetometer (GLL-MAG)** MMIO fixture and native 1802 microFORTH primitives.

## Provenance

- Extracted as standalone browser + Node UMD modules from [`RandoSY/project-atlas`](https://github.com/RandoSY/project-atlas) (`atlas-web-preview` branch, `web/atlas/cosmac-elf/index.html`, commit `72120e5`).
- The public interactive web exhibit remains live at: https://randosy.github.io/project-atlas/atlas/cosmac-elf/
- **Third-party archive boundary:** `src/galileo-mag.js` models the Galileo MAG memory-mapped hardware and verifies ROM/RAM CRC-32 checksums (`779E96F2` / `A06242CA`), but intentionally **does not bundle** the external `rongarret/gll-mag-patch` ROM/RAM binary images.

## Contents

- `src/cdp1802.js` — CDP1802 CPU core, disassembler, and two-pass assembler (`CDP1802`, `assemble`, `opcodeName`, `hex`).
- `src/realtime-clock.js` — real-time clock scheduler (`Realtime1802Clock`; 1 machine cycle = 8 input clock pulses).
- `src/galileo-native.js` — independently assembled 1802 microFORTH native primitives and threaded-colon engine (`GalileoNativePrimitives`). Does not claim byte identity with the spacecraft ROM or FORTH, Inc.'s 1978 commercial nucleus.
- `src/galileo-mag.js` — Galileo Magnetometer MMIO device model, CRC-32 / image parser, and flight bridge (`GalileoMagnetometer`, `GalileoFlightBridge`).
- `tests/run_tests.js` — 23 zero-dependency Node unit tests covering the CPU core, clock timing, native microFORTH execution, and Galileo MAG MMIO.
- `tests/golden_traces.js` — deterministic golden-trace generator and verifier (`--verify` / `--generate`).
- `validation/golden-trace/` — canonical simulated traces, `SHA256SUMS.txt`, and the reusable template standard for other microcontroller observatories.

## Quick start (Node >= 20, zero external packages)

```bash
node processors/1802/tests/run_tests.js
node processors/1802/tests/golden_traces.js --verify
```

To regenerate canonical traces after an intentional model change:

```bash
node processors/1802/tests/golden_traces.js --generate
```

## Evidence separation

All traces currently in `validation/golden-trace/simulated/` carry `"evidence_tier": "software-simulated"`. Passing these checks proves deterministic software behavior against the CDP1802 specification and MMIO model; it does **not** claim physical hardware bench capture. Physical CDP1802 captures belong under `validation/golden-trace/bench-captures/` with `"evidence_tier": "bench-captured"`.
