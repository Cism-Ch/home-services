#!/usr/bin/env python3
"""
Validator, atomic recorder, and audit CLI for Cognitive Persona Arbiter telemetry.
Compatible with Agensi skill packaging (runs from scripts/ or a temporary file).

Usage:
  Audit:  python scripts/arbiter_audit.py [--strict] [--json] [--path PATH]
  Record: python scripts/arbiter_audit.py --record --mode deterministic --override true \
            --bottlenecks instruction_conflict,sycophancy_risk --sycophancy-blocked true \
            --confidence 0.90 [--assumptions "note"] [--path PATH]
"""

from __future__ import annotations

import argparse
import contextlib
import json
import math
import os
import sys
import tempfile
import time
from collections import Counter
from collections.abc import Iterator
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

if os.name == "nt":
    import msvcrt
else:
    import fcntl

SCHEMA_VERSION = "2.3.0"
CONTRACT_VERSION = "1.0"
SKILL_NAME = "cognitive-persona-arbiter"
SKILL_DOMAIN = "cognitive_arbitration"
TELEMETRY_DIR = Path(".agents/telemetry")
HISTORY_FILENAME = "arbiter_history.jsonl"
STATE_FILENAME = "arbiter_state.json"
LOCK_FILENAME = ".arbiter_telemetry.lock"
HISTORY_PATH = TELEMETRY_DIR / HISTORY_FILENAME
CONTRACT_REL = Path("resources") / "agent-contract.json"
PROFILE_REL = Path("resources") / "rsi-profile.json"
BIAS_CATALOG_REL = Path("resources") / "bias_catalog.json"
STATE_TEMPLATE_REL = Path("assets") / "arbiter_state.template.json"
DEFAULT_LOCK_TIMEOUT = 5.0
LOCK_RETRY_INTERVAL = 0.02

VALID_MODES = {"deterministic", "analytical", "conversational"}
VALID_BOTTLENECKS = {
    "attention_overhead",
    "bias_blind_spot",
    "context_rot",
    "instruction_conflict",
    "persona_overconfidence",
    "reach_blind_spot",
    "static_policy_lock",
    "sycophancy_risk",
}
VALID_REACH_FACTORS = (
    "visibility",
    "salience",
    "recurrence",
    "proximity",
    "friction",
    "readiness",
    "combination",
    "manipulability",
    "feedback",
)
VALID_REACH_GROUPS = {"awareness", "access", "possibility"}
VALID_BIAS_FAMILIES = (
    "memory",
    "social",
    "learning",
    "belief",
    "money",
    "politics",
)
EXPECTED_BIAS_COUNT = 50
REQUIRED_HISTORY_KEYS = {"ts", "mode", "override", "bottlenecks", "confidence"}
REQUIRED_STATE_KEYS = {
    "schema_version",
    "last_updated",
    "mode",
    "persona_override",
    "bottlenecks",
    "sycophancy_blocked",
    "confidence",
    "assumptions",
}
MAX_STATE_LINES = 15
MAX_STATE_ASSUMPTIONS = 5
OVERRIDE_ALERT_THRESHOLD = 0.60
MIN_ENTRIES_FOR_ALERT = 5


def skill_package_dir() -> Path:
    """Return the skill package root directory (parent of scripts/)."""
    return Path(__file__).resolve().parent.parent


def _load_json_object(path: Path, label: str) -> tuple[dict[str, Any] | None, str | None]:
    """Load a JSON object from disk, returning (data, error_message)."""
    if not path.exists():
        return None, f"{label} not found at {path}"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        return None, f"{label} is invalid JSON: {exc}"
    except OSError as exc:
        return None, f"{label} cannot be read: {exc}"
    if not isinstance(data, dict):
        return None, f"{label} root value must be a JSON object"
    return data, None


def load_bias_catalog(skill_dir: Path | None = None) -> dict[str, Any] | None:
    """Load resources/bias_catalog.json from the skill package, or return None."""
    data, _ = _load_json_object(
        (skill_dir or skill_package_dir()) / BIAS_CATALOG_REL,
        "bias catalog",
    )
    return data


def load_valid_bias_ids(skill_dir: Path | None = None) -> set[str] | None:
    """Return the set of valid bias ids from the bundled catalog, or None if unavailable."""
    catalog = load_bias_catalog(skill_dir)
    if catalog is None:
        return None
    biases = catalog.get("biases")
    if not isinstance(biases, list):
        return None
    ids = {
        bias["id"]
        for bias in biases
        if isinstance(bias, dict) and isinstance(bias.get("id"), str) and bias["id"].strip()
    }
    return ids or None


def _is_valid_iso8601(value: Any) -> bool:
    """Return True if value is a valid ISO-8601 date/datetime string (Python 3.9+)."""
    if not isinstance(value, str) or not value.strip():
        return False
    normalized = f"{value[:-1]}+00:00" if value.endswith(("Z", "z")) else value
    try:
        datetime.fromisoformat(normalized)
        return True
    except ValueError:
        return False


def _is_valid_confidence(value: Any) -> bool:
    """Return True if value is a finite number in [0.0, 1.0], excluding booleans."""
    return (
        not isinstance(value, bool)
        and isinstance(value, (int, float))
        and not math.isnan(value)
        and not math.isinf(value)
        and 0.0 <= value <= 1.0
    )


def _validate_bottlenecks_list(bottlenecks: Any, label: str) -> list[str]:
    """Validate that bottlenecks is a list of unique, known bottleneck identifiers."""
    if not isinstance(bottlenecks, list) or not all(
        isinstance(b, str) and b in VALID_BOTTLENECKS for b in bottlenecks
    ):
        return [f"{label}: unknown bottleneck in {bottlenecks}"]
    if len(set(bottlenecks)) != len(bottlenecks):
        return [f"{label}: duplicate bottlenecks in {bottlenecks}"]
    return []


def _validate_assumptions_list(assumptions: Any, label: str) -> list[str]:
    """Validate that assumptions is a list of non-empty strings."""
    if not isinstance(assumptions, list) or not all(
        isinstance(a, str) and a.strip() for a in assumptions
    ):
        return [f"{label}: 'assumptions' must be a list of non-empty strings"]
    return []


def _validate_biases_list(
    biases: Any,
    label: str,
    valid_bias_ids: set[str] | None,
) -> list[str]:
    """Validate optional bias ids against the bundled catalog."""
    if not isinstance(biases, list) or not all(isinstance(b, str) and b.strip() for b in biases):
        return [f"{label}: 'biases' must be a list of non-empty strings"]
    if len(set(biases)) != len(biases):
        return [f"{label}: duplicate bias ids in {biases}"]
    if not biases:
        return []
    if valid_bias_ids is None:
        return [f"{label}: bias catalog unavailable; cannot validate bias ids"]
    unknown = [b for b in biases if b not in valid_bias_ids]
    if unknown:
        return [f"{label}: unknown bias id(s) in {unknown}"]
    return []


def _validate_reach_gaps_list(reach_gaps: Any, label: str) -> list[str]:
    """Validate optional reach gaps against the 9-factor architecture."""
    if not isinstance(reach_gaps, list) or not all(
        isinstance(g, str) and g in VALID_REACH_FACTORS for g in reach_gaps
    ):
        return [f"{label}: unknown reach gap in {reach_gaps}"]
    if len(set(reach_gaps)) != len(reach_gaps):
        return [f"{label}: duplicate reach gaps in {reach_gaps}"]
    return []


def validate_entry(
    entry: Any,
    line_num: int,
    valid_bias_ids: set[str] | None = None,
) -> list[str]:
    """Validate a single JSONL telemetry entry against the v2.3 schema."""
    label = f"Line {line_num}"
    if not isinstance(entry, dict):
        return [f"{label}: entry must be a JSON object"]

    missing = REQUIRED_HISTORY_KEYS - entry.keys()
    if missing:
        return [f"{label}: missing required keys {sorted(missing)}"]

    errors: list[str] = []

    if not _is_valid_iso8601(entry["ts"]):
        errors.append(f"{label}: invalid ISO-8601 timestamp '{entry['ts']}'")

    if not isinstance(entry["mode"], str) or entry["mode"] not in VALID_MODES:
        errors.append(f"{label}: invalid mode '{entry['mode']}'")

    if not isinstance(entry["override"], bool):
        errors.append(f"{label}: 'override' must be a boolean")
    elif entry["mode"] == "deterministic" and not entry["override"]:
        errors.append(f"{label}: mode 'deterministic' requires 'override' to be true")

    errors.extend(_validate_bottlenecks_list(entry["bottlenecks"], label))

    if not _is_valid_confidence(entry["confidence"]):
        errors.append(f"{label}: 'confidence' must be a number in [0.0, 1.0]")

    if "sycophancy_blocked" in entry and not isinstance(entry["sycophancy_blocked"], bool):
        errors.append(f"{label}: 'sycophancy_blocked' must be a boolean")

    if "assumptions" in entry:
        errors.extend(_validate_assumptions_list(entry["assumptions"], label))

    if "biases" in entry:
        ids = valid_bias_ids if valid_bias_ids is not None else load_valid_bias_ids()
        errors.extend(_validate_biases_list(entry["biases"], label, ids))

    if "reach_gaps" in entry:
        errors.extend(_validate_reach_gaps_list(entry["reach_gaps"], label))

    return errors


def validate_state_file(state_path: Path) -> list[str]:
    """Validate arbiter_state.json for compact size (<= 15 lines) and schema integrity."""
    if not state_path.exists():
        return []

    label = state_path.name
    content = state_path.read_text(encoding="utf-8")
    line_count = len(content.splitlines())
    errors: list[str] = []

    if line_count > MAX_STATE_LINES:
        errors.append(
            f"{label}: exceeds {MAX_STATE_LINES}-line anti-context-rot limit ({line_count} lines)"
        )

    try:
        data = json.loads(content)
    except json.JSONDecodeError as e:
        errors.append(f"{label}: invalid JSON ({e})")
        return errors

    if not isinstance(data, dict):
        errors.append(f"{label}: root value must be a JSON object")
        return errors

    missing = REQUIRED_STATE_KEYS - data.keys()
    if missing:
        errors.append(f"{label}: missing required keys {sorted(missing)}")
        return errors

    if not isinstance(data["schema_version"], str) or not data["schema_version"].strip():
        errors.append(f"{label}: 'schema_version' must be a non-empty string")

    if data["last_updated"] is not None and not _is_valid_iso8601(data["last_updated"]):
        errors.append(f"{label}: invalid ISO-8601 'last_updated' '{data['last_updated']}'")

    if not isinstance(data["mode"], str) or data["mode"] not in VALID_MODES:
        errors.append(f"{label}: invalid mode '{data['mode']}'")

    if not isinstance(data["persona_override"], bool):
        errors.append(f"{label}: 'persona_override' must be a boolean")
    elif data["mode"] == "deterministic" and not data["persona_override"]:
        errors.append(f"{label}: mode 'deterministic' requires 'persona_override' to be true")

    errors.extend(_validate_bottlenecks_list(data["bottlenecks"], label))

    if not isinstance(data["sycophancy_blocked"], bool):
        errors.append(f"{label}: 'sycophancy_blocked' must be a boolean")

    if not _is_valid_confidence(data["confidence"]):
        errors.append(f"{label}: 'confidence' must be a number in [0.0, 1.0]")

    errors.extend(_validate_assumptions_list(data["assumptions"], label))

    if "biases" in data:
        errors.extend(_validate_biases_list(data["biases"], label, load_valid_bias_ids()))

    if "reach_gaps" in data:
        errors.extend(_validate_reach_gaps_list(data["reach_gaps"], label))

    return errors


def find_project_root(start_dir: Path | None = None) -> Path:
    """Find the host project root (.git or existing .agents/telemetry), defaulting to CWD."""
    current = (start_dir or Path.cwd()).resolve()
    home = Path.home().resolve()
    for directory in (current, *current.parents):
        if directory == home:
            break
        if (directory / ".git").exists() or (directory / TELEMETRY_DIR).exists():
            return directory
    return current


def resolve_telemetry_paths(
    explicit_path: Path | None = None,
    start_dir: Path | None = None,
) -> tuple[Path, Path]:
    """Resolve (history_path, state_path) from CWD or parent dirs (stopping at .git or $HOME)."""
    if explicit_path is not None:
        return explicit_path, explicit_path.parent / STATE_FILENAME

    current = (start_dir or Path.cwd()).resolve()
    home = Path.home().resolve()
    for directory in (current, *current.parents):
        if directory == home:
            break
        hist_candidate = directory / HISTORY_PATH
        state_candidate = directory / TELEMETRY_DIR / STATE_FILENAME
        if hist_candidate.exists() or state_candidate.exists():
            return hist_candidate, state_candidate
        # Never walk past the active Git repository boundary
        if (directory / ".git").exists():
            break

    return HISTORY_PATH, TELEMETRY_DIR / STATE_FILENAME


def resolve_history_path(
    explicit_path: Path | None = None,
    start_dir: Path | None = None,
) -> Path:
    """Resolve the JSONL history path from CWD or parent directories (stopping at .git or $HOME)."""
    return resolve_telemetry_paths(explicit_path=explicit_path, start_dir=start_dir)[0]


def _atomic_write_text(target_path: Path, content: str) -> None:
    """Atomically write UTF-8 text via a same-directory temporary file and os.replace()."""
    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=target_path.parent,
            prefix=f".{target_path.stem}.",
            suffix=".tmp",
            delete=False,
        ) as tmp_file:
            tmp_file.write(content)
            tmp_file.flush()
            tmp_path = Path(tmp_file.name)
        os.replace(tmp_path, target_path)
    except Exception:
        if tmp_path is not None and tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        raise


@contextlib.contextmanager
def _telemetry_lock(
    telemetry_dir: Path,
    timeout: float = DEFAULT_LOCK_TIMEOUT,
) -> Iterator[None]:
    """Acquire an OS-level exclusive lock on telemetry_dir/.arbiter_telemetry.lock."""
    telemetry_dir.mkdir(parents=True, exist_ok=True)
    lock_path = telemetry_dir / LOCK_FILENAME
    fd = os.open(str(lock_path), os.O_CREAT | os.O_RDWR)
    acquired = False
    deadline = time.monotonic() + max(0.0, timeout)

    try:
        while True:
            try:
                if os.name == "nt":
                    os.lseek(fd, 0, os.SEEK_SET)
                    msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
                else:
                    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                acquired = True
                break
            except OSError:
                if time.monotonic() >= deadline:
                    raise TimeoutError(
                        f"Timed out after {timeout:.2f}s waiting for telemetry lock {lock_path}"
                    ) from None
                time.sleep(LOCK_RETRY_INTERVAL)
        yield
    finally:
        if acquired:
            try:
                if os.name == "nt":
                    os.lseek(fd, 0, os.SEEK_SET)
                    msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)
                else:
                    fcntl.flock(fd, fcntl.LOCK_UN)
            except OSError:
                pass
        os.close(fd)


def _format_compact_state(state: dict[str, Any]) -> str:
    """Serialize arbiter_state.json as one key per line (strictly 12 lines total)."""
    ordered_keys = [
        "schema_version",
        "last_updated",
        "mode",
        "persona_override",
        "bottlenecks",
        "biases",
        "reach_gaps",
        "sycophancy_blocked",
        "confidence",
        "assumptions",
    ]
    lines = ["{"]
    for idx, key in enumerate(ordered_keys):
        comma = "," if idx < len(ordered_keys) - 1 else ""
        encoded_val = json.dumps(state[key], ensure_ascii=False)
        lines.append(f'  "{key}": {encoded_val}{comma}')
    lines.append("}")
    return "\n".join(lines) + "\n"


def _parse_bool_arg(raw: str) -> bool:
    """Parse boolean CLI flag values strictly."""
    normalized = raw.strip().lower()
    if normalized in {"true", "1", "yes"}:
        return True
    if normalized in {"false", "0", "no"}:
        return False
    raise argparse.ArgumentTypeError(f"Expected boolean ('true' or 'false'), got '{raw}'")


def _parse_list_flag(raw_items: list[str] | None) -> list[str]:
    """Normalize comma-separated or repeated list CLI flags with deduplication."""
    if not raw_items:
        return []
    result: list[str] = []
    seen: set[str] = set()
    for chunk in raw_items:
        for item in chunk.split(","):
            cleaned = item.strip()
            if not cleaned or cleaned.lower() == "none":
                continue
            if cleaned not in seen:
                seen.add(cleaned)
                result.append(cleaned)
    return result


def _parse_bottlenecks(raw_items: list[str] | None) -> list[str]:
    """Normalize comma-separated or repeated bottleneck CLI flags with deduplication."""
    return _parse_list_flag(raw_items)


def _classify_arbitration_gate(entry: dict[str, Any]) -> tuple[str, str]:
    """Map an arbitration event to a deterministic AHC-1 (gate, outcome) pair."""
    bottlenecks = entry["bottlenecks"]
    if entry["sycophancy_blocked"]:
        return "BLOCK", "SYCOPHANCY_BLOCKED"
    if not entry["override"] and "sycophancy_risk" in bottlenecks:
        return "ESCALATE", "PREMISE_UNVERIFIED"
    if bottlenecks or entry.get("biases") or entry.get("reach_gaps"):
        return "WARN", "BOTTLENECK_DETECTED"
    return "ALLOW", "PERSONA_OVERRIDE"


def build_rsi_sidecar(entry: dict[str, Any], target: str) -> dict[str, Any]:
    """Build an emit-ready AHC-1 sidecar draft from a valid arbitration entry."""
    gate, outcome = _classify_arbitration_gate(entry)
    mode = entry["mode"]
    bottlenecks = list(entry["bottlenecks"])
    biases = list(entry.get("biases", []))
    reach_gaps = list(entry.get("reach_gaps", []))
    assumptions = list(entry["assumptions"])
    bn_display = ",".join(bottlenecks) if bottlenecks else "none"
    bias_display = ",".join(biases) if biases else "none"
    reach_display = ",".join(reach_gaps) if reach_gaps else "none"
    summary = (
        f"Cognitive arbitration mode={mode}; override={str(entry['override']).lower()}; "
        f"bottlenecks={bn_display}; biases={bias_display}; reach_gaps={reach_display}; "
        f"sycophancy_blocked={str(entry['sycophancy_blocked']).lower()}; "
        f"confidence={entry['confidence']:.2f}."
    )[:500]
    rationale = (
        f"Arbitration gate={gate}; bottlenecks={bn_display}; "
        f"biases={len(biases)}; reach_gaps={len(reach_gaps)}; "
        f"assumptions={len(assumptions)}."
    )
    confidence = (
        "HIGH" if entry["confidence"] >= 0.90 else ("MEDIUM" if entry["confidence"] >= 0.65 else "LOW")
    )

    findings: list[dict[str, Any]] = []
    for bn in bottlenecks:
        findings.append(
            {
                "ref": f"arbiter:{bn}",
                "severity": "high" if bn in ("sycophancy_risk", "persona_overconfidence") else "medium",
                "status": "OBSERVED",
                "notes": f"Bottleneck '{bn}' detected during {mode} arbitration.",
            }
        )
    for bias_id in biases:
        findings.append(
            {
                "ref": f"arbiter:bias:{bias_id}",
                "severity": "medium",
                "status": "OBSERVED",
                "notes": f"Cognitive bias '{bias_id}' flagged during {mode} arbitration.",
            }
        )
    for gap in reach_gaps:
        findings.append(
            {
                "ref": f"arbiter:reach:{gap}",
                "severity": "low",
                "status": "OBSERVED",
                "notes": f"Reach factor '{gap}' gap identified during {mode} arbitration.",
            }
        )

    learning_candidates: list[dict[str, Any]] = []
    if findings:
        learning_candidates.append(
            {
                "kind": "rule_candidate",
                "summary": f"Cognitive arbitration surfaced {len(findings)} finding(s) ({gate}).",
                "rationale": "Recurring bottlenecks, biases, or reach gaps may justify a preventive rule via memory_engine.py --propose.",
                "tags": [SKILL_DOMAIN, "rsi"],
            }
        )

    journal_type = "FINDING" if (bottlenecks or biases or reach_gaps or entry["sycophancy_blocked"]) else "TELEMETRY"
    journal_draft = {
        "type": journal_type,
        "actor": {"kind": "skill", "id": SKILL_NAME},
        "title": f"Cognitive arbitration: {mode} ({outcome})"[:200],
        "summary": summary,
        "rationale": rationale,
        "status": "OPEN",
        "tags": [SKILL_DOMAIN, "rsi", "arbiter"],
        "confidence": confidence,
        "source": "cognitive-persona-arbiter/scripts/arbiter_audit.py",
    }

    handoff = {
        "type": "gate",
        "from": {"kind": "skill", "id": SKILL_NAME},
        "to": {"kind": "agent", "id": "lead"},
        "gate": gate,
        "domain": SKILL_DOMAIN,
        "outcome": outcome,
        "summary": summary,
        "findings": findings,
        "actions": [],
        "artifacts": [],
        "limitations": assumptions if assumptions else ["No unverified assumptions recorded."],
    }

    return {
        "schema_version": "1.0",
        "skill": SKILL_NAME,
        "mode": mode,
        "target": target,
        "generated_at": entry["ts"],
        "outcome": outcome,
        "gate": gate,
        "artifacts": [],
        "task_ids": [],
        "handoff": handoff,
        "learning_candidates": learning_candidates,
        "journal_events": [journal_draft],
    }


def write_rsi_outputs(
    entry: dict[str, Any],
    target: str,
    *,
    handoff_out: Path | None = None,
    journal_out: Path | None = None,
) -> None:
    """Write optional RSI handoff sidecar and JSONL memory journal drafts."""
    sidecar = build_rsi_sidecar(entry, target)
    if handoff_out is not None:
        handoff_out.parent.mkdir(parents=True, exist_ok=True)
        handoff_out.write_text(
            json.dumps(sidecar, indent=2, ensure_ascii=True) + "\n",
            encoding="utf-8",
        )
        print(f"[OK] Wrote RSI handoff sidecar to {handoff_out}")
    if journal_out is not None:
        journal_out.parent.mkdir(parents=True, exist_ok=True)
        lines = [json.dumps(event, ensure_ascii=True) for event in sidecar["journal_events"]]
        journal_out.write_text(
            "\n".join(lines) + ("\n" if lines else ""),
            encoding="utf-8",
        )
        print(f"[OK] Wrote memory journal drafts to {journal_out}")


def record_event(
    *,
    mode: str,
    override: bool,
    bottlenecks: list[str],
    sycophancy_blocked: bool,
    confidence: float,
    assumptions: list[str],
    biases: list[str] | None = None,
    reach_gaps: list[str] | None = None,
    ts: str | None = None,
    explicit_path: Path | None = None,
    start_dir: Path | None = None,
    lock_timeout: float = DEFAULT_LOCK_TIMEOUT,
    handoff_out: Path | None = None,
    journal_out: Path | None = None,
) -> int:
    """Validate and atomically record an arbitration event to state + append-only history."""
    timestamp = ts or datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")

    # Preserve order while deduplicating and enforcing sycophancy metric consistency
    deduped_bottlenecks = list(dict.fromkeys(bottlenecks))
    if sycophancy_blocked and "sycophancy_risk" not in deduped_bottlenecks:
        deduped_bottlenecks.append("sycophancy_risk")
    deduped_biases = list(dict.fromkeys(biases or []))
    deduped_reach_gaps = list(dict.fromkeys(reach_gaps or []))

    cleaned_assumptions = [a.strip() for a in assumptions if isinstance(a, str) and a.strip()]

    # Protocol Section 4 guard: do not record no-op turns without override or a detected issue
    if not override and not deduped_bottlenecks and not deduped_biases and not deduped_reach_gaps:
        print("=== RECORD VALIDATION FAILED ===", file=sys.stderr)
        print(
            "  [!] --record requires --override true or at least one bottleneck, bias, or reach gap.",
            file=sys.stderr,
        )
        return 1

    entry: dict[str, Any] = {
        "ts": timestamp,
        "mode": mode,
        "override": override,
        "bottlenecks": deduped_bottlenecks,
        "sycophancy_blocked": sycophancy_blocked,
        "confidence": round(confidence, 4) if isinstance(confidence, float) else confidence,
        "assumptions": cleaned_assumptions,
    }
    if deduped_biases:
        entry["biases"] = deduped_biases
    if deduped_reach_gaps:
        entry["reach_gaps"] = deduped_reach_gaps

    validation_errors = validate_entry(entry, 1, load_valid_bias_ids())
    if validation_errors:
        print("=== RECORD VALIDATION FAILED ===", file=sys.stderr)
        for err in validation_errors:
            print(f"  [!] {err}", file=sys.stderr)
        return 1

    if explicit_path is not None:
        history_path = explicit_path
        init_dir_label = str(history_path.parent)
    else:
        root = find_project_root(start_dir)
        history_path = root / HISTORY_PATH
        init_dir_label = ".agents/telemetry/"
    state_path = history_path.parent / STATE_FILENAME

    # Cap assumptions in state snapshot so arbiter_state.json stays concise; full list goes to JSONL
    state_snapshot: dict[str, Any] = {
        "schema_version": SCHEMA_VERSION,
        "last_updated": timestamp,
        "mode": mode,
        "persona_override": override,
        "bottlenecks": deduped_bottlenecks,
        "biases": deduped_biases,
        "reach_gaps": deduped_reach_gaps,
        "sycophancy_blocked": sycophancy_blocked,
        "confidence": entry["confidence"],
        "assumptions": cleaned_assumptions[-MAX_STATE_ASSUMPTIONS:],
    }

    compact_line = json.dumps(entry, ensure_ascii=False, separators=(",", ":"))
    try:
        with _telemetry_lock(history_path.parent, timeout=lock_timeout):
            first_init = not state_path.exists()
            _atomic_write_text(state_path, _format_compact_state(state_snapshot))
            with history_path.open("a", encoding="utf-8") as f:
                f.write(compact_line + "\n")
                f.flush()
    except TimeoutError as e:
        print(f"[ERROR] {e}", file=sys.stderr)
        return 1

    if first_init:
        print(
            f"> [Arbiter] Telemetry initialized in {init_dir_label} "
            "(add it to .gitignore if you want it local-only)."
        )

    bn_display = ",".join(deduped_bottlenecks) if deduped_bottlenecks else "none"
    print(
        f"> [Arbiter] mode: {mode} | override: {str(override).lower()} | "
        f"bottlenecks: {bn_display} | sycophancy_blocked: {str(sycophancy_blocked).lower()} | "
        f"conf: {entry['confidence']:.2f}"
    )
    if handoff_out is not None or journal_out is not None:
        try:
            write_rsi_outputs(
                entry,
                str(history_path.parent),
                handoff_out=handoff_out,
                journal_out=journal_out,
            )
        except OSError as exc:
            print(f"[ERROR] Failed to write RSI outputs: {exc}", file=sys.stderr)
            return 1
    return 0


def run_audit(
    strict: bool = False,
    history_path: Path | None = None,
    as_json: bool = False,
    start_dir: Path | None = None,
) -> int:
    """Validate telemetry files and output the cognitive audit report."""
    target_path, state_path = resolve_telemetry_paths(
        explicit_path=history_path, start_dir=start_dir
    )

    state_errors = validate_state_file(state_path)
    history_errors: list[str] = []
    entries: list[dict[str, Any]] = []
    valid_bias_ids = load_valid_bias_ids()

    if target_path.exists():
        with target_path.open("r", encoding="utf-8") as f:
            for idx, raw_line in enumerate(f, start=1):
                line = raw_line.strip()
                if not line:
                    continue
                try:
                    data = json.loads(line)
                    line_errors = validate_entry(data, idx, valid_bias_ids)
                    if line_errors:
                        history_errors.extend(line_errors)
                    else:
                        entries.append(data)
                except json.JSONDecodeError as e:
                    history_errors.append(f"Line {idx}: invalid JSON ({e})")

    all_errors = [*state_errors, *history_errors]
    total = len(entries)
    overrides = sum(1 for e in entries if e["override"])
    sycophancy_blocks = sum(1 for e in entries if e.get("sycophancy_blocked"))
    override_rate = (overrides / total) if total else 0.0
    avg_conf = (sum(e["confidence"] for e in entries) / total) if total else 0.0
    bottleneck_counts = Counter(b for e in entries for b in e["bottlenecks"])
    bias_counts = Counter(b for e in entries for b in e.get("biases", []))
    reach_counts = Counter(g for e in entries for g in e.get("reach_gaps", []))
    alert_triggered = total >= MIN_ENTRIES_FOR_ALERT and override_rate > OVERRIDE_ALERT_THRESHOLD

    if as_json:
        payload = {
            "schema_version": SCHEMA_VERSION,
            "history_path": str(target_path),
            "history_exists": target_path.exists(),
            "state_valid": len(state_errors) == 0,
            "total": total,
            "overrides": overrides,
            "override_rate": round(override_rate, 4),
            "sycophancy_blocked": sycophancy_blocks,
            "avg_confidence": round(avg_conf, 4),
            "bottlenecks": dict(bottleneck_counts.most_common()),
            "biases": dict(bias_counts.most_common()),
            "reach_gaps": dict(reach_counts.most_common()),
            "alert_triggered": alert_triggered,
            "errors": all_errors,
        }
        print(json.dumps(payload, ensure_ascii=False, indent=2))
        return 1 if (all_errors and strict) else 0

    if all_errors:
        print("=== VALIDATION ERRORS ===")
        for err in all_errors:
            print(f"  [!] {err}")
        if strict:
            return 1

    if not target_path.exists():
        print(f"[INFO] No telemetry history found at {target_path}")
        return 0

    if not entries:
        print("[INFO] Telemetry history is empty.")
        return 0

    print(f"\n=== PROJECT COGNITIVE AUDIT ({total} logged arbitrations) ===")
    print(f"Persona override share (logged) : {override_rate * 100:.1f}% ({overrides}/{total})")
    print(f"Sycophancy biases blocked       : {sycophancy_blocks}")
    print(f"Average epistemic confidence    : {avg_conf:.2f}")

    if bottleneck_counts:
        print("\nMost frequent bottlenecks:")
        for bn, count in bottleneck_counts.most_common():
            print(f"  - {bn:<24} : {count}")

    if bias_counts:
        print("\nMost frequent bias flags:")
        for bias_id, count in bias_counts.most_common():
            print(f"  - {bias_id:<44} : {count}")

    if reach_counts:
        print("\nMost frequent reach gaps:")
        for gap, count in reach_counts.most_common():
            print(f"  - {gap:<24} : {count}")

    if alert_triggered:
        print(
            f"\n[ALERT] Persona override exceeded 60% across {total} logged arbitrations."
        )
        print("        Recommendation: lighten the agent system prompt or persona rules.")

    return 0


def load_contract(skill_dir: Path | None = None) -> tuple[dict[str, Any] | None, list[str]]:
    """Load resources/agent-contract.json, returning (contract, errors)."""
    contract_path = (skill_dir or skill_package_dir()) / CONTRACT_REL
    data, error = _load_json_object(contract_path, "agent contract")
    if error or data is None:
        return None, [error or "agent contract could not be loaded"]
    return data, []


def validate_contract_package(skill_dir: Path | None = None) -> list[str]:
    """Validate the agent contract, RSI profile, catalogs, references, and template."""
    base = (skill_dir or skill_package_dir()).resolve()
    errors: list[str] = []
    contract, contract_errors = load_contract(base)
    if contract is None:
        return contract_errors

    required_top = {
        "schema_version",
        "skill",
        "skill_version",
        "entrypoints",
        "turn_loop",
        "mode_order",
        "modes",
        "decision_hierarchy",
        "confidence_bands",
        "bottlenecks",
        "reach_audit",
        "bias_watchlist",
        "telemetry",
        "rsi",
    }
    for key in sorted(required_top - contract.keys()):
        errors.append(f"agent contract missing key: {key}")

    if contract.get("schema_version") != CONTRACT_VERSION:
        errors.append(f"agent contract schema_version must be '{CONTRACT_VERSION}'")
    if contract.get("skill") != SKILL_NAME:
        errors.append(f"agent contract skill must be '{SKILL_NAME}'")
    if contract.get("skill_version") != SCHEMA_VERSION:
        errors.append(f"agent contract skill_version must be '{SCHEMA_VERSION}'")
    if contract.get("mode_order") != ["deterministic", "analytical", "conversational"]:
        errors.append("agent contract mode_order must be deterministic > analytical > conversational")

    contract_bottlenecks = contract.get("bottlenecks")
    if (
        not isinstance(contract_bottlenecks, list)
        or len(contract_bottlenecks) != len(VALID_BOTTLENECKS)
        or set(contract_bottlenecks) != VALID_BOTTLENECKS
    ):
        errors.append("agent contract bottlenecks must match VALID_BOTTLENECKS")

    reach_audit = contract.get("reach_audit")
    if not isinstance(reach_audit, dict) or not isinstance(reach_audit.get("factors"), list):
        errors.append("agent contract reach_audit.factors must be a list")
    else:
        factor_ids: list[str] = []
        for idx, factor in enumerate(reach_audit["factors"]):
            if not isinstance(factor, dict):
                errors.append(f"agent contract reach_audit.factors[{idx}] must be an object")
                continue
            factor_id = factor.get("id")
            if isinstance(factor_id, str):
                factor_ids.append(factor_id)
            if factor.get("group") not in VALID_REACH_GROUPS:
                errors.append(f"agent contract reach factor '{factor_id}' has invalid group")
            if not isinstance(factor.get("question"), str) or not factor["question"].strip():
                errors.append(f"agent contract reach factor '{factor_id}' missing question")
        if tuple(factor_ids) != VALID_REACH_FACTORS:
            errors.append("agent contract reach factor ids must match VALID_REACH_FACTORS")
        steps = reach_audit.get("steps")
        if not isinstance(steps, list) or len(steps) != 3:
            errors.append("agent contract reach_audit.steps must contain 3 steps")

    bias_watchlist = contract.get("bias_watchlist")
    if not isinstance(bias_watchlist, dict):
        errors.append("agent contract bias_watchlist must be an object")
    else:
        families = bias_watchlist.get("families")
        if families != list(VALID_BIAS_FAMILIES):
            errors.append("agent contract bias_watchlist.families must match VALID_BIAS_FAMILIES")
        if bias_watchlist.get("count") != EXPECTED_BIAS_COUNT:
            errors.append(
                f"agent contract bias_watchlist.count must be {EXPECTED_BIAS_COUNT}"
            )
        for key in ("catalog", "doc"):
            rel = bias_watchlist.get(key)
            if not isinstance(rel, str) or not rel.strip() or not (base / rel).is_file():
                errors.append(f"agent contract bias_watchlist.{key} file is missing: {rel}")

    catalog_path = base / BIAS_CATALOG_REL
    catalog, catalog_error = _load_json_object(catalog_path, "bias catalog")
    if catalog_error or catalog is None:
        errors.append(catalog_error or "bias catalog could not be loaded")
    else:
        if catalog.get("skill") != SKILL_NAME:
            errors.append("bias catalog skill must match SKILL_NAME")
        if catalog.get("families") != list(VALID_BIAS_FAMILIES):
            errors.append("bias catalog families must match VALID_BIAS_FAMILIES")
        biases = catalog.get("biases")
        if not isinstance(biases, list):
            errors.append("bias catalog biases must be a list")
        else:
            if len(biases) != EXPECTED_BIAS_COUNT:
                errors.append(
                    f"bias catalog must contain {EXPECTED_BIAS_COUNT} entries (found {len(biases)})"
                )
            seen_ids: set[str] = set()
            for idx, bias in enumerate(biases):
                if not isinstance(bias, dict):
                    errors.append(f"bias catalog entry {idx} must be an object")
                    continue
                bias_id = bias.get("id")
                if not isinstance(bias_id, str) or not bias_id.strip():
                    errors.append(f"bias catalog entry {idx} missing id")
                    continue
                if bias_id in seen_ids:
                    errors.append(f"bias catalog duplicate id: {bias_id}")
                seen_ids.add(bias_id)
                if bias.get("family") not in VALID_BIAS_FAMILIES:
                    errors.append(f"bias catalog '{bias_id}' has invalid family")
                for field in ("name", "cue", "counter"):
                    if not isinstance(bias.get(field), str) or not bias[field].strip():
                        errors.append(f"bias catalog '{bias_id}' missing {field}")

    profile_path = base / PROFILE_REL
    profile, profile_error = _load_json_object(profile_path, "RSI profile")
    rsi = contract.get("rsi") if isinstance(contract.get("rsi"), dict) else {}
    if profile_error or profile is None:
        errors.append(profile_error or "RSI profile could not be loaded")
    else:
        if profile.get("schema_version") != "1.0":
            errors.append("RSI profile schema_version must be '1.0'")
        if profile.get("skill") != SKILL_NAME:
            errors.append(f"RSI profile skill must be '{SKILL_NAME}'")
        if profile.get("contract") != CONTRACT_REL.as_posix():
            errors.append(f"RSI profile contract must point to {CONTRACT_REL.as_posix()}")
        if profile.get("contract_version") != CONTRACT_VERSION:
            errors.append(f"RSI profile contract_version must be '{CONTRACT_VERSION}'")
        for key in ("domain", "task_prefix", "record_prefix", "handoff_target"):
            if profile.get(key) != rsi.get(key):
                errors.append(f"RSI profile '{key}' must match agent contract rsi.{key}")
        if profile.get("capabilities") != rsi.get("capabilities"):
            errors.append("RSI profile capabilities must match agent contract rsi.capabilities")
        if rsi.get("profile") != PROFILE_REL.as_posix():
            errors.append(f"agent contract rsi.profile must be {PROFILE_REL.as_posix()}")

    entrypoints = contract.get("entrypoints")
    if not isinstance(entrypoints, dict) or not entrypoints:
        errors.append("agent contract entrypoints must be a non-empty object")
    else:
        for name, rel in entrypoints.items():
            if not isinstance(rel, str) or not rel.strip():
                errors.append(f"agent contract entrypoint '{name}' must be a path")
            elif not (base / rel).is_file():
                errors.append(f"agent contract entrypoint '{name}' missing file: {rel}")

    telemetry = contract.get("telemetry") if isinstance(contract.get("telemetry"), dict) else {}
    if telemetry.get("state_max_lines") != MAX_STATE_LINES:
        errors.append(f"agent contract telemetry.state_max_lines must be {MAX_STATE_LINES}")
    never_read = telemetry.get("never_read")
    if not isinstance(never_read, str) or not never_read.endswith(HISTORY_FILENAME):
        errors.append("agent contract telemetry.never_read must reference arbiter_history.jsonl")
    cli_spec = telemetry.get("cli")
    if not isinstance(cli_spec, dict) or not all(
        isinstance(cli_spec.get(key), str) and cli_spec[key].strip()
        for key in ("record", "audit", "contract", "validate_contract")
    ):
        errors.append("agent contract telemetry.cli must define record/audit/contract/validate_contract")

    gate_mapping = rsi.get("gate_mapping")
    expected_pairs = {
        ("BLOCK", "SYCOPHANCY_BLOCKED"),
        ("ESCALATE", "PREMISE_UNVERIFIED"),
        ("WARN", "BOTTLENECK_DETECTED"),
        ("ALLOW", "PERSONA_OVERRIDE"),
    }
    gate_pairs = (
        {(item.get("gate"), item.get("outcome")) for item in gate_mapping if isinstance(item, dict)}
        if isinstance(gate_mapping, list)
        else set()
    )
    if gate_pairs != expected_pairs:
        errors.append("agent contract rsi.gate_mapping must cover the 4 AHC-1 gates")

    skill_md = base / "SKILL.md"
    if not skill_md.is_file():
        errors.append("SKILL.md is missing")
    else:
        skill_text = skill_md.read_text(encoding="utf-8")
        if f"name: {SKILL_NAME}" not in skill_text:
            errors.append(f"SKILL.md frontmatter must declare name: {SKILL_NAME}")
        if f"version: {SCHEMA_VERSION}" not in skill_text:
            errors.append(f"SKILL.md frontmatter must declare version: {SCHEMA_VERSION}")

    template_path = base / STATE_TEMPLATE_REL
    template, template_error = _load_json_object(template_path, "state template")
    if template_error or template is None:
        errors.append(template_error or "state template could not be loaded")
    else:
        errors.extend(validate_state_file(template_path))
        if template.get("schema_version") != SCHEMA_VERSION:
            errors.append(
                f"state template schema_version must be '{SCHEMA_VERSION}'"
            )

    return errors


def print_contract() -> int:
    """Print the compact agent contract JSON."""
    contract, errors = load_contract()
    if contract is None:
        for error in errors:
            print(f"[ERROR] {error}", file=sys.stderr)
        return 1
    print(json.dumps(contract, indent=2, ensure_ascii=True))
    return 0


def run_contract_validation() -> int:
    """Validate and report package contract consistency."""
    errors = validate_contract_package()
    if errors:
        print("=== CONTRACT VALIDATION FAILED ===", file=sys.stderr)
        for err in errors:
            print(f"  [!] {err}", file=sys.stderr)
        return 1
    print(
        f"[PASS] Agent contract valid: {SKILL_NAME} v{SCHEMA_VERSION} "
        f"(contract v{CONTRACT_VERSION}, {len(VALID_REACH_FACTORS)} reach factors, "
        f"{EXPECTED_BIAS_COUNT} biases, RSI profile linked)."
    )
    return 0


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    """Parse CLI arguments for both audit and atomic record modes."""
    parser = argparse.ArgumentParser(
        description="Validate, audit, or atomically record Cognitive Persona Arbiter telemetry."
    )
    parser.add_argument(
        "--strict",
        action="store_true",
        help="Exit with code 1 if any schema or state validation error is detected.",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        dest="as_json",
        help="Emit the audit report as structured JSON.",
    )
    parser.add_argument(
        "--path",
        type=Path,
        default=None,
        help=(
            f"Path to the JSONL history file "
            f"(default: upward search for {HISTORY_PATH} stopping at .git)."
        ),
    )
    parser.add_argument(
        "--contract",
        action="store_true",
        help="Print the compact agent contract JSON and exit.",
    )
    parser.add_argument(
        "--validate-contract",
        action="store_true",
        help="Validate the package agent contract, RSI profile, catalogs, references, and template.",
    )

    record_group = parser.add_argument_group("record mode (atomic write)")
    record_group.add_argument(
        "--record",
        action="store_true",
        help="Validate and atomically update arbiter_state.json + append to arbiter_history.jsonl.",
    )
    record_group.add_argument(
        "--mode",
        choices=sorted(VALID_MODES),
        help="Arbitration mode: deterministic, analytical, or conversational.",
    )
    record_group.add_argument(
        "--override",
        type=_parse_bool_arg,
        default=False,
        help="Whether persona_override was active ('true' or 'false').",
    )
    record_group.add_argument(
        "--bottlenecks",
        action="append",
        default=[],
        help="Comma-separated or repeated bottleneck IDs (use 'none' or omit if empty).",
    )
    record_group.add_argument(
        "--sycophancy-blocked",
        type=_parse_bool_arg,
        default=False,
        help="Whether a false premise or sycophancy bias was blocked ('true' or 'false').",
    )
    record_group.add_argument(
        "--confidence",
        type=float,
        help="Epistemic confidence score in [0.0, 1.0].",
    )
    record_group.add_argument(
        "--assumptions",
        action="append",
        default=[],
        help="Unverified assumption to log (may be specified multiple times).",
    )
    record_group.add_argument(
        "--biases",
        action="append",
        default=[],
        help="Comma-separated or repeated bias ids from resources/bias_catalog.json.",
    )
    record_group.add_argument(
        "--reach-gaps",
        action="append",
        default=[],
        help="Comma-separated or repeated reach factor ids (visibility, salience, recurrence, proximity, friction, readiness, combination, manipulability, feedback).",
    )
    record_group.add_argument(
        "--ts",
        default=None,
        help="Optional ISO-8601 timestamp (defaults to current UTC time).",
    )
    record_group.add_argument(
        "--lock-timeout",
        type=float,
        default=DEFAULT_LOCK_TIMEOUT,
        help=f"Seconds to wait for the telemetry file lock (default: {DEFAULT_LOCK_TIMEOUT}).",
    )
    record_group.add_argument(
        "--handoff-out",
        type=Path,
        default=None,
        help="Optional path to write RSI handoff sidecar JSON (emit-ready AHC-1 draft).",
    )
    record_group.add_argument(
        "--journal-out",
        type=Path,
        default=None,
        help="Optional path to write memory journal drafts (JSONL).",
    )

    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    """CLI entry point."""
    args = parse_args(argv)
    if args.contract and args.validate_contract:
        print(
            "[ERROR] --contract and --validate-contract cannot be combined.",
            file=sys.stderr,
        )
        return 1
    if args.contract:
        return print_contract()
    if args.validate_contract:
        return run_contract_validation()

    if args.record:
        if args.mode is None or args.confidence is None:
            print(
                "[ERROR] --record requires at least --mode and --confidence.",
                file=sys.stderr,
            )
            return 1
        return record_event(
            mode=args.mode,
            override=args.override,
            bottlenecks=_parse_bottlenecks(args.bottlenecks),
            sycophancy_blocked=args.sycophancy_blocked,
            confidence=args.confidence,
            assumptions=args.assumptions,
            biases=_parse_list_flag(args.biases),
            reach_gaps=_parse_list_flag(args.reach_gaps),
            ts=args.ts,
            explicit_path=args.path,
            lock_timeout=args.lock_timeout,
            handoff_out=args.handoff_out,
            journal_out=args.journal_out,
        )

    if args.handoff_out is not None or args.journal_out is not None:
        print(
            "[ERROR] --handoff-out/--journal-out are only supported with --record.",
            file=sys.stderr,
        )
        return 1
    if args.biases or args.reach_gaps:
        print(
            "[ERROR] --biases/--reach-gaps are only supported with --record.",
            file=sys.stderr,
        )
        return 1

    return run_audit(strict=args.strict, history_path=args.path, as_json=args.as_json)


if __name__ == "__main__":
    sys.exit(main())
