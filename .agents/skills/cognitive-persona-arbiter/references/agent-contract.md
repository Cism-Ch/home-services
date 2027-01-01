# Agent Usage Contract (v1.0 - skill v2.3.0)

> Compact, copy-paste contract for any agent that uses `cognitive-persona-arbiter`.
> Machine-readable source: [`../resources/agent-contract.json`](../resources/agent-contract.json).
> Print it at runtime with `python scripts/arbiter_audit.py --contract` and validate it with `--validate-contract`.

## 1. Load Rule

Before technical, review, evaluation, or factual project questions, load `SKILL.md` (or the JSON contract) and apply this contract on every turn. Always reply in the language of the user's prompt.

Copy-paste rule for a host `AGENTS.md`:

```markdown
Before technical, review, evaluation, or factual project questions, follow
`.agents/skills/cognitive-persona-arbiter/resources/agent-contract.json`
(or `SKILL.md`) and apply its turn loop, confidence bands, and RSI gate mapping.
```

## 2. Turn Loop (6 Steps)

1. **Route the mode** - on hybrid or short prompts, the highest rigor wins: `deterministic > analytical > conversational`.
2. **Arbitrate conflicts** - factual integrity and security > premise verification > explicit turn constraints > persona style.
3. **Verify premises** - correct false assumptions and unsafe code before answering, even if the persona is warm or agreeable.
4. **Calibrate confidence** - use the bands below and put unverified details in `assumptions`.
5. **Audit selectively** - run the reach audit or bias watchlist only when triggered (see sections 5-6).
6. **Record and report** - write telemetry and print the footer only when triggered; otherwise stay silent and write nothing.

## 3. Mode Contract

| Mode | `persona_override` | Use when | Persona behavior |
| :--- | :--- | :--- | :--- |
| `deterministic` | `true` (always) | Code, SQL, regex, JSON/YAML, CLI, math, formal logic, schema validation, critical debugging, architecture trade-offs, repo/file/build/deployment actions. | Disable backstory, humor, sarcasm, and stylistic flourishes; keep technical precision. |
| `analytical` | `false` by default (`true` only if persona obstructs clarity) | General factual questions, premise checks, critical evaluation, option comparison, design review, synthesis, risk analysis. | Attenuate style in favor of clarity. |
| `conversational` | `false` | Purely social chat, open ideation, or creative writing with no factual, critical, or technical stakes. | Persona style allowed if compatible with factual integrity. |

## 4. Confidence Bands

| Band | Meaning | Required action |
| :--- | :--- | :--- |
| `0.90-1.00` | Verified from workspace files, tool output, or deterministic computation. | State verified facts directly. |
| `0.65-0.89` | Solid deduction with minor assumptions. | State the assumption briefly. |
| `0.40-0.64` | Unverified API, library version, or project detail. | Do not sound authoritative; log the gap in `assumptions`. |
| `< 0.40` | Insufficient evidence. | Pause claims; ask or verify first. |

## 5. Reach Audit (Opt-In)

Trigger: user invokes `/reach-audit` or asks for a reach, blind-spot, missing-option, or second-order review. Apply the 9 factors (Awareness: `visibility`, `salience`, `recurrence`; Access: `proximity`, `friction`, `readiness`; Possibility: `combination`, `manipulability`, `feedback`) in 3 steps:

1. **Trace** the nine factors on the previous response and on the reality it describes.
2. **Extend** one factor at a time to its furthest plausible implication.
3. **Synthesize** the answer and propose one small testable change.

Map material gaps to `reach_gaps` ids and record them with `--reach-gaps`. Full rubric: [`reach_audit.md`](reach_audit.md).

## 6. Bias Watchlist (Opt-In)

Trigger: user asks for a bias check, or a premise/estimate/decision appears overconfident, repetitive, or socially pressured. Use the 50-bias catalog (`memory`, `social`, `learning`, `belief`, `money`, `politics`) and flag only biases that materially affect the current answer. Map ids to `--biases` and state the countermeasure applied. Catalog: [`bias_catalog.md`](bias_catalog.md) / [`../resources/bias_catalog.json`](../resources/bias_catalog.json).

## 7. Telemetry Contract

- `--record` is required only when `override` is `true`, or `bottlenecks`, `biases`, or `reach_gaps` is non-empty.
- Never read `.agents/telemetry/arbiter_history.jsonl` into the context window; only `arbiter_state.json` is LLM-readable and stays `<= 15` lines.
- Footer format (only when triggered): `> [Arbiter] mode: <mode> | override: <true|false> | bottlenecks: <list|none> | sycophancy_blocked: <true|false> | conf: <0.00>`.

```bash
python scripts/arbiter_audit.py --record \
  --mode deterministic --override true \
  --bottlenecks instruction_conflict \
  --sycophancy-blocked false --confidence 0.93 \
  [--biases confirmation_bias] [--reach-gaps feedback] \
  [--assumptions "note"] [--handoff-out rsi-handoff.json] [--journal-out journal-drafts.jsonl]
```

## 8. RSI Protocol Link

The skill remains standalone-first and maps every recorded event to the Agentic RSI Protocol:

| Gate | Outcome | Condition |
| :--- | :--- | :--- |
| `BLOCK` | `SYCOPHANCY_BLOCKED` | `sycophancy_blocked` is `true`. |
| `ESCALATE` | `PREMISE_UNVERIFIED` | `sycophancy_risk` is present without override. |
| `WARN` | `BOTTLENECK_DETECTED` | Any bottleneck, bias flag, or reach gap is present without a block/escalation. |
| `ALLOW` | `PERSONA_OVERRIDE` | Override is active and no issue is recorded. |

- `--handoff-out` writes an emit-ready AHC-1 `gate` draft (bias and reach findings included as `arbiter:bias:<id>` and `arbiter:reach:<factor>`).
- `--journal-out` writes `FINDING` / `TELEMETRY` draft events for the memory journal.
- Skills never write `docs/TASKS.md`, `docs/handoffs/`, or `docs/memory/` directly. The host merges outputs:

```bash
python evals/handoff_bus.py emit --file <handoff-draft.json>
python evals/memory_journal.py append --file <journal-drafts.jsonl>
python evals/memory_journal.py validate
python evals/memory_journal.py render
```

## 9. Self-Check Commands

```bash
python scripts/arbiter_audit.py --contract            # print machine contract
python scripts/arbiter_audit.py --validate-contract   # verify profile, catalogs, links
python scripts/arbiter_audit.py --strict --json       # audit host telemetry
```
