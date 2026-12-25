"""Creates reference.json with SciPy, for comparison with src/stats.

"npm run reference" runs this with the SciPy that ships with the app.
With SciPy 1.16 or later installed, this also works:
    python tests/reference/generate.py tests/reference/reference.json
"""

import json
import sys

import numpy as np
import scipy
from scipy import stats
from scipy.stats import contingency

rng = np.random.default_rng(20251225)
out = {"versions": {"scipy": scipy.__version__}}

ts = [0.0, 0.01, 0.5, 1.96, 5.0, 40.0]
dfs = [1, 2.5, 7, 30, 199.7, 5000, 1e6]
out["t"] = [[t, d, 2 * stats.t.sf(t, d)] for t in ts for d in dfs]
out["tCritical"] = [[p, d, stats.t.isf(p, d)] for p in [0.25, 0.05, 0.025, 0.0005] for d in dfs]
out["f"] = [
    [f, a, b, stats.f.sf(f, a, b)] for f in [1e-6, 0.3, 1.0, 3.2, 25.0] for a in [1, 3, 40] for b in [1.7, 12, 300, 1e5]
]
out["chi2"] = [
    [x, d, stats.chi2.sf(x, d)] for x in [1e-9, 0.4, 3.84, 30.0, 400.0] for d in [1, 2, 5, 24, 350, 1e4]
]
out["normal"] = [[z, stats.norm.sf(z)] for z in [-6.0, -1.0, 0.0, 0.3, 1.96, 8.0, 30.0]]
out["normalCritical"] = [[p, stats.norm.isf(p)] for p in [0.4, 0.1, 0.025, 1e-6]]

pairs = {
    "normal": (rng.normal(10, 2, 60), rng.normal(11, 4, 45)),
    "ties": (rng.integers(0, 6, 80).astype(float), rng.integers(1, 8, 70).astype(float)),
    "tiny": (np.array([1.2, 3.4, 2.2, 5.9]), np.array([4.4, 6.1, 7.3, 5.0, 9.9])),
    "skewed": (rng.lognormal(0, 1.2, 90), rng.lognormal(0.4, 1.2, 110)),
    "shifted": (1e9 + rng.normal(0, 1, 40), 1e9 + 0.5 + rng.normal(0, 1, 40)),
    "minute": (1e-9 * rng.normal(1, 0.3, 30), 1e-9 * rng.normal(1.2, 0.3, 30)),
}
out["twoGroups"] = {}
for name, (x, y) in pairs.items():
    welch = stats.ttest_ind(x, y, equal_var=False)
    ci = welch.confidence_interval()
    small = len(x) <= 20 and len(y) <= 20
    mw = stats.mannwhitneyu(x, y, method="exact" if small else "asymptotic")
    one = stats.ttest_1samp(x, np.median(y))
    out["twoGroups"][name] = {
        "x": x.tolist(), "y": y.tolist(), "reference": float(np.median(y)),
        "welch": [welch.statistic, welch.df, welch.pvalue, ci.low, ci.high],
        "mannWhitney": [mw.statistic, mw.pvalue],
        "oneSample": [one.statistic, one.pvalue],
        "brownForsythe": list(stats.levene(x, y, center="median")),
        "describe": [np.mean(x), np.var(x, ddof=1), stats.skew(x, bias=False), stats.kurtosis(x, bias=False),
                     *np.quantile(x, [0.25, 0.5, 0.75])],
        "normality": list(stats.normaltest(x)) if len(x) >= 20 else None,
    }

base = rng.normal(0, 1, 120)
related = {
    "linear": (base, 0.6 * base + rng.normal(0, 1, 120)),
    "ties": (np.round(base), np.round(base + rng.normal(0, 1, 120))),
    "curved": (base, np.exp(base) + rng.normal(0, 0.1, 120)),
    "unrelated": (base, rng.normal(0, 1, 120)),
    "tiny": (np.array([1.0, 2, 3, 4, 5, 6]), np.array([2.0, 1, 4, 3, 7, 5])),
}
out["paired"] = {}
for name, (x, y) in related.items():
    r = stats.pearsonr(x, y)
    ci = r.confidence_interval()
    line = stats.linregress(x, y)
    d = x - y
    exact = len(set(np.abs(d))) == len(d) and not (d == 0).any() and len(d) <= 50
    w = stats.wilcoxon(x, y, method="exact" if exact else "asymptotic")
    t = stats.ttest_rel(x, y)
    out["paired"][name] = {
        "x": x.tolist(), "y": y.tolist(),
        "pearson": [r.statistic, r.pvalue, ci.low, ci.high],
        "spearman": list(stats.spearmanr(x, y)),
        "kendall": list(stats.kendalltau(x, y, method="asymptotic")),
        "wilcoxon": [w.statistic, w.pvalue],
        "pairedT": [t.statistic, t.pvalue],
        "line": [line.slope, line.intercept, line.rvalue**2, line.stderr],
    }

groups = {
    "different": [rng.normal(m, s, n) for m, s, n in [(5, 1, 30), (6, 3, 40), (5.5, 2, 12)]],
    "ties": [rng.integers(0, 5, n).astype(float) for n in [25, 30, 35, 20]],
    "same": [rng.exponential(2, n) for n in [50, 50, 50]],
}
out["groups"] = {}
for name, g in groups.items():
    out["groups"][name] = {
        "groups": [x.tolist() for x in g],
        "anova": list(stats.f_oneway(*g)),
        "welch": list(stats.f_oneway(*g, equal_var=False)),
        "kruskal": list(stats.kruskal(*g)),
        "brownForsythe": list(stats.levene(*g, center="median")),
    }

tables = [[[12, 5], [8, 20]], [[30, 14, 6], [10, 25, 21], [9, 9, 30]], [[2, 1, 4], [3, 6, 1]], [[900, 850], [1000, 1150]]]
out["tables"] = []
for table in tables:
    c = stats.chi2_contingency(table, correction=False)
    out["tables"].append({"table": table, "chi2": [c.statistic, c.dof, c.pvalue],
                          "v": contingency.association(table, method="cramer", correction=False)})
out["fisher"] = [[t, float(stats.fisher_exact(t).pvalue)] for t in ([[12, 5], [8, 20]], [[1, 9], [11, 3]], [[0, 7], [6, 4]], [[300, 250], [280, 310]])]

out["oneProportion"] = []
for k, n, p in [(7, 20, 0.5), (0, 12, 0.1), (55, 100, 0.4), (480, 1000, 0.5)]:
    b = stats.binomtest(k, n, p)
    ci = b.proportion_ci(method="wilson")
    out["oneProportion"].append([k, n, p, b.pvalue, ci.low, ci.high])
out["twoProportions"] = []
for a, n, b, m in [(30, 80, 45, 90), (3, 40, 9, 35), (500, 1000, 460, 1000)]:
    c = stats.chi2_contingency([[a, n - a], [b, m - b]], correction=False)
    out["twoProportions"].append([a, n, b, m, c.statistic, c.pvalue])

ps = [0.001, 0.008, 0.039, 0.041, 0.042, 0.06, 0.074, 0.205, 0.212, 0.216, 0.222, 0.251, 0.6, 1.0, 0.041]
out["multiple"] = {"p": ps, "bh": stats.false_discovery_control(ps).tolist()}


def plain(value):
    if isinstance(value, dict):
        return {k: plain(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [plain(v) for v in value]
    return value.item() if isinstance(value, np.generic) else value


# Linear regression from the textbook matrix formulas, including large and badly scaled predictors.
rng = np.random.default_rng(11)
x = np.column_stack([rng.normal(1e6, 3.0, 40), rng.normal(0, 1e-3, 40), rng.integers(0, 2, 40).astype(float)])
y = 5 + 0.7 * (x[:, 0] - 1e6) + 900 * x[:, 1] - 2 * x[:, 2] + rng.normal(0, 1.5, 40)
centre = x.mean(axis=0)
design = np.column_stack([np.ones(40), x - centre])
beta, *_ = np.linalg.lstsq(design, y, rcond=None)
residual = y - design @ beta
mse = residual @ residual / 36
se = np.sqrt(np.diag(mse * np.linalg.inv(design.T @ design)))
hat = np.diag(design @ np.linalg.inv(design.T @ design) @ design.T)
r2 = 1 - residual @ residual / ((y - y.mean()) @ (y - y.mean()))
aux, *_ = np.linalg.lstsq(design, residual**2, rcond=None)
sq = residual**2
bp = 40 * (1 - ((sq - design @ aux) @ (sq - design @ aux)) / ((sq - sq.mean()) @ (sq - sq.mean())))
out["regression"] = {
    "x": x.T.tolist(), "y": y.tolist(), "slopes": beta[1:].tolist(), "se": se[1:].tolist(),
    "p": (2 * stats.t.sf(np.abs(beta / se), 36))[1:].tolist(), "r2": r2,
    "fP": stats.f.sf(r2 / 3 / ((1 - r2) / 36), 3, 36), "cooks": (residual**2 * hat / (4 * mse * (1 - hat) ** 2)).tolist(),
    "vif": np.diag(np.linalg.inv(np.corrcoef(x.T))).tolist(), "bp": [bp, stats.chi2.sf(bp, 3)],
    "quantiles": [[q, stats.norm.ppf(q)] for q in [0.001, 0.02, 0.3, 0.5, 0.9, 0.99]],
}

with open(sys.argv[1], "w", encoding="utf-8", newline="\n") as file:
    json.dump(plain(out), file)
