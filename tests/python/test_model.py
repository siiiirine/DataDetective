import json

import numpy as np
import dd_model as m
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedKFold, cross_val_score
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

DEFAULTS = {
    "linear": {}, "ridge": {"alpha": 1}, "lasso": {"alpha": 0.01}, "logistic": {"C": 1}, "tree": {"max_depth": 5, "min_samples_leaf": 5},
    "forest": {"n_estimators": 50, "max_depth": 0, "min_samples_leaf": 2}, "boosting": {"n_estimators": 60, "learning_rate": 0.1, "num_leaves": 31},
    "knn": {"n_neighbors": 10}, "svm": {"C": 1}, "bayes": {}, "baseline": {},
}


def table(columns, y, labels=(), by=None, texts=None):
    specs = [{"name": n, "kind": k, "labels": ls, "fill": "median", "cap": cap} for n, k, _, ls, cap in columns]
    return {"columns": json.dumps(specs), "values": np.concatenate([np.asarray(v, float) for _, _, v, _, _ in columns]), "target": y, "labels": list(labels),
            "by": by, "ids": np.arange(len(y)), "texts": texts}


def setup(columns, y, labels=(), by=None, texts=None, **change):
    task = "classification" if labels else "regression"
    config = {"task": task, "positive": None, "features": [{"name": c[0], "treatment": "auto"} for c in columns], "combine": "none", "selection": {"method": "none", "keep": 20},
              "split": "random", "testShare": 0.2, "folds": 5, "seed": 1, "balance": False, "tune": False, "metric": "rocAuc" if labels else "rmse", **change}
    return json.loads(m.prepare("k", table(columns, y, labels, by, texts), json.dumps(config)))


def num(name, v, cap=None):
    return (name, "number", v, [], cap)


def run(model, **p):
    return json.loads(m.evaluate(model, json.dumps({**DEFAULTS[model], **p})))


def regression_data(n=600, seed=0):
    rng = np.random.default_rng(seed)
    a, b, c = rng.normal(size=n), rng.normal(size=n), rng.integers(0, 3, n)
    a_gaps = np.where(rng.random(n) < 0.1, np.nan, a)
    y = 3 * a - 2 * b + 4 * (c == 1) + rng.normal(0, 0.5, n)
    return [num("a", a_gaps), num("b", b), ("c", "category", c, ["x", "y", "z"], None), num("noise", rng.normal(size=n))], y


def test_matches_scikit_learn_directly():
    rng = np.random.default_rng(3)
    X = rng.normal(size=(300, 4))
    y = (X[:, 0] + rng.normal(size=300) > 0).astype(int)
    setup([num(f"x{i}", X[:, i]) for i in range(4)], y, ["no", "yes"])
    ours = run("logistic")["validation"]["rocAuc"]["mean"]
    t = m.RUN["train"]
    folds = StratifiedKFold(5, shuffle=True, random_state=1)
    direct = cross_val_score(make_pipeline(StandardScaler(), LogisticRegression(max_iter=2000)), X[t], y[t], cv=folds, scoring="roc_auc").mean()
    assert abs(ours - direct) < 1e-6, (ours, direct)


def test_every_model_runs_and_good_ones_beat_the_baseline():
    columns, y = regression_data()
    setup(columns, y)
    base = run("baseline")["validation"]["rmse"]["mean"]
    for name in ["linear", "ridge", "lasso", "tree", "forest", "boosting", "knn"]:
        r = run(name)
        assert r["validation"]["rmse"]["mean"] < 0.7 * base, (name, r["validation"])
        assert r["training"]["rmse"]["mean"] > 0
    setup(columns, (y > np.median(y)).astype(int), ["no", "yes"])
    for name in ["logistic", "tree", "forest", "boosting", "knn", "svm", "bayes"]:
        r = run(name)
        assert r["validation"]["rocAuc"]["mean"] > 0.8, (name, r["validation"])
        assert sum(map(sum, r["detail"]["confusion"])) == 480
    assert abs(run("baseline")["validation"]["rocAuc"]["mean"] - 0.5) < 1e-9
    setup(columns, np.digitize(y, np.quantile(y, [0.33, 0.66])), ["low", "mid", "high"])
    for name in ["logistic", "boosting"]:
        assert run(name)["validation"]["rocAuc"]["mean"] > 0.8


def test_selecting_features_cannot_leak():
    # With selection done before splitting, pure noise would look predictive (AUC near 0.8).
    rng = np.random.default_rng(5)
    X, y = rng.normal(size=(100, 120)), np.tile([0, 1], 50)
    for method, times in [("information", 4), ("elimination", 2)]:
        aucs = []
        for seed in range(times):
            setup([num(f"x{i}", X[:, i]) for i in range(120)], rng.permutation(y), ["a", "b"], selection={"method": method, "keep": 10}, seed=seed)
            aucs.append(run("logistic")["validation"]["rocAuc"]["mean"])
        assert abs(np.mean(aucs) - 0.5) < 0.15, (method, aucs)


def test_nothing_is_learned_from_rows_outside_training():
    columns, y = regression_data()
    columns[1] = num("b", columns[1][2], cap=1.5)
    setup(columns, y, combine="squares")
    train, test_rows = m.RUN["train"].copy(), m.RUN["test"].copy()
    before = m.final("ridge", json.dumps(DEFAULTS["ridge"]))
    changed = [(n, k, np.where(np.isin(np.arange(len(y)), test_rows), 1e6 if k == "number" else 2, v), ls, cap) for n, k, v, ls, cap in columns]
    setup(changed, np.where(np.isin(np.arange(len(y)), test_rows), -1e6, y), combine="squares")
    assert np.array_equal(train, m.RUN["train"])
    after = m.final("ridge", json.dumps(DEFAULTS["ridge"]))
    assert np.array_equal(before["prepare"].centre_, after["prepare"].centre_)
    assert np.array_equal(before["model"].coef_, after["model"].coef_)
    assert before["prepare"].learned_[1]["high"] < 10


def test_splits_by_time_and_by_group():
    columns, y = regression_data()
    rng = np.random.default_rng(1)
    when = np.floor(rng.permutation(600) / 3)
    setup(columns, y, by=when, split="time")
    assert when[m.RUN["train"]].max() < when[m.RUN["test"]].min()
    for a, b in m.RUN["folds"]:
        assert when[m.RUN["train"][a]].max() <= when[m.RUN["train"][b]].min()
    who = rng.integers(0, 40, 600)
    setup(columns, y, by=who, split="group")
    assert not set(who[m.RUN["train"]]) & set(who[m.RUN["test"]])
    for a, b in m.RUN["folds"]:
        assert not set(who[m.RUN["train"][a]]) & set(who[m.RUN["train"][b]])


def test_tuning_and_balancing_run():
    columns, y = regression_data(300)
    setup(columns, (y > np.quantile(y, 0.85)).astype(int), ["no", "yes"], tune=True, balance=True, metric="f1")
    assert run("tree")["parameters"]["max_depth"] in (2, 4, 7, 12)
    assert run("svm")["parameters"]["C"] in (0.3, 1, 5, 20)


def test_explanations_find_what_matters_and_add_up():
    columns, y = regression_data()
    setup(columns, y)
    for model in ["linear", "boosting", "knn"]:
        p = json.dumps(DEFAULTS[model])
        run(model)
        e = json.loads(m.explain(model, p, None))
        drop = {i["feature"]: i["drop"] for i in e["importance"]}
        assert drop["a"] > drop["b"] > drop["noise"], drop
        assert abs(drop["noise"]) < 0.15
        assert len(e["errors"]["worst"]) == 15
        rows = [m.row_values(0), [2, 0, 1, 0]]
        for r in json.loads(m.predict(model, p, None, json.dumps(rows))):
            total = r["average"] + sum(i["value"] for i in r["parts"])
            assert abs(total - r["prediction"]) < 1e-6
    # For a linear model without interactions the exact answer is known: weight times distance from the average.
    p = json.dumps({})
    full = m.final("linear", p)
    r = json.loads(m.predict("linear", p, None, json.dumps([[2, 0, 1, 0]]), orderings=2000))[0]
    a = m.RUN["X"][m.RUN["train"], 0]
    slope = 3
    assert abs(r["parts"][0]["value"] - slope * (2 - np.nanmean(a))) < 0.35
    d = {c["feature"]: c for c in json.loads(m.explain("linear", p, None))["dependence"]}["b"]
    assert abs((d["average"][-1] - d["average"][0]) / (d["values"][-1] - d["values"][0]) + 2) < 0.1


def test_test_rows_agree_with_validation():
    columns, y = regression_data(1500)
    setup(columns, y)
    cv, t = run("linear")["validation"]["rmse"]["mean"], json.loads(m.test("linear", "{}"))["scores"]["rmse"]
    assert t["low"] < t["value"] < t["high"]
    assert abs(cv - t["value"]) < 0.15


def test_dates_and_texts_become_features():
    n = 400
    rng = np.random.default_rng(2)
    days = 19000 + np.arange(n)
    good = rng.random(n) < 0.5
    texts = ["great lovely flat" if g else "noisy dark flat" for g in good]
    y = 5 * good + 3 * np.cos(2 * np.pi * (days % 365.25) / 365.25) + rng.normal(0, 0.3, n)
    setup([("when", "date", days, [], None), ("words", "text", np.arange(n), [], None)], y, texts={"words": texts})
    assert run("ridge")["validation"]["r2"]["mean"] > 0.9
    f = json.loads(m.features())
    assert "words: “great”" in f["names"] and "when: month" in f["names"]
    # 2022-01-08 was a Saturday, in January
    p = m.Prepare([{"name": "d", "kind": "date", "labels": [], "fill": "median", "cap": None, "treatment": "auto"}]).fit(np.array([[19000.0], [19001.0]]))
    block = p._blocks(np.array([[19000.0]]))[0][0][0]
    assert block[1] == 1 and block[2] == 5, block
    r = json.loads(m.predict("ridge", json.dumps(DEFAULTS["ridge"]), None, json.dumps([[19100, "great lovely flat"], [19100, "noisy dark flat"]])))
    assert r[0]["prediction"] > r[1]["prediction"] + 3


def test_refuses_with_reasons():
    for args, text in [((np.ones(100),), "same value"), ((np.array([0] * 97 + [1] * 3), ["a", "b"]), "only 3 rows")]:
        try:
            setup([num("a", np.arange(100.0))], *args)
        except m.Refused as problem:
            assert text in str(problem), problem
        else:
            raise AssertionError(text)


def test_groups_and_unusual_rows():
    rng = np.random.default_rng(4)
    truth = np.repeat([0, 1, 2], [200, 120, 80])
    X = np.array([[0, 0], [6, 0], [0, 6]])[truth] + rng.normal(0, 0.6, (400, 2))
    X[-1] = [9, 9]
    base = {"seed": 1, "count": 0, "neighbours": 8, "radius": 0, "share": 0.01, "perplexity": 30}
    t = table([num("p", X[:, 0]), num("q", X[:, 1])], np.zeros(400))
    tidy = table([num("p", X[:-1, 0]), num("q", X[:-1, 1])], np.zeros(399))
    for method in ["kmeans", "hierarchical", "dbscan"]:
        r = json.loads(m.groups(tidy, json.dumps({**base, "method": method})))
        labels = np.array(r["labels"])
        assert len(r["profile"]) - (labels == -1).any() == 3, (method, r["profile"])
        assert r["quality"]["silhouette"] > 0.6
        for c in range(3):
            assert (labels[truth[:-1] == c] == c).mean() > 0.9, method
    for method in ["forest", "neighbours"]:
        r = json.loads(m.groups(t, json.dumps({**base, "method": method})))
        assert r["unusual"][0]["position"] == 399, method
    r = json.loads(m.groups(t, json.dumps({**base, "method": "tsne"})))
    assert len(r["points"]) == 400
    r = json.loads(m.groups(t, json.dumps({**base, "method": "pca"})))
    assert abs(sum(r["explained"]) - 1) < 1e-9 and r["labels"] is None
