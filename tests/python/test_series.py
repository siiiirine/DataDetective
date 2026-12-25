import csv
import json
import sys

import numpy as np

sys.path.insert(0, "/home/pyodide")
import dd_series as s


def run(name, *args):
    return json.loads(getattr(s, name)(*args))


def js(y):
    return json.dumps([None if np.isnan(v) else float(v) for v in y])


def test_components_and_season_are_recovered():
    x = np.arange(120)
    rng = np.random.default_rng(1)
    y = 10 + 0.5 * x + 8 * np.sin(2 * np.pi * x / 12) + rng.normal(0, 1, 120)
    d = run("describe", js(y), None, "[12]", None, 1)
    assert d["season"] == 12 and d["detected"]
    assert abs(d["slope"] - 0.5) < 0.03
    assert np.abs(np.array(d["trend"]) - (10 + 0.5 * x)).max() < 2
    assert d["strength"]["season"] > 0.9 and d["changes"] == [], d["changes"]
    noise = run("describe", js(rng.normal(size=200)), None, "[7, 12]", None, 1)
    assert noise["season"] == 1


def test_centred_moving_average():
    y = np.arange(20.0) ** 2
    d = run("describe", js(y), 1, "[]", 4, 1)
    expected = (0.5 * y[0] + y[1] + y[2] + y[3] + 0.5 * y[4]) / 4
    assert abs(d["average"]["values"][2] - expected) < 1e-9 and d["average"]["values"][1] is None


def test_nile_changes_after_1898():
    rows = list(csv.DictReader(open("/home/pyodide/nile.csv")))
    d = run("describe", js(np.array([float(r["flow"]) for r in rows])), 1, "[]", None, 1)
    assert len(d["changes"]) == 1, d["changes"]
    assert rows[d["changes"][0]["at"]]["year"][:4] in ("1898", "1899")
    assert -330 < d["changes"][0]["size"] < -180


def test_unusual_values_and_gaps():
    rng = np.random.default_rng(2)
    y = 100 + 10 * np.sin(2 * np.pi * np.arange(210) / 7) + rng.normal(0, 1, 210)
    y[50] += 40
    y[120] = np.nan
    d = run("describe", js(y), None, "[7]", None, 1)
    assert 50 in [u["at"] for u in d["unusual"]] and len(d["unusual"]) <= 3
    assert 120 not in [u["at"] for u in d["unusual"]] and d["changes"] == []


def test_few_false_changes_when_neighbours_are_alike():
    rng = np.random.default_rng(3)
    false = 0
    for _ in range(40):
        e = rng.normal(size=150)
        for t in range(1, 150):
            e[t] += 0.6 * e[t - 1]
        false += len(s.change_points(e, 1, 1)) > 0
    assert false <= 4, false


def test_curves_are_not_jumps():
    rng = np.random.default_rng(8)
    x = np.arange(240) / 240
    for curve in (100 * np.exp(2 * x), 50 + 200 * x**3, 80 + 30 * np.sin(5 * x)):
        assert s.change_points(curve + rng.normal(0, 1, 240), 1, 1) == []
        jump = curve + rng.normal(0, 1, 240) + 8 * (np.arange(240) >= 150)
        found = s.change_points(jump, 1, 1)
        assert len(found) == 1 and abs(found[0][0] - 150) <= 2 and abs(found[0][1] - 8) < 3, found


def test_forecasts_beat_naive_and_intervals_hold():
    x = np.arange(144)
    rng = np.random.default_rng(4)
    y = 50 + 0.3 * x + 10 * np.sin(2 * np.pi * x / 12) + rng.normal(0, 1.5, 144)
    f = run("forecast", js(y), 12, 12, 0.9, False)
    score = {m["method"]: m for m in f["scores"]}
    assert set(score) == {"naive", "seasonal", "average", "smoothing", "arima"}
    assert min(score["smoothing"]["mae"], score["arima"]["mae"]) < 0.5 * score["naive"]["mae"]
    future = 50 + 0.3 * np.arange(144, 156) + 10 * np.sin(2 * np.pi * np.arange(144, 156) / 12)
    for name in ("smoothing", "arima"):
        path = {k: np.array(v) for k, v in f["paths"][name].items()}
        assert np.abs(path["value"] - future).mean() < 3, name
        assert ((path["low"] < future) & (future < path["high"])).mean() > 0.9, name
    assert max(f["origins"]) + 12 == 144 and len(f["origins"]) == 5


def test_intervals_cover_what_they_promise():
    rng = np.random.default_rng(7)
    inside = []
    for _ in range(12):
        x = np.arange(108)
        y = 50 + 0.2 * x + 6 * np.sin(2 * np.pi * x / 12) + rng.normal(0, 1.5, 108)
        path = run("forecast", js(y[:96]), 12, 12, 0.8, False)["paths"]["smoothing"]
        inside.append((np.array(path["low"]) <= y[96:]) & (y[96:] <= np.array(path["high"])))
    share = np.mean(inside)
    assert 0.68 < share <= 1, share


def test_simple_methods_are_exact():
    y = np.array([1.0, 3, 2, 5, 4, 6, 5, 8, 7, 9])
    m, sd, _ = s.naive(y, 3, 1, None)
    assert (m == 9).all() and abs(sd[2] / sd[0] - 3**0.5) < 1e-12
    m, sd, _ = s.seasonal(y, 6, 4, None)
    assert m.tolist() == [5, 8, 7, 9, 5, 8] and abs(sd[4] / sd[0] - 2**0.5) < 1e-12
    m, sd, _ = s.moving(y, 2, 1, None)
    before = np.array([y[i - 3 : i].mean() for i in range(3, 10)])
    assert abs(m[0] - 8) < 1e-12 and abs(sd[0] - np.sqrt(np.mean((y[3:] - before) ** 2))) < 1e-12


def test_a_backtest_never_sees_its_future():
    rng = np.random.default_rng(5)
    y = np.cumsum(rng.normal(size=80)) + 100
    changed = y.copy()
    changed[-6:] += 1000
    for name, method in s.METHODS.items():
        if name == "seasonal":
            continue
        order = s.arima_order(y[:60], 1)
        assert order == s.arima_order(changed[:60], 1)
        assert np.array_equal(method(y[:74], 6, 1, order)[0], method(changed[:74], 6, 1, order)[0]), name


def test_log_scale_and_refusals():
    x = np.arange(60)
    y = np.exp(0.05 * x)
    f = run("forecast", js(y * (1 + 0.01 * np.sin(x * 1.7))), 1, 6, 0.8, True)
    assert min(f["paths"]["naive"]["low"]) > 0
    for args in ((js(y[:14]), 1, 6, 0.8, False), (js(y - 5), 1, 6, 0.8, True), ("[1,2,3]", 1, 1, 0.8, False)):
        try:
            s.forecast(*args)
            raise AssertionError("accepted")
        except s.Refused:
            pass


def test_comparison_matches_welch_without_dependence():
    from scipy import stats

    rng = np.random.default_rng(6)
    a, b = rng.normal(10, 1, 8), rng.normal(12, 2, 9)
    c = run("compare", js(np.concatenate([a, b])), "[0, 7]", "[8, 16]")
    interval = stats.ttest_ind(b, a, equal_var=False).confidence_interval()
    assert abs(c["low"] - interval.low) < 1e-9 and abs(c["high"] - interval.high) < 1e-9
