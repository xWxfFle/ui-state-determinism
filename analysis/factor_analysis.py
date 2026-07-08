from pathlib import Path

import numpy as np
import pandas as pd
from scipy.stats import chi2
from sklearn.decomposition import FactorAnalysis, PCA
from sklearn.preprocessing import StandardScaler


ROOT = Path(__file__).resolve().parents[1]
DATA_PATH = ROOT / "data" / "raw-observations.csv"
LOADINGS_PATH = ROOT / "data" / "factor-loadings.csv"
PCA_PATH = ROOT / "data" / "pca-eigenvalues.csv"
CORRELATION_PATH = ROOT / "data" / "feature-correlation.csv"
DIAGNOSTICS_PATH = ROOT / "data" / "analysis-diagnostics.csv"
MSA_PATH = ROOT / "data" / "feature-msa.csv"
ROBUSTNESS_PATH = ROOT / "data" / "robustness-diagnostics.csv"

FEATURE_COLUMNS = [
    "mutation_traceability_score",
    "dependency_explicitness_score",
    "state_reproducibility_score",
    "serializability_score",
    "effect_isolation_score",
    "update_order_predictability_score",
    "tool_observability_score",
    "async_determinism_score",
    "changed_files_count",
    "changed_lines_count",
    "mutation_points_count",
    "effect_points_count",
    "trace_steps_to_root_cause",
]

EXCLUDED_BY_MSA: list[str] = []

SCENARIO_FAMILIES = {
    "sync-filter": "sync_and_derived",
    "derived-count": "sync_and_derived",
    "diamond-dependency": "sync_and_derived",
    "dependency-cascade": "dependency_diagnostics",
    "stale-selection-diagnostics": "dependency_diagnostics",
    "load-list": "effects_and_recovery",
    "save-form": "effects_and_recovery",
    "save-error-recovery": "effects_and_recovery",
    "complex-diagnostic-chain": "effects_and_recovery",
    "request-race": "concurrency_and_lifecycle",
    "request-error": "effects_and_recovery",
    "request-cancel": "concurrency_and_lifecycle",
    "navigation-race-diagnostics": "concurrency_and_lifecycle",
    "reload-after-save": "effects_and_recovery",
    "reset-on-navigation": "concurrency_and_lifecycle",
}


def main() -> None:
    if not DATA_PATH.exists():
        raise SystemExit(
            f"{DATA_PATH} does not exist. Run `npm run collect` first."
        )

    raw = pd.read_csv(DATA_PATH)
    non_constant_columns = [
        column for column in FEATURE_COLUMNS if raw[column].nunique(dropna=False) > 1
    ]
    feature_columns = [
        column for column in non_constant_columns if column not in EXCLUDED_BY_MSA
    ]
    dropped_constant_columns = [
        column for column in FEATURE_COLUMNS if column not in non_constant_columns
    ]
    dropped_columns = dropped_constant_columns + [
        column for column in EXCLUDED_BY_MSA if column in non_constant_columns
    ]
    if len(feature_columns) < 2:
        raise SystemExit("Not enough non-constant features for factor analysis.")

    non_constant_matrix = raw[non_constant_columns].astype(float)
    full_correlation = non_constant_matrix.corr()
    msa = build_msa_frame(full_correlation.to_numpy(), non_constant_columns)
    msa.to_csv(MSA_PATH, index=False)

    matrix = raw[feature_columns].astype(float)
    analysis_correlation = matrix.corr()
    analysis_correlation.to_csv(CORRELATION_PATH)
    diagnostics = build_diagnostics(
        correlation=analysis_correlation.to_numpy(),
        n_observations=len(raw),
        feature_count=len(feature_columns),
        dropped_constant_columns=dropped_constant_columns,
        dropped_msa_columns=[
            column for column in EXCLUDED_BY_MSA if column in non_constant_columns
        ],
    )
    diagnostics.to_csv(DIAGNOSTICS_PATH, index=False)

    normalized = StandardScaler().fit_transform(matrix)

    pca = PCA()
    pca.fit(normalized)
    eigenvalues = pca.explained_variance_
    pca_result = pd.DataFrame(
        {
            "component": [f"PC{i + 1}" for i in range(len(eigenvalues))],
            "eigenvalue": eigenvalues,
            "explained_variance_ratio": pca.explained_variance_ratio_,
        }
    )
    pca_result.to_csv(PCA_PATH, index=False)

    n_factors = choose_factor_count(eigenvalues)
    analysis = FactorAnalysis(n_components=n_factors, random_state=42)
    analysis.fit(normalized)
    loadings = varimax(analysis.components_.T)

    loadings_frame = pd.DataFrame(
        loadings,
        index=feature_columns,
        columns=[f"factor_{i + 1}" for i in range(n_factors)],
    )
    loadings_frame.to_csv(LOADINGS_PATH)
    robustness = build_robustness_diagnostics(raw)
    robustness.to_csv(ROBUSTNESS_PATH, index=False)

    print(f"Observations: {len(raw)}")
    print(f"Features: {len(feature_columns)}")
    if dropped_constant_columns:
        print(f"Dropped constant features: {', '.join(dropped_constant_columns)}")
    dropped_msa_columns = [
        column for column in EXCLUDED_BY_MSA if column in non_constant_columns
    ]
    if dropped_msa_columns:
        print(f"Dropped by MSA diagnostics: {', '.join(dropped_msa_columns)}")
    print(f"KMO overall: {diagnostics.loc[0, 'kmo_overall']:.4f}")
    print(f"Bartlett p-value: {diagnostics.loc[0, 'bartlett_p_value']:.6f}")
    print(f"Selected factors: {n_factors}")
    print(f"Wrote {PCA_PATH}")
    print(f"Wrote {LOADINGS_PATH}")
    print(f"Wrote {CORRELATION_PATH}")
    print(f"Wrote {DIAGNOSTICS_PATH}")
    print(f"Wrote {MSA_PATH}")
    print(f"Wrote {ROBUSTNESS_PATH}")


def choose_factor_count(eigenvalues: np.ndarray) -> int:
    count = int(np.sum(eigenvalues > 1.0))
    return max(2, min(count, 5))


def build_robustness_diagnostics(raw: pd.DataFrame) -> pd.DataFrame:
    rows = [summarize_subset(raw, "full", "all_data")]

    for library in sorted(raw["library"].unique()):
        subset = raw[raw["library"] != library]
        rows.append(summarize_subset(subset, "leave_one_library", str(library)))

    for variant in sorted(raw["variant"].unique()):
        subset = raw[raw["variant"] != variant]
        rows.append(summarize_subset(subset, "leave_one_variant", str(variant)))

    scenario_family = raw["scenario"].map(SCENARIO_FAMILIES)
    for family in sorted(scenario_family.dropna().unique()):
        subset = raw[scenario_family != family]
        rows.append(summarize_subset(subset, "leave_one_scenario_family", str(family)))

    return pd.DataFrame(rows)


def summarize_subset(subset: pd.DataFrame, test_type: str, held_out: str) -> dict[str, object]:
    non_constant_columns = [
        column for column in FEATURE_COLUMNS if subset[column].nunique(dropna=False) > 1
    ]
    feature_columns = [
        column for column in non_constant_columns if column not in EXCLUDED_BY_MSA
    ]

    if len(feature_columns) < 2:
        return {
            "test_type": test_type,
            "held_out": held_out,
            "observations": len(subset),
            "features_used": len(feature_columns),
            "kmo_overall": float("nan"),
            "min_msa": float("nan"),
            "low_msa_count": 0,
            "selected_factors": 0,
            "explained_variance_selected": float("nan"),
        }

    matrix = subset[feature_columns].astype(float)
    correlation = matrix.corr().to_numpy()
    kmo_overall = calculate_kmo(correlation)
    msa = build_msa_frame(correlation, feature_columns)
    normalized = StandardScaler().fit_transform(matrix)
    pca = PCA()
    pca.fit(normalized)
    eigenvalues = pca.explained_variance_
    selected_factors = choose_factor_count(eigenvalues)
    explained_variance_selected = float(
        pca.explained_variance_ratio_[:selected_factors].sum()
    )

    return {
        "test_type": test_type,
        "held_out": held_out,
        "observations": len(subset),
        "features_used": len(feature_columns),
        "kmo_overall": kmo_overall,
        "min_msa": float(msa["msa"].min()),
        "low_msa_count": int((msa["msa"] < 0.5).sum()),
        "selected_factors": selected_factors,
        "explained_variance_selected": explained_variance_selected,
    }


def build_diagnostics(
    correlation: np.ndarray,
    n_observations: int,
    feature_count: int,
    dropped_constant_columns: list[str],
    dropped_msa_columns: list[str],
) -> pd.DataFrame:
    kmo_overall = calculate_kmo(correlation)
    bartlett_chi_square, bartlett_df, bartlett_p_value = calculate_bartlett(
        correlation,
        n_observations,
        feature_count,
    )

    return pd.DataFrame(
        [
            {
                "observations": n_observations,
                "features_used": feature_count,
                "dropped_constant_features": ";".join(dropped_constant_columns),
                "dropped_msa_features": ";".join(dropped_msa_columns),
                "kmo_overall": kmo_overall,
                "bartlett_chi_square": bartlett_chi_square,
                "bartlett_df": bartlett_df,
                "bartlett_p_value": bartlett_p_value,
            }
        ]
    )


def calculate_kmo(correlation: np.ndarray) -> float:
    squared_correlation, squared_partial = squared_correlation_parts(correlation)
    denominator = squared_correlation.sum() + squared_partial.sum()
    if denominator == 0:
        return float("nan")

    return float(squared_correlation.sum() / denominator)


def build_msa_frame(correlation: np.ndarray, feature_columns: list[str]) -> pd.DataFrame:
    squared_correlation, squared_partial = squared_correlation_parts(correlation)
    numerator = squared_correlation.sum(axis=0)
    denominator = numerator + squared_partial.sum(axis=0)
    msa = np.divide(
        numerator,
        denominator,
        out=np.full_like(numerator, np.nan, dtype=float),
        where=denominator != 0,
    )

    return pd.DataFrame(
        {
            "feature": feature_columns,
            "msa": msa,
        }
    ).sort_values("msa")


def squared_correlation_parts(correlation: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    inverse_correlation = np.linalg.pinv(correlation)
    diagonal = np.diag(inverse_correlation)
    scale = np.sqrt(np.outer(diagonal, diagonal))
    partial_correlation = -inverse_correlation / scale
    np.fill_diagonal(partial_correlation, 0)

    off_diagonal_correlation = correlation.copy()
    np.fill_diagonal(off_diagonal_correlation, 0)

    return np.square(off_diagonal_correlation), np.square(partial_correlation)


def calculate_bartlett(
    correlation: np.ndarray,
    n_observations: int,
    feature_count: int,
) -> tuple[float, int, float]:
    determinant = max(float(np.linalg.det(correlation)), np.finfo(float).eps)
    degrees_of_freedom = int(feature_count * (feature_count - 1) / 2)
    chi_square = -(
        n_observations - 1 - (2 * feature_count + 5) / 6
    ) * np.log(determinant)
    p_value = float(chi2.sf(chi_square, degrees_of_freedom))

    return float(chi_square), degrees_of_freedom, p_value


def varimax(phi: np.ndarray, gamma: float = 1.0, q: int = 20, tol: float = 1e-6) -> np.ndarray:
    p, k = phi.shape
    rotation = np.eye(k)
    previous = 0.0

    for _ in range(q):
        rotated = phi @ rotation
        u, singular_values, vh = np.linalg.svd(
            phi.T
            @ (
                rotated**3
                - (gamma / p)
                * rotated
                @ np.diag(np.diag(rotated.T @ rotated))
            )
        )
        rotation = u @ vh
        current = singular_values.sum()
        if previous != 0 and current / previous < 1 + tol:
            break
        previous = current

    return phi @ rotation


if __name__ == "__main__":
    main()
