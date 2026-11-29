# Physical Hardware Bench Captures (CDP1802)

**Status:** Pending — no physical CDP1802 / COSMAC ELF hardware captures have been recorded here yet (`0` files).

Simulated golden traces live in `../simulated/` (`"evidence_tier": "software-simulated"`). Do **not** copy simulated traces into this directory.

## Schema for future physical captures

Any `.json` file placed in this directory is validated by `processors/1802/tests/golden_traces.js --verify` and must include:

```json
{
  "schema_version": "atlas-observatory-trace/v1",
  "observatory": "cosmac-1802-galileo",
  "evidence_tier": "bench-captured",
  "hardware": "e.g., Membership Card / ELF-2K with CDP1802ACE",
  "capture_date": "YYYY-MM-DD",
  "operator": "Name",
  "clock_hz": 1760000,
  "observations": []
}
```
