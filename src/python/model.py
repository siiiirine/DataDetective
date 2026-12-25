"""Trains, compares and explains models. Everything learned from data is learned from training rows only."""

import json
import time
import warnings

import numpy as np
from sklearn.base import BaseEstimator, TransformerMixin
from sklearn.calibration import CalibratedClassifierCV
from sklearn.dummy import DummyClassifier, DummyRegressor
from sklearn.ensemble import RandomForestClassifier, RandomForestRegressor
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.feature_selection import RFE, mutual_info_classif, mutual_info_regression
from sklearn.linear_model import Lasso, LinearRegression, LogisticRegression, Ridge
from sklearn.metrics import (
    accuracy_score, average_precision_score, balanced_accuracy_score, confusion_matrix, f1_score, mean_absolute_error,
    mean_squared_error, precision_recall_curve, precision_score, r2_score, recall_score, roc_auc_score, roc_curve,
)
from sklearn.model_selection import (
    GridSearchCV, GroupKFold, GroupShuffleSplit, KFold, StratifiedGroupKFold, StratifiedKFold, TimeSeriesSplit, train_test_split,
)
from sklearn.naive_bayes import GaussianNB
from sklearn.neighbors import KNeighborsClassifier, KNeighborsRegressor
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import PowerTransformer
from sklearn.svm import SVC
from sklearn.tree import DecisionTreeClassifier, DecisionTreeRegressor

warnings.filterwarnings("ignore")

TEXTS = {}
RUN = {}
MOST_LABELS = 30
MOST_WORDS = 30


class Refused(Exception):
    """A problem to show to the person, in plain words."""


# --- Preparing features ----------------------------------------------------


class Prepare(TransformerMixin, BaseEstimator):
    """Turns the table into numbers. fit() is only ever given training rows."""

    def __init__(self, columns, combine="none", select="none", keep=20, task="regression", seed=1):
        self.columns = columns
        self.combine = combine
        self.select = select
        self.keep = keep
        self.task = task
        self.seed = seed

    def fit(self, X, y=None):
        self.learned_ = [self._learn(spec, X[:, i], len(X)) for i, spec in enumerate(self.columns)]
        blocks, names, origins, numeric = self._blocks(X)
        Z = np.hstack(blocks)
        self.centre_ = Z.mean(axis=0)
        spread = Z.std(axis=0)
        self.spread_ = np.where(spread > 1e-12, spread, 1.0)
        Z = (Z - self.centre_) / self.spread_
        self.numeric_ = np.flatnonzero(numeric)
        if self.combine != "none" and len(self.numeric_) > 15:
            raise Refused("Combining features is limited to 15 number columns.")
        Z, names, origins = self._combined(Z, names, origins)
        self.mask_ = self._chosen(Z, spread, y)
        self.names_ = [n for n, m in zip(names, self.mask_) if m]
        self.origins_ = [o for o, m in zip(origins, self.mask_) if m]
        return self

    def transform(self, X):
        Z = (np.hstack(self._blocks(X)[0]) - self.centre_) / self.spread_
        return self._combined(Z, None, None)[0][:, self.mask_]

    def _learn(self, spec, v, rows):
        known = v[~np.isnan(v)]
        s = {}
        if spec["kind"] == "number" or spec["kind"] == "date":
            if spec["cap"] and len(known):
                q1, q3 = np.quantile(known, [0.25, 0.75])
                if q3 > q1:
                    s["low"], s["high"] = q1 - spec["cap"] * (q3 - q1), q3 + spec["cap"] * (q3 - q1)
                    known = np.clip(known, s["low"], s["high"])
            if len(known) == 0:
                s["fill"] = 0.0
            elif spec["fill"] == "mean":
                s["fill"] = known.mean()
            elif spec["fill"] == "mode":
                values, counts = np.unique(known, return_counts=True)
                s["fill"] = values[counts.argmax()]
            else:
                s["fill"] = np.median(known)
            s["gaps"] = bool(np.isnan(v).any())
            filled = np.where(np.isnan(v), s["fill"], v)
            if "low" in s:
                filled = np.clip(filled, s["low"], s["high"])
            if spec["treatment"] == "power" and filled.std() > 0:
                s["power"] = PowerTransformer(standardize=True).fit(filled.reshape(-1, 1))
            if spec["treatment"] == "bins":
                s["edges"] = np.unique(np.quantile(filled, [0.2, 0.4, 0.6, 0.8]))
        elif spec["kind"] == "category":
            codes, counts = np.unique(known.astype(int), return_counts=True)
            order = np.argsort(-counts, kind="stable")[:MOST_LABELS]
            s["codes"] = np.sort(codes[order])
            s["gaps"] = bool(np.isnan(v).any())
        else:
            texts = [TEXTS[spec["name"]][int(i)] for i in v]
            try:
                s["words"] = TfidfVectorizer(max_features=MOST_WORDS, min_df=2, sublinear_tf=True).fit(texts)
            except ValueError:
                s["words"] = None
        return s

    def _blocks(self, X):
        blocks, names, origins, numeric = [], [], [], []

        def add(values, labels, column, is_number=False):
            blocks.append(np.asarray(values, float).reshape(len(X), -1))
            names.extend(labels)
            origins.extend([column] * len(labels))
            numeric.extend([is_number] * len(labels))

        for i, (spec, s) in enumerate(zip(self.columns, self.learned_)):
            v, name = X[:, i], spec["name"]
            if spec["kind"] in ("number", "date"):
                x = np.where(np.isnan(v), s["fill"], v)
                if "low" in s:
                    x = np.clip(x, s["low"], s["high"])
                if spec["kind"] == "date":
                    days = np.floor(x).astype("datetime64[D]")
                    month = days.astype("datetime64[M]").astype(int) % 12
                    turn = 2 * np.pi * (days - days.astype("datetime64[Y]")).astype(int) / 365.25
                    add(np.column_stack([x / 365.25, month + 1, (days.astype(int) + 3) % 7, np.sin(turn), np.cos(turn)]),
                        [f"{name}: time", f"{name}: month", f"{name}: weekday", f"{name}: season (sine)", f"{name}: season (cosine)"], i)
                elif "edges" in s:
                    b = np.searchsorted(s["edges"], x, side="right")
                    add(np.eye(len(s["edges"]) + 1)[b], [f"{name}: range {k + 1}" for k in range(len(s["edges"]) + 1)], i)
                else:
                    add(s["power"].transform(x.reshape(-1, 1)) if "power" in s else x, [name], i, True)
                if s["gaps"]:
                    add(np.isnan(v), [f"{name}: missing"], i)
            elif spec["kind"] == "category":
                if spec["treatment"] == "ordered":
                    x = np.where(np.isnan(v), -1, v)
                    add(x, [f"{name}: order"], i, True)
                else:
                    add(v[:, None] == s["codes"][None, :], [f"{name} = {spec['labels'][c]}" for c in s["codes"]], i)
                if s["gaps"]:
                    add(np.isnan(v), [f"{name}: missing"], i)
            else:
                texts = [TEXTS[name][int(k)] for k in v]
                add(np.array([[len(t), len(t.split())] for t in texts]), [f"{name}: length", f"{name}: words"], i)
                if s["words"] is not None:
                    add(s["words"].transform(texts).toarray(), [f"{name}: “{w}”" for w in s["words"].get_feature_names_out()], i)
        return blocks, names, origins, np.array(numeric)

    def _combined(self, Z, names, origins):
        if self.combine == "none" or len(self.numeric_) == 0:
            return Z, names, origins
        extra, k = [], self.numeric_
        for a in range(len(k)):
            for b in range(a if self.combine == "squares" else a + 1, len(k)):
                extra.append(Z[:, k[a]] * Z[:, k[b]])
                if names is not None:
                    names.append(f"{names[k[a]]} squared" if a == b else f"{names[k[a]]} × {names[k[b]]}")
                    origins.append(origins[k[a]])
        return (np.column_stack([Z, *extra]) if extra else Z), names, origins

    def _chosen(self, Z, spread, y):
        varies = Z.std(axis=0) > 1e-12
        index = np.flatnonzero(varies)
        if self.select == "none" or y is None or len(index) == 0:
            return varies if varies.any() else np.ones(Z.shape[1], bool)
        W = Z[:, index]
        if self.select == "variance":
            # A yes/no feature that is the same in 99% of rows. Rescaled numbers have no comparable variance.
            most = np.array([np.unique(c, return_counts=True)[1].max() for c in W.T]) / len(W)
            good = most < 0.99
        elif self.select == "correlation":
            r = np.abs(np.corrcoef(W, rowvar=False)) if W.shape[1] > 1 else np.zeros((1, 1))
            good = np.ones(W.shape[1], bool)
            for j in range(1, W.shape[1]):
                good[j] = not np.any(r[j, :j][good[:j]] > 0.95)
        elif self.select == "information":
            score = (mutual_info_classif if self.task == "classification" else mutual_info_regression)(W, y, random_state=self.seed)
            good = np.zeros(W.shape[1], bool)
            good[np.argsort(-score, kind="stable")[: self.keep]] = True
        else:
            judge = LogisticRegression(max_iter=300) if self.task == "classification" else Ridge()
            good = RFE(judge, n_features_to_select=min(self.keep, W.shape[1]), step=0.2).fit(W, y).support_
        if not good.any():
            good[0] = True
        mask = np.zeros(Z.shape[1], bool)
        mask[index[good]] = True
        return mask


# --- Models ----------------------------------------------------------------


class ScaledLasso(Lasso):
    """Penalty given as a share of the value that removes every feature, so that it does not depend on units."""

    def __init__(self, alpha=0.01, *, max_iter=5000):
        super().__init__(alpha=alpha, max_iter=max_iter)

    def fit(self, X, y):
        share, top = self.alpha, np.abs(X.T @ (y - y.mean())).max() / len(y)
        self.alpha = max(share * top, 1e-12)
        try:
            return super().fit(X, y)
        finally:
            self.alpha = share


def estimator(model, p, task, seed, balance):
    c = task == "classification"
    w = {"class_weight": "balanced"} if balance and c else {}
    depth = {"max_depth": int(p["max_depth"]) or None} if "max_depth" in p else {}
    leaf = {"min_samples_leaf": int(p["min_samples_leaf"])} if "min_samples_leaf" in p else {}
    if model == "baseline":
        return DummyClassifier(strategy="prior") if c else DummyRegressor()
    if model == "linear":
        return LinearRegression()
    if model == "ridge":
        return Ridge(alpha=p["alpha"])
    if model == "lasso":
        return ScaledLasso(alpha=p["alpha"])
    if model == "logistic":
        return LogisticRegression(C=p["C"], max_iter=2000, **w)
    if model == "tree":
        return (DecisionTreeClassifier if c else DecisionTreeRegressor)(random_state=seed, **depth, **leaf, **w)
    if model == "forest":
        return (RandomForestClassifier if c else RandomForestRegressor)(int(p["n_estimators"]), random_state=seed, **depth, **leaf, **w)
    if model == "boosting":
        import lightgbm

        kind = lightgbm.LGBMClassifier if c else lightgbm.LGBMRegressor
        return kind(n_estimators=int(p["n_estimators"]), learning_rate=p["learning_rate"], num_leaves=int(p["num_leaves"]), random_state=seed,
                    n_jobs=1, verbose=-1, deterministic=True, force_row_wise=True, importance_type="gain", **w)
    if model == "knn":
        return (KNeighborsClassifier if c else KNeighborsRegressor)(int(p["n_neighbors"]))
    if model == "svm":
        return CalibratedClassifierCV(SVC(C=p["C"], random_state=seed, **w), ensemble=False, cv=3)
    if model == "bayes":
        return GaussianNB()
    raise Refused(f"Unknown model {model}.")


GRIDS = {
    "ridge": ("alpha", [0.1, 1, 10, 100]), "lasso": ("alpha", [0.001, 0.01, 0.05, 0.2]), "logistic": ("C", [0.01, 0.1, 1, 10]),
    "tree": ("max_depth", [2, 4, 7, 12]), "forest": ("min_samples_leaf", [1, 3, 10]), "boosting": ("num_leaves", [4, 15, 31]),
    "knn": ("n_neighbors", [3, 7, 15, 40]), "svm": ("estimator__C", [0.3, 1, 5, 20]),
}


def pipeline(model, p):
    c = RUN["config"]
    prepare = Prepare(RUN["specs"], c["combine"], c["selection"]["method"], c["selection"]["keep"], c["task"], c["seed"])
    return Pipeline([("prepare", prepare), ("model", estimator(model, p, c["task"], c["seed"], c["balance"]))])


def fitted(model, p, rows):
    """Fits on the given rows. With tuning, the setting is chosen by a further split of those same rows."""
    c, y = RUN["config"], RUN["y"]
    pipe = pipeline(model, p)
    chosen = dict(p)
    if c["tune"] and model in GRIDS:
        key, values = GRIDS[model]
        values = [v for v in values if model != "knn" or v < len(rows) / 2]
        inner = splitter(rows, 3)
        search = GridSearchCV(pipe, {f"model__{key}": values}, cv=inner, scoring=judge)
        search.fit(RUN["X"][rows], y[rows])
        chosen[key.split("__")[-1]] = float(search.best_params_[f"model__{key}"])
        return search.best_estimator_, chosen
    return pipe.fit(RUN["X"][rows], y[rows]), chosen


def judge(model, X, y):
    """The metric the person chose, turned so that larger is better."""
    metric = RUN["config"]["metric"]
    return (-1 if metric in ("mae", "mse", "rmse") else 1) * score(y, output(model, X=X))[metric]


# --- Splits and scores -----------------------------------------------------


def splitter(rows, folds):
    """The same folds for every model, as positions within "rows"."""
    c, y, by = RUN["config"], RUN["y"][rows], RUN["by"]
    if c["split"] == "time":
        return list(TimeSeriesSplit(folds).split(rows))  # rows are already in time order
    if c["split"] == "group":
        kind = StratifiedGroupKFold(folds, shuffle=True, random_state=c["seed"]) if c["task"] == "classification" else GroupKFold(folds, shuffle=True, random_state=c["seed"])
        return list(kind.split(rows, y, by[rows]))
    kind = StratifiedKFold if c["task"] == "classification" else KFold
    return list(kind(folds, shuffle=True, random_state=c["seed"]).split(rows, y))


def outer_split():
    c, y, by, n = RUN["config"], RUN["y"], RUN["by"], len(RUN["y"])
    everything = np.arange(n)
    if c["split"] == "time":
        order = np.argsort(by, kind="stable")
        moments = by[order]
        cut = int(round(n * (1 - c["testShare"])))
        cut = int(np.searchsorted(moments, moments[min(cut, n - 1)], side="left")) or cut  # one moment is never on both sides
        return order[:cut], order[cut:]
    if c["split"] == "group":
        groups = len(np.unique(by))
        if groups < max(c["folds"] + 1, 3):
            raise Refused(f"Splitting by group needs more than {c['folds']} groups. There are {groups}.")
        train, test = next(GroupShuffleSplit(1, test_size=c["testShare"], random_state=c["seed"]).split(everything, y, by))
        return np.sort(train), np.sort(test)
    labels = y if c["task"] == "classification" else None
    train, test = train_test_split(everything, test_size=c["testShare"], random_state=c["seed"], stratify=labels)
    return np.sort(train), np.sort(test)


def probabilities(model, rows=None, X=None):
    """One column per label of the whole dataset, also when a fold lacked some."""
    given = model.predict_proba(RUN["X"][rows] if X is None else X)
    full = np.zeros((len(given), len(RUN["labels"])))
    full[:, model.classes_.astype(int)] = given
    return full


def output(model, rows=None, X=None):
    if RUN["config"]["task"] == "classification":
        return probabilities(model, rows, X)
    return model.predict(RUN["X"][rows] if X is None else X)


def score(y, out):
    if RUN["config"]["task"] == "regression":
        mse = mean_squared_error(y, out)
        return {"mae": mean_absolute_error(y, out), "mse": mse, "rmse": mse**0.5, "r2": r2_score(y, out) if len(y) > 1 and np.ptp(y) > 0 else np.nan}
    k, positive = len(RUN["labels"]), RUN["positive"]
    guess = decide(out)
    average = {"average": "binary", "pos_label": positive} if k == 2 else {"average": "macro", "labels": np.unique(y)}
    result = {
        "accuracy": accuracy_score(y, guess), "balanced": recall_score(y, guess, average="macro", labels=np.unique(y), zero_division=0),
        "precision": precision_score(y, guess, zero_division=0, **average), "recall": recall_score(y, guess, zero_division=0, **average),
        "f1": f1_score(y, guess, zero_division=0, **average), "rocAuc": np.nan, "prAuc": np.nan,
    }
    present = [positive] if k == 2 else list(np.unique(y))
    ranked = [(y == c, out[:, c]) for c in present if 0 < (y == c).sum() < len(y)]
    if ranked:
        result["rocAuc"] = np.mean([roc_auc_score(t, s) for t, s in ranked])
        result["prAuc"] = np.mean([average_precision_score(t, s) for t, s in ranked])
    return result


def decide(out):
    return out.argmax(axis=1)


def clean(value):
    """JSON has no NaN or infinity."""
    if isinstance(value, dict):
        return {k: clean(v) for k, v in value.items()}
    if isinstance(value, (list, tuple, np.ndarray)):
        return [clean(v) for v in value]
    if isinstance(value, np.generic):
        value = value.item()
    return None if isinstance(value, float) and not np.isfinite(value) else value


def together(parts):
    return {m: {"mean": float(np.nanmean([p[m] for p in parts])) if any(np.isfinite(p[m]) for p in parts) else None,
                "sd": float(np.nanstd([p[m] for p in parts], ddof=1)) if sum(np.isfinite(p[m]) for p in parts) > 1 else None} for m in parts[0]}


# --- Entry points ----------------------------------------------------------


def ready(key):
    """False after the program was restarted, for example by cancelling. The table must then be sent again."""
    return RUN.get("key") == key


def prepare(key, table, config):
    """Stores the table and splits it. Test rows are set aside here and only used by test()."""
    RUN.clear()
    TEXTS.clear()
    table = table.to_py() if hasattr(table, "to_py") else table
    c = json.loads(config)
    specs = json.loads(table["columns"])
    for spec, treatment in zip(specs, c["features"]):
        spec["treatment"] = treatment["treatment"]
    for name, texts in (table["texts"] or {}).items():
        TEXTS[name] = list(texts)
    X = np.array(table["values"], dtype=float).reshape(len(specs), -1).T
    labels = list(table["labels"])
    y = np.array(table["target"], dtype=float)
    if c["task"] == "classification":
        y = y.astype(int)
    RUN.update(config=c, specs=specs, X=X, y=y, labels=labels, by=None if table["by"] is None else np.array(table["by"], dtype=float), models={}, ids=np.array(table["ids"], dtype=int))
    RUN["positive"] = labels.index(c["positive"]) if c.get("positive") in labels else len(labels) - 1
    if len(y) < 10 * c["folds"] and c["folds"] > 2 or len(y) < 20:
        raise Refused(f"There are only {len(y)} usable rows. Use at least 20, and 10 for each fold.")
    if c["task"] == "classification":
        counts = np.bincount(y, minlength=len(labels))
        rare = int(counts.argmin())
        if c["split"] != "time" and counts[rare] < c["folds"] + 2:
            raise Refused(f'The label "{labels[rare]}" has only {counts[rare]} rows, too few for {c["folds"]} folds and a test set. Merge or remove rare labels.')
    elif np.ptp(y) == 0:
        raise Refused("The target has the same value in every row.")
    RUN["train"], RUN["test"] = outer_split()
    RUN["folds"] = splitter(RUN["train"], c["folds"])
    if c["task"] == "classification" and any(len(np.unique(y[RUN["train"][a]])) < 2 for a, _ in RUN["folds"]):
        raise Refused("One of the training folds contains a single label. Use fewer folds or another split.")
    RUN["key"] = key
    return sizes()


def sizes():
    return json.dumps({"train": len(RUN["train"]), "test": len(RUN["test"])})


def evaluate(model, parameters):
    """Cross-validates one model on the shared folds of the training rows."""
    p, train = json.loads(parameters), RUN["train"]
    task, y = RUN["config"]["task"], RUN["y"]
    if model == "svm" and len(train) > 5000:
        return json.dumps({"skipped": "This model takes too long beyond 5,000 training rows."})
    if model == "knn":
        p["n_neighbors"] = min(p["n_neighbors"], min(len(a) for a, _ in RUN["folds"]))
    inside, outside, times, chosen, kept = [], [], [], [], 0
    where, outputs = [], []
    for a, b in RUN["folds"]:
        fit_rows, check_rows = train[a], train[b]
        began = time.perf_counter()
        fit, used = fitted(model, p, fit_rows)
        times.append(1000 * (time.perf_counter() - began))
        chosen.append(used)
        out = output(fit, check_rows)
        inside.append(score(y[fit_rows], output(fit, fit_rows)))
        outside.append(score(y[check_rows], out))
        kept = len(fit["prepare"].names_)
        where.append(check_rows)
        outputs.append(out)
    where, out = np.concatenate(where), np.concatenate(outputs)
    result = {"validation": together(outside), "training": together(inside), "fitMs": float(np.mean(times)), "features": kept, "parameters": chosen[0] if RUN["config"]["tune"] else p}
    result["detail"] = details(where, out)
    RUN.setdefault("outputs", {})[model] = (where, out)
    return json.dumps(clean(result))


def thin(x, y, most=120):
    step = np.unique(np.linspace(0, len(x) - 1, most).astype(int))
    return [[float(x[i]), float(y[i])] for i in step]


def details(rows, out):
    y = RUN["y"][rows]
    if RUN["config"]["task"] == "regression":
        pick = np.random.default_rng(1).permutation(len(rows))[:1500]
        return {"pairs": [[float(y[i]), float(out[i])] for i in pick]}
    k = len(RUN["labels"])
    result = {"confusion": confusion_matrix(y, decide(out), labels=range(k)).tolist()}
    c = RUN["positive"]
    if k == 2:
        fpr, tpr, _ = roc_curve(y == c, out[:, c])
        precision, recall, _ = precision_recall_curve(y == c, out[:, c])
        result["roc"] = thin(fpr, tpr)
        result["pr"] = thin(recall[::-1], precision[::-1])
        result["share"] = float((y == c).mean())
    return result


def final(model, parameters):
    """The model fitted on all training rows, kept for explanations and predictions."""
    known = RUN["models"].get(model)
    if known is None:
        known = RUN["models"][model] = fitted(model, json.loads(parameters), RUN["train"])[0]
    return known


def shown(out):
    """The number that explanations are about: the prediction, or the probability of one label."""
    return out if out.ndim == 1 else out[:, RUN["focus"]]


def explain(model, parameters, focus):
    """Overall behaviour of a model. Uses training rows only, with importance measured on rows left out of the fit."""
    c, X, y, train = RUN["config"], RUN["X"], RUN["y"], RUN["train"]
    RUN["focus"] = RUN["positive"] if focus is None else int(focus)
    metric, rng = c["metric"], np.random.default_rng(c["seed"])
    sign = -1 if metric in ("mae", "mse", "rmse") else 1
    drops = np.zeros((len(RUN["specs"]), 0))
    for a, b in RUN["folds"][-3:]:
        fit = fitted(model, json.loads(parameters), train[a])[0]
        held = train[b][:2000] if c["split"] == "time" else rng.permutation(train[b])[:2000]
        base = score(y[held], output(fit, held))[metric]
        runs = np.zeros((len(RUN["specs"]), 3))
        for j in range(len(RUN["specs"])):
            for r in range(3):
                Z = X[held].copy()
                Z[:, j] = Z[rng.permutation(len(held)), j]
                runs[j, r] = sign * (base - score(y[held], output(fit, X=Z))[metric])
        drops = np.hstack([drops, runs])
    importance = [{"feature": s["name"], "drop": float(np.nanmean(d)), "sd": float(np.nanstd(d, ddof=1))} for s, d in zip(RUN["specs"], drops)]
    whole = final(model, parameters)
    inner, names = whole["model"], whole["prepare"].names_
    weights = getattr(inner, "feature_importances_", None)
    kind = "tree" if weights is not None else None
    if weights is None and getattr(inner, "coef_", None) is not None:
        coef = np.atleast_2d(inner.coef_)
        kind, weights = "weights", coef[0] if len(coef) == 1 else coef[RUN["focus"]]
        if len(coef) == 1 and len(RUN["labels"]) == 2 and RUN["focus"] == 0:
            weights = -weights
    inside = None
    if weights is not None:
        total = weights.sum() if kind == "tree" and weights.sum() > 0 else 1
        order = np.argsort(-np.abs(weights), kind="stable")[:15]
        inside = {"kind": kind, "items": [[names[i], float(weights[i] / total)] for i in order]}
    background = X[rng.permutation(train)[:300]]
    order = np.argsort([-i["drop"] for i in importance], kind="stable")[:8]
    dependence = [curve(whole, background, int(j)) for j in order]
    return json.dumps(clean({"metric": metric, "importance": importance, "inside": inside, "dependence": [d for d in dependence if d], "errors": errors(model, parameters)}))


def grid(j):
    spec, v = RUN["specs"][j], RUN["X"][RUN["train"], j]
    known = v[~np.isnan(v)]
    if len(known) == 0 or spec["kind"] == "text":
        return None
    if spec["kind"] == "category":
        codes, counts = np.unique(known, return_counts=True)
        return codes[np.sort(np.argsort(-counts, kind="stable")[:12])]
    values = np.unique(known)
    # The extreme 2% on each side hold too few rows to say anything about.
    return values if len(values) <= 25 else np.unique(np.linspace(*np.quantile(known, [0.02, 0.98]), 25))


def curve(model, background, j):
    """Average prediction when one column is set to each value in turn and the others stay as they are."""
    values = grid(j)
    if values is None:
        return None
    Z = np.repeat(background[None], len(values), axis=0)
    Z[:, :, j] = values[:, None]
    out = shown(output(model, X=Z.reshape(-1, Z.shape[2]))).reshape(len(values), -1).mean(axis=1)
    return {"feature": RUN["specs"][j]["name"], "values": values.tolist(), "average": out.tolist()}


def errors(model, parameters):
    """Where cross-validated predictions were wrong, using predictions made for rows left out of the fit."""
    if model not in RUN.get("outputs", {}):
        evaluate(model, parameters)
    rows, out = RUN["outputs"][model]
    y, task = RUN["y"][rows], RUN["config"]["task"]
    size = np.abs(y - out) if task == "regression" else 1 - out[np.arange(len(y)), y]
    wrong = size if task == "regression" else (decide(out) != y).astype(float)
    overall, segments = wrong.mean(), []
    for j, spec in enumerate(RUN["specs"]):
        v = RUN["X"][rows, j]
        if spec["kind"] == "category":
            parts = [(spec["labels"][int(c)], v == c) for c in np.unique(v[~np.isnan(v)])]
        elif spec["kind"] == "text":
            continue
        else:
            known = v[~np.isnan(v)]
            edges = np.unique(np.quantile(known, [0, 0.25, 0.5, 0.75, 1])) if len(known) else []
            parts = [([float(a), float(b)], (v >= a) & ((v < b) if k < len(edges) - 2 else (v <= b))) for k, (a, b) in enumerate(zip(edges[:-1], edges[1:]))]
        parts.append((None, np.isnan(v)))
        for name, inside in parts:
            n = int(inside.sum())
            if 20 <= n <= 0.9 * len(rows):
                segments.append({"feature": spec["name"], "value": name, "rows": n, "error": float(wrong[inside].mean())})
    segments.sort(key=lambda s: -(s["error"] - overall) * np.sqrt(s["rows"]))
    worst = np.argsort(-size, kind="stable")[:15]
    return {"overall": float(overall), "segments": [s for s in segments if s["error"] > overall][:8],
            "worst": [{"row": int(RUN["ids"][rows[i]]), "position": int(rows[i]), "actual": float(y[i]), "predicted": float(out[i]) if task == "regression" else int(out[i].argmax()),
                       "size": float(size[i])} for i in worst]}


def cells(values):
    """One row given by the person: numbers, days, codes, or None. Texts are added to the lookup table."""
    row = []
    for spec, value in zip(RUN["specs"], values):
        if value is None and spec["kind"] != "text":
            row.append(np.nan)
        elif spec["kind"] == "text":
            TEXTS[spec["name"]].append(value or "")
            row.append(len(TEXTS[spec["name"]]) - 1)
        else:
            row.append(float(value))
    return row


def row_values(position):
    X, out = RUN["X"][int(position)], []
    for spec, value in zip(RUN["specs"], X):
        out.append(TEXTS[spec["name"]][int(value)] if spec["kind"] == "text" else None if np.isnan(value) else float(value))
    return out


def row(position):
    return json.dumps(row_values(position))


def predict(model, parameters, focus, rows, orderings=60):
    """Predictions for given rows, with the part each column plays in them.

    The parts are Shapley values estimated from random orderings: starting from a random training row, columns are switched one
    at a time to the given values, and the change in the prediction is credited to the column. They add up to the difference
    between this prediction and the average one.
    """
    whole, c = final(model, parameters), RUN["config"]
    RUN["focus"] = RUN["positive"] if focus is None else int(focus)
    rng, results = np.random.default_rng(c["seed"]), []
    for values in json.loads(rows):
        x = np.array(cells(values))
        d = len(x)
        out = output(whole, X=x[None])
        starts = RUN["X"][rng.choice(RUN["train"], orderings)]
        paths = np.repeat(starts[:, None], d + 1, axis=1)
        orders = np.array([rng.permutation(d) for _ in range(orderings)])
        for k in range(orderings):
            for step, j in enumerate(orders[k]):
                paths[k, step + 1 :, j] = x[j]
        seen = shown(output(whole, X=paths.reshape(-1, d))).reshape(orderings, d + 1)
        change = np.zeros((orderings, d))
        np.put_along_axis(change, orders, np.diff(seen, axis=1), axis=1)
        results.append({
            "prediction": float(shown(out)[0]), "probabilities": out[0].tolist() if out.ndim == 2 else None, "average": float(seen[:, 0].mean()),
            "parts": [{"feature": s["name"], "value": float(m), "error": float(e)} for s, m, e in zip(RUN["specs"], change.mean(axis=0), change.std(axis=0, ddof=1) / orderings**0.5)],
        })
    return json.dumps(clean(results))


def sensitivity(model, parameters, focus, values):
    """How the prediction for one row changes when each column alone is varied over the values seen in training."""
    whole, x = final(model, parameters), np.array(cells(json.loads(values)))
    RUN["focus"] = RUN["positive"] if focus is None else int(focus)
    result = []
    for j, spec in enumerate(RUN["specs"]):
        steps = grid(j)
        if steps is None:
            continue
        Z = np.repeat(x[None], len(steps), axis=0)
        Z[:, j] = steps
        result.append({"feature": spec["name"], "values": steps.tolist(), "average": shown(output(whole, X=Z)).tolist()})
    return json.dumps(clean(result))


def inputs():
    """What a person may enter for each column, and the typical value to start from."""
    result = []
    for j, spec in enumerate(RUN["specs"]):
        v = RUN["X"][RUN["train"], j]
        known = v[~np.isnan(v)]
        if spec["kind"] == "text":
            result.append({"name": spec["name"], "kind": "text", "typical": "", "low": None, "high": None, "labels": []})
        elif len(known) == 0:
            result.append({"name": spec["name"], "kind": spec["kind"], "typical": None, "low": None, "high": None, "labels": spec["labels"]})
        else:
            values, counts = np.unique(known, return_counts=True)
            typical = values[counts.argmax()] if spec["kind"] == "category" else np.median(known)
            result.append({"name": spec["name"], "kind": spec["kind"], "typical": float(typical), "low": float(known.min()), "high": float(known.max()), "labels": spec["labels"]})
    return json.dumps(clean(result))


def test(model, parameters):
    """Judges the chosen model once on the rows set aside at the start, with a bootstrap interval."""
    whole, rows, y = final(model, parameters), RUN["test"], RUN["y"]
    out = output(whole, rows)
    value, rng = score(y[rows], out), np.random.default_rng(RUN["config"]["seed"])
    draws = [score(y[rows][pick], out[pick]) for pick in (rng.integers(0, len(rows), len(rows)) for _ in range(300))]
    result = {}
    for m, v in value.items():
        known = [d[m] for d in draws if np.isfinite(d[m])]
        result[m] = {"value": float(v), "low": float(np.quantile(known, 0.025)) if known else None, "high": float(np.quantile(known, 0.975)) if known else None}
    return json.dumps(clean({"scores": result, "detail": details(rows, out)}))


def features():
    """The first rows of the prepared table, as learned from the training rows."""
    p = Prepare(RUN["specs"], RUN["config"]["combine"], RUN["config"]["selection"]["method"], RUN["config"]["selection"]["keep"], RUN["config"]["task"], RUN["config"]["seed"])
    p.fit(RUN["X"][RUN["train"]], RUN["y"][RUN["train"]])
    head = RUN["train"][:8]
    return json.dumps(clean({"names": p.names_, "removed": int((~p.mask_).sum()), "rows": np.round(p.transform(RUN["X"][head]), 4).tolist(), "ids": RUN["ids"][head].tolist()}))


# --- Without a target ------------------------------------------------------


def groups(table, options):
    """Clusters, unusual rows, or a two-dimensional map."""
    from sklearn.cluster import DBSCAN, AgglomerativeClustering, KMeans
    from sklearn.decomposition import PCA
    from sklearn.ensemble import IsolationForest
    from sklearn.manifold import TSNE
    from sklearn.metrics import davies_bouldin_score, silhouette_score
    from sklearn.neighbors import LocalOutlierFactor, NearestNeighbors

    table = table.to_py() if hasattr(table, "to_py") else table
    o, specs = json.loads(options), json.loads(table["columns"])
    TEXTS.clear()
    for name, texts in (table["texts"] or {}).items():
        TEXTS[name] = list(texts)
    for spec in specs:
        spec["treatment"] = "auto"
    X = np.array(table["values"], dtype=float).reshape(len(specs), -1).T
    n, seed, method = len(X), o["seed"], o["method"]
    if n < 10:
        raise Refused(f"There are only {n} rows. Use at least 10.")
    slow = {"hierarchical": 5000, "tsne": 3000}.get(method)
    keep = np.arange(n) if not slow or n <= slow else np.sort(np.random.default_rng(seed).permutation(n)[:slow])
    p = Prepare(specs).fit(X[keep])
    Z = p.transform(X[keep])
    m = len(Z)
    result = {"rows": keep.tolist(), "features": p.names_}
    rng = np.random.default_rng(seed)
    judged = np.sort(rng.permutation(m)[:3000])

    def quality(labels):
        inside = judged[labels[judged] >= 0]
        k = len(np.unique(labels[inside]))
        if k < 2 or k >= len(inside):
            return {"silhouette": None, "daviesBouldin": None}
        return {"silhouette": silhouette_score(Z[inside], labels[inside]), "daviesBouldin": davies_bouldin_score(Z[inside], labels[inside])}

    labels = None
    if method in ("kmeans", "hierarchical"):
        make = (lambda k: KMeans(k, n_init=5, random_state=seed)) if method == "kmeans" else (lambda k: AgglomerativeClustering(k))
        if o["count"]:
            labels = make(min(o["count"], m - 1)).fit_predict(Z)
        else:
            tried = {k: make(k).fit_predict(Z) for k in range(2, min(9, m - 1))}
            scores = {k: quality(v)["silhouette"] for k, v in tried.items()}
            best = max(scores, key=lambda k: scores[k] if scores[k] is not None else -2)
            labels, result["tried"] = tried[best], [[k, s] for k, s in scores.items()]
    elif method == "dbscan":
        size = min(o["neighbours"], m - 1)
        distance = np.sort(NearestNeighbors(n_neighbors=size).fit(Z).kneighbors()[0][:, -1])
        radius = o["radius"] or float(np.quantile(distance, 0.9))
        labels, result["radius"] = DBSCAN(eps=max(radius, 1e-9), min_samples=size).fit_predict(Z), radius
    elif method in ("forest", "neighbours"):
        if method == "forest":
            unusual = -IsolationForest(n_estimators=200, random_state=seed).fit(Z).score_samples(Z)
        else:
            lof = LocalOutlierFactor(n_neighbors=min(20, m - 1)).fit(Z)
            unusual = -lof.negative_outlier_factor_
        top = np.argsort(-unusual, kind="stable")[: max(1, int(np.ceil(o["share"] * m)))]
        labels = np.zeros(m, int)
        labels[top] = 1
        # Which features are furthest from the typical value, in standard deviations.
        result["unusual"] = [{"position": int(keep[i]), "score": float(unusual[i]), "why": [[p.names_[j], float(Z[i, j])] for j in np.argsort(-np.abs(Z[i]))[:3]]} for i in top[:50]]
        result["scores"] = np.sort(unusual)[::-1][:: max(1, m // 300)].tolist()

    if labels is not None and method not in ("forest", "neighbours"):
        # Largest first, so that names do not depend on the order the method found them in.
        names, counts = np.unique(labels[labels >= 0], return_counts=True)
        rank = {int(c): i for i, c in enumerate(names[np.argsort(-counts, kind="stable")])}
        labels = np.array([rank.get(int(c), -1) for c in labels])
        result["quality"] = quality(labels)
        profile = []
        for c in sorted(set(labels.tolist())):
            inside = labels == c
            centre = Z[inside].mean(axis=0)
            profile.append({"group": int(c), "rows": int(inside.sum()), "typical": [[p.names_[j], float(centre[j]), round(float((p.centre_[p.mask_] + p.spread_[p.mask_] * centre)[j]), 9)] for j in np.argsort(-np.abs(centre))[:5]]})
        result["profile"] = profile

    pca = PCA(min(10, *Z.shape), random_state=seed).fit(Z)
    result["explained"] = pca.explained_variance_ratio_.tolist()
    result["loadings"] = [[[p.names_[j], float(axis[j])] for j in np.argsort(-np.abs(axis))[:6]] for axis in pca.components_[:2]]
    if method == "tsne":
        flat = TSNE(2, perplexity=min(o["perplexity"], (m - 1) / 3), random_state=seed, init="pca").fit_transform(Z)
    else:
        flat = pca.transform(Z)
        flat = flat[:, :2] if flat.shape[1] > 1 else np.column_stack([flat[:, 0], np.zeros(m)])
    drawn = np.sort(rng.permutation(m)[:4000])
    if labels is not None and method in ("forest", "neighbours"):
        drawn = np.unique(np.concatenate([drawn, np.flatnonzero(labels == 1)]))
    result["points"] = [[float(flat[i, 0]), float(flat[i, 1]), int(labels[i]) if labels is not None else 0, int(keep[i])] for i in drawn]
    result["labels"] = labels.tolist() if labels is not None else None
    return json.dumps(clean(result))
