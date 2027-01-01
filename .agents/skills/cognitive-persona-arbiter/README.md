# Cognitive Persona Arbiter (v2.3)

Anti-drift cognitive regulation middleware for AI coding agents. It decouples logical reasoning from agent personas, blocks sycophancy, enforces epistemic confidence calibration, adds opt-in **Reach audit** (9 factors) and **50-bias watchlist** capabilities, ships a compact **agent contract** linked to the Agentic RSI Protocol, and logs append-only telemetry **without polluting the model's context window**.

Packaged as a self-contained skill (`SKILL.md`, `scripts/`, `references/`, `resources/`, `assets/`) that works in local `.agents/skills/` workspaces and standalone Agensi packaging.

## Package & Runtime Layout

```text
.agents/
├── skills/
│   └── cognitive-persona-arbiter/
│       ├── SKILL.md                          # Cognitive arbitration protocol v2.3 (<200 lines)
│       ├── README.md                         # Skill documentation
│       ├── scripts/
│       │   └── arbiter_audit.py              # Atomic recorder, validator, contract & audit CLI
│       ├── references/
│       │   ├── agent-contract.md             # Short copy-paste agent contract + RSI mapping
│       │   ├── reach_audit.md                # 9-factor Reach architecture + 3-step audit
│       │   ├── bias_catalog.md               # 50 biases grouped by family with countermeasures
│       │   ├── telemetry_schema.md           # Full schema, calibration & CLI reference
│       │   └── examples.md                   # Before/after arbitration scenarios
│       ├── resources/
│       │   ├── agent-contract.json           # Machine-readable contract (--contract)
│       │   ├── bias_catalog.json             # 50 structured biases (id, family, cue, counter)
│       │   └── rsi-profile.json              # RSI identity/profile linked to the contract
│       └── assets/
│           └── arbiter_state.template.json   # Initial 12-line snapshot template
└── telemetry/                                # Host-project runtime data (outside package)
    ├── arbiter_state.json                    # Instantaneous state (<=15 lines, LLM-readable)
    └── arbiter_history.jsonl                 # Append-only log (NEVER read by the LLM)
```

## Agent Contract (Quick Use)

Load the contract before technical, review, evaluation, or factual project turns:

```bash
python scripts/arbiter_audit.py --contract            # print compact machine contract JSON
python scripts/arbiter_audit.py --validate-contract   # verify profile, catalogs, links, template
```

The contract defines the 6-step turn loop, mode rules, decision hierarchy, confidence bands, reach factors, bias families, telemetry rules, and RSI gate mapping. See `references/agent-contract.md` for the one-page human/agent version and a copy-paste line for `AGENTS.md`.

## Key Principles

1. **Mode Routing & Highest-Rigor Hybrid Rule**: Classifies every turn (`deterministic > analytical > conversational`), disabling stylistic persona layers on code, architecture, and short operational repo requests, while routing general factual checks and critical evaluations to `analytical`.
2. **Anti-Sycophancy Hierarchy**: Factual accuracy, security, and direct premise correction always outrank persona warmth or agreeableness.
3. **Reach Audit (Opt-In)**: Nine factors across Awareness, Access, and Possibility plus a 3-step trace/extend/synthesize procedure to expose blind spots and reachable options (`/reach-audit`).
4. **Bias Watchlist (Opt-In)**: 50 cognitive biases grouped into `memory`, `social`, `learning`, `belief`, `money`, and `politics`, each with a cue and countermeasure.
5. **Anti-Context Rot & Atomic Recording**: Only `arbiter_state.json` (enforced `<= 15` lines) may enter context. `scripts/arbiter_audit.py --record` validates payloads, acquires a cross-platform OS file lock, atomically replaces state, and appends to `arbiter_history.jsonl`.
6. **Controlled Visibility**: Completely silent on normal turns; emits a one-line notice on first telemetry init, a compact `> [Arbiter] ...` footer when triggered, and a full diagnostic on `/arbiter-debug`.
7. **RSI & AHC-1 Handoff Integrity**: `--handoff-out` emits an AHC-1 gate sidecar with `arbiter:bias:<id>` and `arbiter:reach:<factor>` findings; `--journal-out` emits journal drafts; the skill never writes `docs/` directly.

## How to Trigger (Agensi & Local Workspaces)

- **On-Demand via Agensi (no repo install needed):** Tell your agent at the start of a session:
  > *"Load and follow my AI Agent Anti-Drift & Anti-Sycophancy Guardrail skill for this session."*
- **Always-On in a Local Repository:** Place this folder in `.agents/skills/cognitive-persona-arbiter/` and add one line to your persistent project rules (`AGENTS.md`, `GEMINI.md`, or `.agents/rules/`):
  ```markdown
  Before answering technical, review, evaluation, or factual project questions, load and follow `.agents/skills/cognitive-persona-arbiter/SKILL.md` (contract: `resources/agent-contract.json`).
  ```
- **On-Demand Inspection:** Type `/arbiter-debug` in any active session; type `/reach-audit` for the reach/blind-spot review.

## CLI Usage

Run a cognitive audit (works from the project root or any subdirectory, walking up to `.git` or stopping before `$HOME`):

```bash
python .agents/skills/cognitive-persona-arbiter/scripts/arbiter_audit.py
```

Strict validation mode (exits `1` on any schema or state error, ideal for CI):

```bash
python .agents/skills/cognitive-persona-arbiter/scripts/arbiter_audit.py --strict
python .agents/skills/cognitive-persona-arbiter/scripts/arbiter_audit.py --json
```

Atomically record an arbitration event with optional reach/bias extensions:

```bash
python .agents/skills/cognitive-persona-arbiter/scripts/arbiter_audit.py --record \
  --mode deterministic --override true \
  --bottlenecks instruction_conflict,sycophancy_risk \
  --sycophancy-blocked true --confidence 0.95 \
  --biases confirmation_bias --reach-gaps feedback \
  --assumptions "Runtime feedback requires integration test"
```

### RSI Interop

The skill ships `resources/rsi-profile.json` (`schema_version: "1.0"`, `domain: cognitive_arbitration`, `task_prefix: TASK-ARB`, `record_prefix: ARB`, `handoff_target: lead`, `contract: resources/agent-contract.json`, capabilities `{tasks_out: false, handoff_out: true, journal_out: true}`).

- `--handoff-out` and `--journal-out` are accepted only together with `--record`; outputs are written at caller-selected paths and never touch `docs/TASKS.md`, `docs/handoffs/`, or `docs/memory/`.
- Gate mapping (`_classify_arbitration_gate`):

| Gate | Outcome | Condition |
| :--- | :--- | :--- |
| `BLOCK` | `SYCOPHANCY_BLOCKED` | `--sycophancy-blocked true` |
| `ESCALATE` | `PREMISE_UNVERIFIED` | `sycophancy_risk` bottleneck without `--override true` |
| `WARN` | `BOTTLENECK_DETECTED` | Any bottleneck, bias flag, or reach gap |
| `ALLOW` | `PERSONA_OVERRIDE` | Override active with no finding |

- Sidecar findings: bottlenecks (`arbiter:<bottleneck>`), biases (`arbiter:bias:<id>`), reach gaps (`arbiter:reach:<factor>`).
- Host merge: `python evals/handoff_bus.py emit --file <handoff-draft.json>`, then `python evals/memory_journal.py append --file <journal-drafts.jsonl>`, `validate`, `render`.
- Canonical contract: `docs/RSI_INTEROP.md` in the Agentic-RSI-Protocol repository (host-side contract; the package itself stays 100% offline).

## Git Hygiene for Telemetry

Files in `.agents/telemetry/` update across sessions. To keep telemetry local-only in a host repository, add to `.gitignore`:

```gitignore
.agents/telemetry/
```

## Requirements

- **Python 3.9+** (standard library only, zero external dependencies)
- **Permissions**: `tools: ["file_read", "file_write", "terminal"]`, `file_scopes: [".agents/telemetry/*"]`, `hosts: []` (100% offline)
