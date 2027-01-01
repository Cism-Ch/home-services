# Telemetry Schema & CLI Reference (v2.3)

This document specifies the host-project telemetry files managed and validated by `scripts/arbiter_audit.py`.

## Host-Project Runtime Files

Telemetry files live in the user's host repository (never inside the skill package):

- `.agents/telemetry/arbiter_state.json`: Instantaneous snapshot, strictly `<= 15` lines (serialized as 12 lines by `--record`). This is the **only** telemetry file the LLM may read.
- `.agents/telemetry/arbiter_history.jsonl`: Append-only long-term log (one compact JSON object per line). **Never load this file into the LLM context window.**
- `.agents/telemetry/.arbiter_telemetry.lock`: OS-level exclusive lock file (`msvcrt.locking` on Windows, `fcntl.flock` on POSIX) used by `--record` to serialize concurrent multi-agent writes. Automatically released by the OS on process exit or crash.

## Field Mapping (`arbiter_history.jsonl` vs `arbiter_state.json`)

| Concept | `arbiter_history.jsonl` Key | `arbiter_state.json` Key | Type & Constraints |
| :--- | :--- | :--- | :--- |
| Schema version | *(omitted)* | `schema_version` | Non-empty string (currently `"2.3.0"`). |
| Timestamp | `ts` (required) | `last_updated` | Valid ISO-8601 string (`null` allowed in initial state). |
| Routing mode | `mode` (required) | `mode` | `deterministic`, `analytical`, or `conversational`. |
| Persona suspended | `override` (required) | `persona_override` | `boolean` (must be `true` whenever `mode` is `deterministic`). |
| Detected issues | `bottlenecks` (required) | `bottlenecks` | Deduplicated `string[]` from the taxonomy below. |
| Bias flags | `biases` (optional) | `biases` (optional) | Deduplicated `string[]` of ids from `resources/bias_catalog.json`. |
| Reach gaps | `reach_gaps` (optional) | `reach_gaps` (optional) | Deduplicated `string[]` from the 9 reach factors. |
| Anti-sycophancy | `sycophancy_blocked` (optional) | `sycophancy_blocked` | `boolean`. When `true`, `--record` ensures `sycophancy_risk` is included in `bottlenecks`. |
| Calibration score | `confidence` (required) | `confidence` | Finite number in `[0.0, 1.0]` (booleans and `NaN` are rejected). |
| Unverified details | `assumptions` (optional) | `assumptions` | Non-empty `string[]` (empty/whitespace entries are rejected; capped to the 5 most recent items in `arbiter_state.json`, full list stored in JSONL). |

Legacy v2.2 entries and state files (without `biases`/`reach_gaps`) remain valid.

## Bottleneck Taxonomy

- `instruction_conflict`: Collision between persona tone/rules and technical or turn-level requirements.
- `attention_overhead`: Stylistic verbosity or roleplay distracting from reasoning precision.
- `context_rot`: Drift caused by stale history or attempted ingestion of out-of-scope telemetry logs.
- `static_policy_lock`: Overly rigid default policy impeding direct technical problem-solving.
- `persona_overconfidence`: Risk of extrapolating an unverified API, library version, or project fact to sound authoritative.
- `sycophancy_risk`: Tendency to agree with a user's false premise or flawed/unsafe code.
- `bias_blind_spot`: A cognitive bias from the 50-bias catalog materially affects the answer.
- `reach_blind_spot`: A reach-factor gap materially changes the recommendation.

## Reach Gap IDs

`visibility`, `salience`, `recurrence`, `proximity`, `friction`, `readiness`, `combination`, `manipulability`, `feedback`.

## Bias IDs

Any `id` present in `resources/bias_catalog.json` (50 entries across `memory`, `social`, `learning`, `belief`, `money`, and `politics`).

## Confidence Calibration Scale

| Band | Meaning |
| :--- | :--- |
| `0.90–1.00` | Verified directly from workspace files, tool output, or deterministic computation. |
| `0.65–0.89` | Reliable deduction with minor stated assumptions. |
| `0.40–0.64` | Significant uncertainty (unverified API/version/fact—must be logged in `assumptions`). |
| `< 0.40` | Insufficient evidence—verify or ask before making claims. |

## CLI Commands (`scripts/arbiter_audit.py`)

### Atomic Record Mode

```bash
python scripts/arbiter_audit.py --record \
  --mode deterministic \
  --override true \
  --bottlenecks instruction_conflict,sycophancy_risk \
  --sycophancy-blocked true \
  --confidence 0.92 \
  --assumptions "PostgreSQL 16 target assumed" \
  --biases confirmation_bias \
  --reach-gaps feedback
```

- Validates the payload before touching disk (exits `1` without writing if invalid, if `mode=deterministic` has `--override false`, or if neither `--override true` nor any bottleneck/bias/reach gap is provided).
- Validates `--biases` against the bundled catalog and `--reach-gaps` against the 9 reach factors.
- Automatically finds the project root (`.git` or existing `.agents/telemetry/`, stopping before `$HOME` and falling back to `CWD`) and initializes `.agents/telemetry/` on first run (or the custom directory when `--path` is passed).
- Atomically writes a compact 12-line `arbiter_state.json` via temporary file + `os.replace()` and appends one compact JSON line to `arbiter_history.jsonl` under an OS-level lock (`.arbiter_telemetry.lock`, configurable via `--lock-timeout`, default `5.0s`).

### Audit Mode

```bash
python scripts/arbiter_audit.py [--strict] [--json] [--path PATH]
```

- Walks upward from `CWD` to locate `.agents/telemetry/arbiter_history.jsonl` or `.agents/telemetry/arbiter_state.json` (stopping at `.git` or `$HOME`), unless `--path` is passed explicitly.
- Runs lock-free so audits work cleanly even on read-only CI mounts.
- Validates both `arbiter_history.jsonl` and its sibling `arbiter_state.json` (including the `<= 15` lines anti-context-rot check, optional `biases`/`reach_gaps`).
- `--strict`: Exits with code `1` on any schema or state validation error.
- `--json`: Emits a machine-readable JSON report (including `biases` and `reach_gaps` counters) for CI pipelines or dashboards.
- Emits `[ALERT]` only when at least **5** arbitrations are logged and the override share strictly exceeds **60%**.

### Contract & Validation Mode

```bash
python scripts/arbiter_audit.py --contract            # print resources/agent-contract.json
python scripts/arbiter_audit.py --validate-contract   # validate contract, profile, catalogs, references, template
```

`--validate-contract` exits `1` if the agent contract, RSI profile link, bias catalog (50 unique ids), reach factors (9), references, or state template are missing or inconsistent.
