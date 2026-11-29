# Observatory Test + Golden Trace Template Standard

This directory defines a portable **test + golden-trace** template so any microcontroller observatory in the Project Atlas estate (1802, MSP430, AVR, CH32V003, 65C02, RP2040, STM32) can be verified, ported, or extended without guessing.

## Directory layout

```text
<observatory>/
├── README.md
├── src/                        # Unpacked, runnable emulator / firmware / protocol source
├── tests/
│   ├── run_tests.js (or .py)   # Zero-dependency unit tests with crisp pass/fail assertions
│   └── golden_traces.js        # Deterministic trace generator (--generate) and verifier (--verify)
└── validation/
    └── golden-trace/
        ├── README.md           # This template specification
        ├── SHA256SUMS.txt      # Sorted SHA-256 checksums for all files in simulated/
        ├── simulated/          # Deterministic software-simulated golden traces (*.json)
        └── bench-captures/     # Real hardware captures (*.json) + README documenting status
```

## Evidence tiers (never conflate)

Every trace JSON **must** declare `"evidence_tier"` explicitly:

1. **`"software-simulated"`** (`simulated/`): deterministic output of the repository's emulator, simulator, or host model.
2. **`"bench-captured"`** (`bench-captures/`): physical measurements or logic/UART captures recorded from real hardware.

A green `simulated/` suite never promotes a project to bench-validated status.

## Trace schema (`atlas-observatory-trace/v1`)

Required top-level fields for `simulated/` traces:

- `schema_version`: `"atlas-observatory-trace/v1"`
- `observatory`: short identifier (e.g., `"cosmac-1802-galileo"`)
- `scenario`: matching filename stem (e.g., `"01_elf_q_and_io"`)
- `description`: what the scenario tests
- `evidence_tier`: `"software-simulated"`
- `clock_hz`: nominal target clock frequency in Hz
- `provenance`: `{ source_repository, source_branch, source_path, source_commit, observatory_path }`
- Scenario-specific observable trace data (`step_trace`, `bus_events` or `execution_stream_sha256`, `final_state`)

## Included 1802 reference scenarios

1. `simulated/01_elf_q_and_io.json` — Classic COSMAC ELF assembly program (`LDI`, `PLO`, `SEX`, `SEQ`, `OUT 4`, `INP 4`, `ADI`, `REQ`, `IDL`) at 1.000 MHz.
2. `simulated/02_galileo_native_square.json` — Galileo/GLL-MAG native 1802 threaded-colon execution (`: SQUARE DUP * ; 12 SQUARE` -> `144`) at 1.600 MHz, including step-by-step execution stream SHA-256 digest.
3. `simulated/03_galileo_mag_mmio_cycle.json` — Galileo Magnetometer MMIO cycle at 1.600 MHz (hardware multiplier, ADC channel 0, flipper interlock, RAM page-1 protection, Bank 0/4 swap).

## Porting this template to another observatory

1. Unpack the observatory's core module(s) into `src/` with a Node or Python entrypoint that has zero external dependencies where practical.
2. Port the unit suite into `tests/` so it runs headless in CI.
3. Choose 2–3 representative scenarios (basic I/O, language/execution cycle, peripheral/MMIO contract) and emit canonical 2-space LF JSON traces into `validation/golden-trace/simulated/` with `SHA256SUMS.txt`.
4. Add a CI workflow running both the unit tests and `golden_traces --verify` on every push and pull request.
5. Keep `bench-captures/` honest: leave it empty with a `README.md` until physical hardware traces are actually recorded.
