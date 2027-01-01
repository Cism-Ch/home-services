# Cognitive Bias Watchlist (50 Biases)

> Optional protocol extension for cognitive-persona-arbiter v2.3.0.
> Trigger: user asks for a bias check, or a premise, estimate, or decision appears overconfident, repetitive, or socially pressured.
> Machine-readable source: [../resources/bias_catalog.json](../resources/bias_catalog.json).
> Rule: flag only biases that materially affect the current answer or plan, map ids to --biases, and state the countermeasure applied.

Families: memory, social, learning, belief, money, politics.

## Memory (8)

| ID | Bias | Cue | Countermeasure |
| :--- | :--- | :--- | :--- |
| availability_heuristic | Availability Heuristic | Judging frequency or risk by how easily examples come to mind. | Replace recalled examples with counts, base rates, or explicit data. |
| google_effect | Google Effect (Digital Amnesia) | Forgetting details that are stored externally or assumed searchable. | Write down decisions and evidence in durable project artifacts. |
| declinism | Declinism | Romanticizing the past and assuming decline relative to a remembered golden age. | Compare measurable baselines over the same period and source. |
| tachypsychia | Tachypsychia | Experiencing distorted time or detail recall under stress. | Slow down, reconstruct from logs and timestamps, and record before deciding. |
| zeigarnik_effect | Zeigarnik Effect | Remembering unfinished tasks better than completed ones and feeling pressured by them. | Externalize open loops in a task list and close or explicitly defer each one. |
| suggestibility | Suggestibility | Adopting details or judgments introduced by leading questions. | Ask neutral open questions and preserve the original wording. |
| false_memory | False Memory | Confidently recalling events or details that did not occur as remembered. | Verify against primary records; label recall confidence explicitly. |
| cryptomnesia | Cryptomnesia | Mistaking someone else's idea for an original memory. | Trace provenance and cite the earliest known source. |

## Social (15)

| ID | Bias | Cue | Countermeasure |
| :--- | :--- | :--- | :--- |
| fundamental_attribution_error | Fundamental Attribution Error | Explaining others by character while explaining self by situation. | Separate actor from context; test whether the situation alone explains the behavior. |
| self_serving_bias | Self-Serving Bias | Crediting successes to self and blaming failures on circumstances. | Apply the same attribution test to success and failure. |
| in_group_favoritism | In-Group Favoritism | Preferring people, tools, or ideas marked as belonging to the same group. | Evaluate outside options with the same criteria and evidence. |
| bandwagon_effect | Bandwagon Effect | Treating popularity or adoption count as evidence of correctness. | Separate prevalence from validity; ask for independent evidence. |
| groupthink | Groupthink | Suppressing dissent to preserve consensus and harmony. | Assign a devil's advocate and record the strongest disconfirming case. |
| halo_effect | Halo Effect | Letting one positive trait or brand spill over into unrelated judgments. | Score each dimension on its own evidence before combining impressions. |
| false_consensus | False Consensus | Assuming others share our preferences, defaults, or interpretation. | State your assumptions explicitly and ask what alternative defaults exist. |
| spotlight_effect | Spotlight Effect | Overestimating how much others notice or remember a detail. | Assume limited attention; repeat critical context concisely. |
| defensive_attribution | Defensive Attribution | Blaming a victim or operator to protect a belief that the world is controllable. | Distinguish likelihood of harm from responsibility; inspect system incentives. |
| reactance | Reactance | Pushing back harder when a constraint or freedom feels threatened. | Separate the stated constraint from your emotional reaction; compare options. |
| third_person_effect | Third-Person Effect | Believing others are more influenced by media or persuasion than oneself. | Apply the same influence checks to your own reasoning process. |
| stereotyping | Stereotyping | Applying a group generalization to an individual or concrete case. | Use case-specific evidence and record exceptions to the generalization. |
| outgroup_homogeneity_bias | Outgroup Homogeneity Bias | Seeing outsiders as uniform while seeing insiders as varied. | Enumerate meaningful differences inside the outgroup before acting. |
| ben_franklin_effect | Ben Franklin Effect | Liking someone more after doing them a favor, and treating that as proof of quality. | Judge the relationship and the work on independent evidence. |
| bystander_effect | Bystander Effect | Assuming someone else will report, fix, or own a visible problem. | Assign explicit ownership and a deadline to a named actor. |

## Learning (5)

| ID | Bias | Cue | Countermeasure |
| :--- | :--- | :--- | :--- |
| curse_of_knowledge | Curse of Knowledge | Explaining as if the audience already knows what you know. | Define terms, show prerequisites, and check the lowest-knowledge reader case. |
| dunning_kruger_effect | Dunning-Kruger Effect | Overconfidence from low information or low skill in a domain. | Downgrade confidence and list the missing skills or checks explicitly. |
| automation_bias | Automation Bias | Accepting tool, model, or linter output without independent verification. | Verify critical automation output against source files or a second check. |
| survivorship_bias | Survivorship Bias | Drawing conclusions only from surviving or successful cases. | Sample failures and non-responses; ask what data is missing. |
| clustering_illusion | Clustering Illusion | Seeing patterns or clusters in random or insufficient data. | Test against a random baseline and report sample size. |

## Belief (15)

| ID | Bias | Cue | Countermeasure |
| :--- | :--- | :--- | :--- |
| moral_luck | Moral Luck | Judging an outcome as good or bad because of luck rather than process quality. | Evaluate decisions by the information and controls available at the time. |
| just_world_hypothesis | Just-World Hypothesis | Assuming outcomes are deserved and therefore ignoring structural causes. | List structural factors and ask what a fair process would require. |
| naive_realism | Naive Realism | Assuming one's own view is objective and disagreement implies bias or bad faith. | Steelman the opposing view and state what evidence would change your mind. |
| naive_cynicism | Naive Cynicism | Assuming others are more biased or self-interested than oneself. | Check your own incentives and compare decisions on identical evidence. |
| forer_effect | Forer Effect (Barnum Effect) | Accepting vague, generic statements as personally precise. | Demand specific, falsifiable claims and a clear disconfirming test. |
| anchoring | Anchoring | Letting the first number, estimate, or framing dominate later reasoning. | Generate an independent estimate before judging the anchor. |
| confirmation_bias | Confirmation Bias | Searching for and remembering evidence that supports an existing belief. | State the hypothesis and deliberately seek disconfirming evidence. |
| backfire_effect | Backfire Effect | Reinforcing a belief when confronted with contradictory evidence. | Ask what new data would change the position and separate identity from claim. |
| belief_bias | Belief Bias | Accepting an argument because the conclusion feels plausible, ignoring validity. | Evaluate the inference structure separately from the conclusion. |
| status_quo_bias | Status Quo Bias | Preferring the current state merely because it is the default. | Evaluate the status quo as an active option with the same scrutiny. |
| framing_effect | Framing Effect | Changing a decision because the same fact is presented as gain or loss. | Restate the problem in neutral, equivalent terms and decide again. |
| placebo_effect | Placebo Effect | Crediting an intervention for improvement caused by expectation or ritual. | Compare against a control and track confounders before attributing causality. |
| pessimism_bias | Pessimism Bias | Overestimating the likelihood of bad outcomes. | Use base rates and explicit scenario probabilities rather than mood. |
| optimism_bias | Optimism Bias | Underestimating cost, time, and failure probability of a favored plan. | Run a pre-mortem and compare against reference-class estimates. |
| blind_spot_bias | Blind Spot Bias | Recognizing bias in others while believing oneself is less biased. | Apply the same bias checklist to your own conclusion and log residual risk. |

## Money (4)

| ID | Bias | Cue | Countermeasure |
| :--- | :--- | :--- | :--- |
| sunk_cost_fallacy | Sunk Cost Fallacy (Escalation of Commitment) | Continuing investment to justify past effort or expense. | Decide from remaining cost and future value only; ignore unrecoverable spend. |
| gamblers_fallacy | Gambler's Fallacy | Expecting independent events to self-correct based on past outcomes. | Assume independence unless evidence shows a causal dependency. |
| zero_risk_bias | Zero-Risk Bias | Preferring to eliminate a small risk entirely over reducing a larger total risk. | Compare total expected harm and residual risk across options. |
| ikea_effect | IKEA Effect | Overvaluing something created or assembled by oneself. | Ask what an independent buyer or reviewer would pay or score it. |

## Politics (3)

| ID | Bias | Cue | Countermeasure |
| :--- | :--- | :--- | :--- |
| availability_cascade | Availability Cascade | A belief gaining prominence because it is repeated publicly, not because it is true. | Trace each claim to primary evidence and ignore repetition count. |
| authority_bias | Authority Bias | Treating a statement as true mainly because a prestigious source said it. | Separate source reputation from verifiable evidence and test the claim. |
| law_of_triviality | Law of Triviality (Bike-Shedding) | Spending disproportionate attention on easy minor details. | Budget attention by impact and risk; defer cosmetic issues. |

## CLI Usage

```bash
python scripts/arbiter_audit.py --record \
  --mode analytical --override false \
  --bottlenecks bias_blind_spot \
  --biases confirmation_bias,anchoring \
  --sycophancy-blocked false --confidence 0.70
```

Each flagged bias becomes an RSI sidecar finding: `arbiter:bias:<id>` (severity `medium`, status `OBSERVED`).
