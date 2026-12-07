"""Choose and export the demand forecaster.

python training/train.py   (run from the repo root)

Every candidate is scored the way the app uses it: at each cutoff month it only
sees earlier months, then forecasts the next 1 to 6 months, feeding its own
predictions back in. The method with the lowest error across all cutoffs ships.

Writes server/model/model.json (the chosen method), server/model/metrics.json
(the scores) and server/model/parity.json (a fixture for the Go tests).
"""
import json
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.ensemble import GradientBoostingRegressor, RandomForestRegressor

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data" / "prescriptions.csv"
OUT = ROOT / "server" / "model"
HORIZON = 6
N_CUTOFFS = 10
WET_MONTHS = {4, 5, 10, 11, 12}  # what the records show: most rows in these months are tagged Wet
SHRINK = 40  # pulls season factors toward 1; a season seen in few months barely moves the forecast
TIE = 0.01  # methods within 1% of the best error count as a tie


def monthly_totals(rows: pd.DataFrame) -> pd.DataFrame:
    """Packets dispensed per medicine per calendar month, with empty months as 0."""
    rows = rows.assign(Date=pd.to_datetime(rows["Date"], format="%m/%d/%Y"))
    m = rows.groupby([pd.Grouper(key="Date", freq="MS"), "Medicine"])["Quantity(Packets)"].sum().unstack(fill_value=0)
    m = m.reindex(pd.date_range(m.index.min(), m.index.max(), freq="MS"), fill_value=0)
    return m.stack().rename("qty").reset_index().rename(columns={"level_0": "month_start"})


def month_back(month: int, back: int) -> int:
    return (month - 1 - back) % 12 + 1


# ---- rule methods: average of chosen past months, optionally season-adjusted ----

def season_factors(m: pd.DataFrame, before, since) -> dict[str, float]:
    """Demand in wet and dry months relative to each medicine's own average, shrunk toward 1."""
    r = m[(m.month_start >= since) & (m.month_start < before)].copy()
    r = r[r.groupby("Medicine").qty.transform("mean") > 0]
    r["rel"] = r.qty / r.groupby("Medicine").qty.transform("mean")
    r["wet"] = r.month_start.dt.month.isin(WET_MONTHS)
    g = r.groupby("wet").rel.agg(["sum", "count"])
    return {str(bool(k)).lower(): float((row["sum"] + SHRINK) / (row["count"] + SHRINK)) for k, row in g.iterrows()}


def rule_predict(spec: dict, history: list[float], month: int, wet: bool | None = None) -> float:
    """Must match ruleModel in server/forecast.go."""
    base = float(np.mean([history[-lag] for lag in spec["lags"]]))
    f = spec.get("season_factors")
    if f:
        wet = (month in WET_MONTHS) if wet is None else wet
        past = np.mean([f[str(month_back(month, lag) in WET_MONTHS).lower()] for lag in spec["lags"]])
        base *= f[str(wet).lower()] / past
    return max(0.0, base)


# ---- tree methods: kept as candidates so real data can pick them ----

def tree_features(history: list[float], month: int, med_idx: int, n_meds: int, wet: bool | None = None) -> list[float]:
    """Must match treeModel.row in server/forecast.go."""
    lag1, lag2, lag3 = history[-1], history[-2], history[-3]
    lag12 = history[-12] if len(history) >= 12 else float(np.mean(history))
    wet = (month in WET_MONTHS) if wet is None else wet
    onehot = [0.0] * n_meds
    onehot[med_idx] = 1.0
    return [float(month), float(wet), lag1, lag2, lag3, lag12, (lag1 + lag2 + lag3) / 3, *onehot]


def tree_xy(series: dict, meds: list[str], before):
    X, y = [], []
    for i, med in enumerate(meds):
        q, d = series[med]
        for t in range(3, len(q)):
            if d[t] < before:
                X.append(tree_features(q[:t], d[t].month, i, len(meds)))
                y.append(q[t])
    return np.array(X), np.array(y)


def export_trees(model) -> dict:
    ests = model.estimators_ if isinstance(model, RandomForestRegressor) else [e[0] for e in model.estimators_]
    trees = [{"left": e.tree_.children_left.tolist(), "right": e.tree_.children_right.tolist(),
              "feature": e.tree_.feature.tolist(), "threshold": e.tree_.threshold.tolist(),
              "value": e.tree_.value[:, 0, 0].tolist()} for e in ests]
    forest = isinstance(model, RandomForestRegressor)
    return {"kind": "trees", "combine": "mean" if forest else "sum",
            "base": 0.0 if forest else float(model.init_.constant_[0][0]),
            "scale": 1.0 if forest else float(model.learning_rate), "trees": trees}


def tree_predict_exported(spec: dict, x: list[float]) -> float:
    """Pure-Python twin of the Go tree walker. sklearn compares float32 inputs, so we do too."""
    total = 0.0
    for t in spec["trees"]:
        n = 0
        while t["left"][n] != -1:
            n = t["left"][n] if np.float32(x[t["feature"][n]]) <= t["threshold"][n] else t["right"][n]
        total += t["value"][n]
    return total / len(spec["trees"]) if spec["combine"] == "mean" else spec["base"] + spec["scale"] * total


# ---- candidates and backtest ----

def candidates(m, series, meds, before):
    """Each candidate: (name, uses season, spec or fitted model, predict(history, month, med_idx))."""
    rules = [
        ("Last month", False, {"kind": "rule", "lags": [1]}),
        ("3-month average", False, {"kind": "rule", "lags": [1, 2, 3]}),
        ("Two months ago", False, {"kind": "rule", "lags": [2]}),
        ("Two-month cycle", False, {"kind": "rule", "lags": [2, 4]}),
        ("Two-month cycle, season-adjusted", True,
         {"kind": "rule", "lags": [2, 4], "season_factors": season_factors(m, before, m.month_start.min())}),
    ]
    out = [(name, s, spec, lambda h, mo, i, spec=spec: rule_predict(spec, h, mo)) for name, s, spec in rules]
    X, y = tree_xy(series, meds, before)
    for name, model in [
        ("Random forest", RandomForestRegressor(n_estimators=200, min_samples_leaf=3, random_state=0)),
        ("Gradient boosting", GradientBoostingRegressor(n_estimators=200, max_depth=3, learning_rate=0.05, random_state=0)),
    ]:
        model.fit(X, y)
        out.append((name, True, model,
                    lambda h, mo, i, model=model: max(0.0, float(model.predict([tree_features(h, mo, i, len(meds))])[0]))))
    return out


def main():
    m = monthly_totals(pd.read_csv(DATA))
    meds = sorted(m.Medicine.unique())
    series = {}
    for med in meds:
        s = m[m.Medicine == med].sort_values("month_start")
        series[med] = (s.qty.astype(float).tolist(), s.month_start.tolist())
    months = sorted(m.month_start.unique())
    cutoffs = months[-N_CUTOFFS:]

    errors = []  # (method, horizon, abs error)
    for cut in cutoffs:
        for name, _, _, predict in candidates(m, series, meds, cut):
            for i, med in enumerate(meds):
                q, d = series[med]
                t0 = d.index(cut)
                h = q[:t0]
                for k in range(HORIZON):
                    if t0 + k >= len(q):
                        break
                    p = predict(h, d[t0 + k].month, i)
                    h = h + [p]
                    errors.append((name, k + 1, abs(p - q[t0 + k])))
    e = pd.DataFrame(errors, columns=["method", "horizon", "err"])
    overall = e.groupby("method").err.mean().sort_values()

    final = {n: (s, spec) for n, s, spec, _ in candidates(m, series, meds, pd.Timestamp.max)}
    best = overall.iloc[0]
    tied = [n for n in overall.index if overall[n] <= best * (1 + TIE)]
    chosen = next((n for n in tied if final[n][0]), tied[0])  # a tie goes to a method that uses season

    spec = final[chosen][1]
    spec = dict(spec) if isinstance(spec, dict) else export_trees(spec)
    spec |= {"name": chosen, "medicines": meds, "wet_months": sorted(WET_MONTHS), "horizon": HORIZON,
             "inputs": spec["lags"] if spec["kind"] == "rule" else [1, 2, 3, 12]}

    # fixture for server/app_test.go: the Go code must reproduce these exactly
    rng = np.random.default_rng(0)
    parity = []
    for _ in range(40):
        hist = [float(v) for v in rng.integers(0, 60, size=14)]
        month, med = int(rng.integers(1, 13)), int(rng.integers(0, len(meds)))
        y = rule_predict(spec, hist, month) if spec["kind"] == "rule" else \
            max(0.0, tree_predict_exported(spec, tree_features(hist, month, med, len(meds))))
        parity.append({"history": hist, "month": month, "medicine": meds[med], "packets": y})

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "forest.json").unlink(missing_ok=True)
    (OUT / "model.json").write_text(json.dumps(spec, separators=(",", ":")))
    (OUT / "parity.json").write_text(json.dumps(parity))
    by_h = e.pivot_table(index="method", columns="horizon", values="err")
    metrics = {
        "chosen": chosen,
        "uses_season": bool(final[chosen][0]),
        "cutoffs": f"{pd.Timestamp(cutoffs[0]):%b %Y} to {pd.Timestamp(cutoffs[-1]):%b %Y}",
        "n_cutoffs": len(cutoffs),
        "horizon": HORIZON,
        "forecasts_scored": int((e.method == chosen).sum()),
        "data_range": f"{m.month_start.min():%b %Y} to {m.month_start.max():%b %Y}",
        "mean_monthly_packets": round(float(m[m.month_start >= cutoffs[0]].qty.mean()), 1),
        "mae": {k: round(float(v), 2) for k, v in overall.items()},
        "mae_by_horizon": {k: [round(float(v), 2) for v in by_h.loc[k]] for k in overall.index},
        "season_factors": spec.get("season_factors"),
        "inputs": spec["inputs"],
        "wet_months": sorted(WET_MONTHS),
    }
    (OUT / "metrics.json").write_text(json.dumps(metrics, indent=2))
    print(json.dumps({k: metrics[k] for k in ("chosen", "cutoffs", "mae", "season_factors")}, indent=2))


if __name__ == "__main__":
    main()
