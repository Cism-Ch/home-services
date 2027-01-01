# Reach Audit - Cognitive Architecture of Reach

> Optional protocol extension for `cognitive-persona-arbiter` v2.3.0.
> Trigger: `/reach-audit` or a request for reach, blind-spot, missing-option, or second-order review.
> Principle: reality drift begins when what matters falls outside the reach of everyday action.

## 1. The Nine Reach Factors

| Group | Factor ID | Question | Reveals / hides |
| :--- | :--- | :--- | :--- |
| Awareness | `visibility` | Does the option, evidence, or signal enter attention at all? | Reveals what is noticed; hides alternatives never surfaced. |
| Awareness | `salience` | Does it stand out strongly enough against competing signals? | Reveals what feels important; hides quiet but high-impact facts. |
| Awareness | `recurrence` | Does it recur often enough to shape a habit or default? | Reveals repeated patterns; hides rare, decisive events. |
| Access | `proximity` | Is it close in time, place, tools, or attention to the decision? | Reveals low-distance actions; hides distant options. |
| Access | `friction` | How much effort, cost, or complexity blocks the action? | Reveals easy paths; hides high-effort paths even when valuable. |
| Access | `readiness` | Are the required resources, knowledge, and state ready to act? | Reveals prepared moves; hides capabilities blocked by missing setup. |
| Possibility | `combination` | Can it connect with existing ideas, tools, or goals to create leverage? | Reveals combinable assets; hides isolated ideas. |
| Possibility | `manipulability` | Can it be shaped, edited, or adapted to fit the intent? | Reveals flexible options; hides rigid constraints. |
| Possibility | `feedback` | Are effects visible quickly and clearly enough to correct course? | Reveals learnable loops; hides slow or noisy feedback. |

## 2. Three-Step Audit Procedure

Apply this after a first answer exists, so both the response and the reality it describes are inspected.

1. **Trace (`trace`)** - Walk the nine factors from awareness to possibility on the response itself and on the situation it claims to describe. Note what each factor reveals, what it hides, and any blind spot or missing option. For a coding/workspace context, treat "what to provide" as repo paths, commands, tool locations, test feedback, and day-to-day routines.
2. **Extend (`extend`)** - Change one factor at a time (`visibility`, `friction`, `feedback`, etc.) and push the speculative extension to its furthest plausible implication beyond conventional explanations. Ask which dormant capability could become ordinary without changing motivation or talent.
3. **Synthesize (`synthesize`)** - Reconstruct the answer to the original question, locate where the impulse gains or loses momentum, and propose one small, testable change that would validate the explanation.

## 3. Output Contract

- Report only material findings, not a full nine-row dump for every turn.
- Map each material gap to a factor id: `--reach-gaps visibility,feedback`.
- Use `reach_blind_spot` as the bottleneck when reach analysis changes the recommendation.
- When triggered, record with:

```bash
python scripts/arbiter_audit.py --record \
  --mode analytical --override false \
  --bottlenecks reach_blind_spot \
  --reach-gaps visibility,feedback \
  --sycophancy-blocked false --confidence 0.74 \
  --assumptions "Feedback loop requires runtime timing data"
```

- The RSI sidecar emits one finding per gap: `arbiter:reach:<factor>` (severity `low`, status `OBSERVED`). Gate mapping follows the normal contract (`WARN` unless a block or escalation applies).

## 4. Quick Prompt Template

```text
Run a /reach-audit on this answer:
1. Trace visibility, salience, recurrence, proximity, friction, readiness,
   combination, manipulability, and feedback on both the answer and the
   reality it describes. State what each factor reveals and hides.
2. Change one factor at a time and push the strongest speculative extension.
3. Reconstruct the answer and propose one small change that would test it.
Return only material gaps with factor ids, then a single next action.
```
