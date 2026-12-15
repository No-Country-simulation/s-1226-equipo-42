"""CLI validator for benchmark JSON datasets (S2-01 / PR #3 governance).

Separates two explicit validation profiles:
- TECHNICAL_COMPATIBILITY (default): verifies schema integrity, RNF4 spread, PUE ordering,
  utilization monotonicity, and unit-loss ordering (supports 0.1.0-seed and drafts).
- AUDITED_ACCEPTANCE (`--strict-audit` or `--strict-metadata`): enforces full S2-01 release
  acceptance criteria — complete PR #3 audit metadata (`region`, `source_type`, non-empty
  `limitations`, non-preliminary `confidence`) AND strict DEC-04 uniform utilization
  benchmarks across cooling types with strict annual-loss ordering (`air > hybrid > liquid`).

Usage:
    python -m backend.scripts.validate_dataset
    python -m backend.scripts.validate_dataset --file path/to/benchmarks.json --strict-audit
    python -m backend.scripts.validate_dataset --file path/to/benchmarks.json --print-golden-master
"""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

from pydantic import ValidationError

from backend.core.constants import MAX_RNF4_SPREAD_RATIO
from backend.core.engine import run_full_estimate
from backend.core.loader import BenchmarkLoadError, default_benchmarks_path, validate_rnf4_spread
from backend.core.schemas import BenchmarkDataset, CoolingType, EstimateInput

CheckStatus = Literal["PASS", "WARN", "FAIL"]
CheckCategory = Literal["TECHNICAL_COMPATIBILITY", "AUDITED_ACCEPTANCE"]
ValidationProfile = Literal["TECHNICAL_COMPATIBILITY", "AUDITED_ACCEPTANCE"]

GOLDEN_MASTER_INPUT = EstimateInput(
    facility_mw=20.0,
    current_utilization_pct=55.0,
    cooling_type="air-cooled",
)
DEC04_TEST_UTILIZATIONS: tuple[float, ...] = (35.0, 55.0)
DEC04_TEST_FACILITY_MW: float = 20.0


@dataclass(frozen=True, slots=True)
class CheckResult:
    """Single validation gate outcome reported by the dataset validator."""

    name: str
    status: CheckStatus
    summary: str
    category: CheckCategory = "TECHNICAL_COMPATIBILITY"
    details: tuple[str, ...] = ()


@dataclass(slots=True)
class ValidationReport:
    """Aggregated validation report across technical compatibility and audited acceptance gates."""

    file_path: Path
    profile: ValidationProfile
    strict_metadata: bool
    enforce_dec04: bool
    dataset: BenchmarkDataset | None = None
    checks: list[CheckResult] = field(default_factory=list)
    team_assumption_ids: list[str] = field(default_factory=list)
    low_confidence_ids: list[str] = field(default_factory=list)
    preliminary_confidence_ids: list[str] = field(default_factory=list)

    @property
    def passed(self) -> bool:
        return all(check.status != "FAIL" for check in self.checks)

    @property
    def exit_code(self) -> int:
        return 0 if self.passed else 1


def _check_schema(file_path: Path) -> tuple[BenchmarkDataset | None, CheckResult]:
    if not file_path.exists():
        return None, CheckResult(
            name="Schema & Structural Integrity",
            status="FAIL",
            category="TECHNICAL_COMPATIBILITY",
            summary=f"File not found: {file_path}",
        )

    try:
        raw_data = json.loads(file_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        return None, CheckResult(
            name="Schema & Structural Integrity",
            status="FAIL",
            category="TECHNICAL_COMPATIBILITY",
            summary=f"Malformed JSON at line {exc.lineno}, col {exc.colno}: {exc.msg}",
        )
    except OSError as exc:
        return None, CheckResult(
            name="Schema & Structural Integrity",
            status="FAIL",
            category="TECHNICAL_COMPATIBILITY",
            summary=f"Unable to read file: {exc}",
        )

    try:
        dataset = BenchmarkDataset.model_validate(raw_data)
    except ValidationError as exc:
        details = tuple(
            f"{'.'.join(str(part) for part in err.get('loc', ()))}: {err.get('msg', 'invalid')}"
            for err in exc.errors()
        )
        return None, CheckResult(
            name="Schema & Structural Integrity",
            status="FAIL",
            category="TECHNICAL_COMPATIBILITY",
            summary=f"Pydantic validation failed ({exc.error_count()} errors).",
            details=details,
        )

    return dataset, CheckResult(
        name="Schema & Structural Integrity",
        status="PASS",
        category="TECHNICAL_COMPATIBILITY",
        summary=(
            f"Loaded v{dataset.metadata.dataset_version} ({dataset.metadata.status}) "
            f"with {len(dataset.assumptions)} unique assumptions (limitations required & valid)."
        ),
    )


def _check_rnf4(dataset: BenchmarkDataset) -> CheckResult:
    ratios: list[tuple[float, str]] = [
        (item.high / item.low, f"{item.id} ({item.variable})")
        for item in dataset.assumptions
        if item.low > 0.0
    ]
    max_ratio, max_label = max(ratios, key=lambda pair: pair[0]) if ratios else (0.0, "n/a")

    try:
        validate_rnf4_spread(dataset, max_spread_ratio=MAX_RNF4_SPREAD_RATIO)
    except BenchmarkLoadError as exc:
        return CheckResult(
            name="RNF4 Range Spread Gate",
            status="FAIL",
            category="TECHNICAL_COMPATIBILITY",
            summary=str(exc),
        )

    return CheckResult(
        name="RNF4 Range Spread Gate",
        status="PASS",
        category="TECHNICAL_COMPATIBILITY",
        summary=(
            f"All positive assumptions satisfy high/low <= {MAX_RNF4_SPREAD_RATIO:.1f} "
            f"(max observed: {max_ratio:.2f}x on {max_label})."
        ),
    )


def _check_dec04_invariants(
    dataset: BenchmarkDataset,
    *,
    enforce_dec04: bool,
) -> CheckResult:
    failures: list[str] = []
    notes: list[str] = []

    pue_air = dataset.get_by_variable("pue_air_cooled")
    pue_hybrid = dataset.get_by_variable("pue_hybrid")
    pue_liquid = dataset.get_by_variable("pue_liquid_cooled")
    if not (pue_air.central > pue_hybrid.central > pue_liquid.central >= 1.0):
        failures.append(
            "PUE central ordering violated: expected air > hybrid > liquid >= 1.0; got "
            f"air={pue_air.central}, hybrid={pue_hybrid.central}, liquid={pue_liquid.central}"
        )

    bench_air = dataset.get_by_variable("utilization_benchmark_air")
    bench_hybrid = dataset.get_by_variable("utilization_benchmark_hybrid")
    bench_liquid = dataset.get_by_variable("utilization_benchmark_liquid")
    if not (bench_air.central <= bench_hybrid.central <= bench_liquid.central):
        failures.append(
            "Utilization benchmark monotonicity violated: expected air <= hybrid <= liquid; got "
            f"air={bench_air.central}, hybrid={bench_hybrid.central}, liquid={bench_liquid.central}"
        )

    air_triplet = (bench_air.low, bench_air.central, bench_air.high)
    hybrid_triplet = (bench_hybrid.low, bench_hybrid.central, bench_hybrid.high)
    liquid_triplet = (bench_liquid.low, bench_liquid.central, bench_liquid.high)
    uniform_benchmark = air_triplet == hybrid_triplet == liquid_triplet

    if enforce_dec04 and not uniform_benchmark:
        failures.append(
            "DEC-04 acceptance violated: reference utilization must be uniform across cooling "
            f"types; got air={air_triplet}, hybrid={hybrid_triplet}, liquid={liquid_triplet}"
        )

    coolings: tuple[CoolingType, ...] = ("air-cooled", "hybrid", "liquid-cooled")
    for util_pct in DEC04_TEST_UTILIZATIONS:
        results = {
            cooling: run_full_estimate(
                EstimateInput(
                    facility_mw=DEC04_TEST_FACILITY_MW,
                    current_utilization_pct=util_pct,
                    cooling_type=cooling,
                ),
                dataset,
            )
            for cooling in coolings
        }
        unit_air = results["air-cooled"].kpis.usd_per_mw_lost.central
        unit_hybrid = results["hybrid"].kpis.usd_per_mw_lost.central
        unit_liquid = results["liquid-cooled"].kpis.usd_per_mw_lost.central
        if not (unit_air > unit_hybrid > unit_liquid):
            failures.append(
                f"Unit loss ordering failed at {util_pct}%: expected air > hybrid > liquid; got "
                f"air={unit_air:.2f}, hybrid={unit_hybrid:.2f}, liquid={unit_liquid:.2f}"
            )

        loss_air = results["air-cooled"].outputs.annual_financial_loss_usd.central
        loss_hybrid = results["hybrid"].outputs.annual_financial_loss_usd.central
        loss_liquid = results["liquid-cooled"].outputs.annual_financial_loss_usd.central
        if uniform_benchmark or enforce_dec04:
            if not (loss_air > loss_hybrid > loss_liquid):
                failures.append(
                    f"DEC-04 annual loss ordering failed at {util_pct}%: expected "
                    f"air > hybrid > liquid; got air={loss_air:.2f}, "
                    f"hybrid={loss_hybrid:.2f}, liquid={loss_liquid:.2f}"
                )
            else:
                notes.append(
                    f"20 MW @ {util_pct:.0f}%: annual_loss air={loss_air:,.2f} > "
                    f"hybrid={loss_hybrid:,.2f} > liquid={loss_liquid:,.2f} USD/yr"
                )
        else:
            notes.append(
                f"20 MW @ {util_pct:.0f}% (non-uniform benchmarks): unit_loss "
                f"air={unit_air:,.2f} > hybrid={unit_hybrid:,.2f} > "
                f"liquid={unit_liquid:,.2f} USD/MW"
            )

    category: CheckCategory = "AUDITED_ACCEPTANCE" if enforce_dec04 else "TECHNICAL_COMPATIBILITY"
    if failures:
        return CheckResult(
            name="DEC-04 Physical & Economic Invariants",
            status="FAIL",
            category=category,
            summary=f"{len(failures)} physical/economic invariant violation(s) detected.",
            details=tuple(failures),
        )

    if not uniform_benchmark:
        notes.insert(
            0,
            f"Utilization benchmarks differ by cooling (air={bench_air.central}%, "
            f"hybrid={bench_hybrid.central}%, liquid={bench_liquid.central}%): "
            "allowed only in TECHNICAL_COMPATIBILITY mode; rejected under --strict-audit.",
        )
        return CheckResult(
            name="DEC-04 Physical & Economic Invariants",
            status="WARN",
            category=category,
            summary=(
                "PUE ordering, benchmark monotonicity, and unit-loss ordering "
                "passed (pre-DEC-04 compatibility)."
            ),
            details=tuple(notes),
        )

    return CheckResult(
        name="DEC-04 Physical & Economic Invariants",
        status="PASS",
        category=category,
        summary=(
            f"PUE strict ordering ({pue_air.central} > {pue_hybrid.central} > "
            f"{pue_liquid.central}), uniform DEC-04 utilization ({bench_air.central}%), "
            "and economic loss ordering passed."
        ),
        details=tuple(notes),
    )


def _check_transparency_metadata(
    dataset: BenchmarkDataset,
    *,
    strict_metadata: bool,
) -> tuple[CheckResult, list[str], list[str], list[str]]:
    missing_issues: list[str] = []
    team_ids: list[str] = []
    low_conf_ids: list[str] = []
    prelim_conf_ids: list[str] = []

    for item in dataset.assumptions:
        item_missing: list[str] = []
        if not item.region or not item.region.strip():
            item_missing.append("region")
        if not item.limitations.strip():
            item_missing.append("limitations")
        if item.source_type is None:
            item_missing.append("source_type")
        if item.confidence == "preliminary":
            prelim_conf_ids.append(item.id)
            if strict_metadata:
                item_missing.append("confidence!=preliminary")
        elif item.confidence == "low":
            low_conf_ids.append(item.id)

        source_text = f"{item.source} {item.justification}".lower()
        inferred_team = "supuesto del equipo" in source_text or "team_assumption" in source_text
        if item.source_type in ("team_assumption", "mixed") or (
            item.source_type is None and inferred_team
        ):
            tag = (
                f"{item.id} ({item.source_type})"
                if item.source_type is not None
                else f"{item.id} (inferred from text; missing explicit source_type)"
            )
            team_ids.append(tag)

        if item_missing:
            missing_issues.append(f"{item.id} ({item.variable}): missing {', '.join(item_missing)}")

    meta_notes: list[str] = []
    if not dataset.metadata.reference_region:
        meta_notes.append("metadata.reference_region not set (optional global region label)")

    all_details = tuple(missing_issues + meta_notes)
    category: CheckCategory = (
        "AUDITED_ACCEPTANCE" if strict_metadata else "TECHNICAL_COMPATIBILITY"
    )
    if missing_issues and strict_metadata:
        status: CheckStatus = "FAIL"
        summary = (
            f"Audited metadata check failed: {len(missing_issues)}/{len(dataset.assumptions)} "
            "assumptions missing required PR #3 audit metadata."
        )
    elif missing_issues or prelim_conf_ids or low_conf_ids:
        status = "WARN"
        summary = (
            f"Metadata audit completed with advisories "
            f"(missing optional PR #3 fields on {len(missing_issues)} assumptions; "
            f"low_confidence={len(low_conf_ids)}, preliminary={len(prelim_conf_ids)})."
        )
    else:
        status = "PASS"
        summary = (
            f"All {len(dataset.assumptions)} assumptions include complete PR #3 audit metadata "
            "(region, confidence, limitations, source_type)."
        )

    return (
        CheckResult(
            name="PR #3 Transparency Metadata Audit",
            status=status,
            category=category,
            summary=summary,
            details=all_details,
        ),
        team_ids,
        low_conf_ids,
        prelim_conf_ids,
    )


def validate_dataset_file(
    file_path: Path,
    *,
    strict_audit: bool = False,
    strict_metadata: bool = False,
    allow_preliminary_utilization: bool = False,
) -> ValidationReport:
    """Run technical compatibility and/or audited acceptance gates against a benchmark JSON file."""
    effective_strict_metadata = strict_audit or strict_metadata
    effective_enforce_dec04 = (strict_audit or strict_metadata) and not (
        allow_preliminary_utilization and not strict_audit
    )
    profile: ValidationProfile = (
        "AUDITED_ACCEPTANCE"
        if (effective_strict_metadata and effective_enforce_dec04)
        else "TECHNICAL_COMPATIBILITY"
    )

    report = ValidationReport(
        file_path=Path(file_path),
        profile=profile,
        strict_metadata=effective_strict_metadata,
        enforce_dec04=effective_enforce_dec04,
    )

    dataset, schema_check = _check_schema(report.file_path)
    report.checks.append(schema_check)
    if dataset is None:
        return report

    report.dataset = dataset
    report.checks.append(_check_rnf4(dataset))
    report.checks.append(_check_dec04_invariants(dataset, enforce_dec04=effective_enforce_dec04))

    meta_check, team_ids, low_conf_ids, prelim_conf_ids = _check_transparency_metadata(
        dataset, strict_metadata=effective_strict_metadata
    )
    report.checks.append(meta_check)
    report.team_assumption_ids = team_ids
    report.low_confidence_ids = low_conf_ids
    report.preliminary_confidence_ids = prelim_conf_ids
    return report


def render_report(report: ValidationReport) -> str:
    """Format a clear human-readable CLI report separating compatibility vs acceptance gates."""
    gates_label = (
        "strict_metadata=ON, enforce_dec04=ON"
        if report.profile == "AUDITED_ACCEPTANCE"
        else (
            f"strict_metadata={'ON' if report.strict_metadata else 'OFF'}, "
            f"enforce_dec04={'ON' if report.enforce_dec04 else 'OFF'}"
        )
    )
    lines = [
        f"=== Dataset Validation Report: {report.file_path} ===",
        f"MODE: {report.profile} ({gates_label})",
    ]
    if report.dataset is not None:
        meta = report.dataset.metadata
        lines.append(
            f"Dataset: v{meta.dataset_version} | status={meta.status} | "
            f"model={meta.model_version} | assumptions={len(report.dataset.assumptions)}"
        )

    lines.append("")
    for check in report.checks:
        scope_tag = "ACCEPT" if check.category == "AUDITED_ACCEPTANCE" else "COMPAT"
        lines.append(f"[{check.status}] [{scope_tag}] {check.name}: {check.summary}")
        for detail in check.details:
            lines.append(f"       - {detail}")

    if report.dataset is not None:
        lines.append("")
        lines.append("Audit Highlights:")
        lines.append(
            "  - Team assumptions / mixed origin: "
            + (", ".join(report.team_assumption_ids) if report.team_assumption_ids else "none")
        )
        lines.append(
            "  - Low confidence assumptions: "
            + (", ".join(report.low_confidence_ids) if report.low_confidence_ids else "none")
        )
        lines.append(
            "  - Preliminary confidence assumptions: "
            + (
                ", ".join(report.preliminary_confidence_ids)
                if report.preliminary_confidence_ids
                else "none"
            )
        )

    verdict = "PASS" if report.passed else "FAIL"
    lines.append("")
    lines.append(f"FINAL VERDICT ({report.profile}): {verdict} (exit_code={report.exit_code})")
    return "\n".join(lines)


def build_golden_master_json(dataset: BenchmarkDataset) -> str:
    """Run the reference contract scenario (20 MW / 55% / air-cooled) and serialize JSON."""
    output = run_full_estimate(GOLDEN_MASTER_INPUT, dataset)
    return json.dumps(output.model_dump(), indent=2, ensure_ascii=False)


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="python -m backend.scripts.validate_dataset",
        description=(
            "Validate benchmark JSON candidates in TECHNICAL_COMPATIBILITY (default) or "
            "AUDITED_ACCEPTANCE (--strict-audit) mode."
        ),
    )
    parser.add_argument(
        "--file",
        type=Path,
        default=default_benchmarks_path(),
        help="Path to candidate benchmarks JSON (default: data/benchmarks.json).",
    )
    parser.add_argument(
        "--strict-audit",
        action="store_true",
        help=(
            "Official S2-01 acceptance gate (AUDITED_ACCEPTANCE): requires full PR #3 metadata "
            "(region, non-preliminary confidence, non-empty limitations, source_type) AND strict "
            "DEC-04 uniform utilization benchmarks across cooling types."
        ),
    )
    parser.add_argument(
        "--strict-metadata",
        action="store_true",
        help=(
            "Alias for strict audited acceptance (enforces PR #3 metadata AND DEC-04 uniform "
            "utilization unless --allow-preliminary-utilization is passed)."
        ),
    )
    parser.add_argument(
        "--allow-preliminary-utilization",
        action="store_true",
        help=(
            "Only valid alongside --strict-metadata: allow non-uniform pre-DEC-04 utilization "
            "benchmarks when auditing legacy/seed metadata."
        ),
    )
    parser.add_argument(
        "--print-golden-master",
        action="store_true",
        help=(
            "Print exact POST /api/v1/estimate JSON for 20 MW / 55% / air-cooled "
            "after validation."
        ),
    )
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    args = parse_args(argv)
    report = validate_dataset_file(
        args.file,
        strict_audit=args.strict_audit,
        strict_metadata=args.strict_metadata,
        allow_preliminary_utilization=args.allow_preliminary_utilization,
    )
    print(render_report(report))

    if args.print_golden_master and report.dataset is not None:
        print("\n=== GOLDEN MASTER (20 MW / 55% / air-cooled) ===")
        print(build_golden_master_json(report.dataset))

    return report.exit_code


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
