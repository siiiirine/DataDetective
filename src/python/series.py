"""Time series: components, lasting changes, unusual periods, forecasts and their backtest.

Every figure in a backtest is computed from periods before the ones it is judged on.
"""

import json
import math
import warnings

import numpy as np
import pandas as pd
from scipy import stats
from statsmodels.nonparametric.smoothers_lowess import lowess
from statsmodels.tsa.arima.model import ARIMA
from statsmodels.tsa.exponential_smoothing.ets import ETSModel
from statsmodels.tsa.seasonal import STL
from statsmodels.tsa.stattools import kpss

warnings.filterwarnings("ignore")

LONGEST_FIT = 600
# How many repetitions the season is averaged over. A short memory would absorb noise into the
# season, which makes ordinary periods look odd and forecasts look too certain.
SEASON_MEMORY = 25


class Refused(Exception):
    """A request that cannot be met, with the reason for the person."""


def as_array(values):
    y = np.array([np.nan if v is None else v for v in json.loads(values)], dtype=float)
    if np.isfinite(y).sum() < 8:
        raise Refused("At least 8 periods with a value are needed.")
    return y


def filled(y):
    """Straight lines across gaps. Used for calculation only."""
    known = np.isfinite(y)
    return y if known.all() else np.interp(np.arange(len(y)), np.flatnonzero(known), y[known])


def split(y, season):
    """Trend, season and remainder. The robust version keeps single odd values out of the first two."""
    if season > 1 and len(y) >= 2 * season:
        fit = STL(y, period=season, seasonal=SEASON_MEMORY, seasonal_deg=0, robust=True).fit()
        return fit.trend, fit.seasonal, fit.resid
    trend = lowess(y, np.arange(len(y)), frac=min(1.0, max(0.25, 12 / len(y))), it=3, return_sorted=False)
    return trend, np.zeros(len(y)), y - trend


def strength(part, rest):
    total = np.var(part + rest)
    return float(max(0.0, 1 - np.var(rest) / total)) if total > 0 else 0.0


def find_season(y, candidates):
    """The candidate length with the strongest repeating pattern, or 1 if none is clear.

    Even noise gets some strength from the fitting itself, so what counts is agreement between
    the repetitions: the share of variance explained by the position in the season, corrected
    for the number of positions.
    """
    best, found = 0.0, 1
    x = np.arange(len(y))
    for m in candidates:
        if len(y) < 2.5 * m:
            continue
        window = m if m % 2 else m + 1
        kernel = np.ones(window)
        smooth = np.convolve(y, kernel, "same") / np.convolve(np.ones(len(y)), kernel, "same")
        rest = y - smooth
        limit = 5 * 1.4826 * np.median(np.abs(rest - np.median(rest)))
        rest = np.clip(rest, -limit, limit) if limit > 0 else rest
        # Long seasons are compared by a smooth curve, short ones position by position.
        terms = min(m // 2, 4)
        waves = [f(2 * np.pi * k * x / m) for k in range(1, terms + 1) for f in (np.sin, np.cos)]
        design = np.column_stack([np.ones(len(y)), *waves])
        left = rest - design @ np.linalg.lstsq(design, rest, rcond=None)[0]
        free = len(y) - np.linalg.matrix_rank(design)
        share = 1 - (left @ left / free) / np.var(rest, ddof=1) if np.var(rest) > 0 else 0
        if share > max(best, 0.1):
            best, found = share, m
    return found


def change_points(y, season, seed, known=None, most=5, simulations=199):
    """Lasting jumps in level, added one at a time.

    Each candidate is a step on top of a smooth trend, the season and the jumps found so far. The trend
    may bend, as much as the Bayesian information criterion supports, so a curve is not taken for a jump.
    The largest F value over all positions is compared with the largest one in simulated series
    without the jump, whose remainder has the same dependence from period to period.
    """
    n = len(y)
    if n < 20:
        return []
    rng = np.random.default_rng(seed)
    size, x = n, np.arange(n)
    base = [np.ones(n), x / n]
    if season > 1 and n >= 2 * season:
        base += [f(2 * np.pi * k * x / season) for k in range(1, min(season // 2, 4) + 1) for f in (np.sin, np.cos)]
    # Single odd values must not look like jumps.
    trend, seasonal, rest = split(y, season)
    limit = 4 * 1.4826 * np.median(np.abs(rest - np.median(rest)))
    y = trend + seasonal + np.clip(rest, -limit, limit) if limit > 0 else y
    edge = max(5, int(0.05 * n))
    places = np.unique(np.linspace(edge, n - edge, min(300, n - 2 * edge + 1)).astype(int))
    if known is not None:  # Bridged gaps are not evidence.
        x, y, base = x[known], y[known], [b[known] for b in base]
        n = len(y)
        if n < 20:
            return []
    found = []

    def scan(design, series, spots):
        """F value of a step at each spot, for every series, and what is left unexplained without one."""
        q, _ = np.linalg.qr(design)
        step = (x[:, None] >= spots[None, :]).astype(float)
        step -= q @ (q.T @ step)
        norm = np.sqrt((step**2).sum(0))
        step = np.where(norm > 1e-6, step / np.maximum(norm, 1e-12), 0)
        left = series - q @ (q.T @ series)
        gain = (step.T @ left) ** 2
        total = np.maximum((left**2).sum(0), 1e-300)
        return gain / np.maximum(total - gain, 1e-300) * (n - design.shape[1] - 1), total

    base = np.column_stack(base)
    # Powers first, because waves alone follow a curve badly near the ends.
    middle = 2 * x / size - 1
    bends = np.column_stack([middle**2, middle**3, *(np.cos(np.pi * k * (x + 0.5) / size) for k in range(1, 11))])

    def search(series, steps, spots):
        """For every series: the number of bends that suits it, and the largest F value given those."""
        columns = np.arange(series.shape[1])
        scores, largest = [], []
        for k in range(min(12, n // 15) + 1):
            design = np.column_stack([base, bends[:, :k], *steps])
            f, total = scan(design, series, spots)
            top = f.max(0)
            # Judged with the best step included, so that a jump is not drawn as a bend.
            rest = total / (1 + top / (n - design.shape[1] - 1))
            scores.append(n * np.log(rest / n) + (design.shape[1] + 1) * math.log(n))
            largest.append(top)
        chosen = np.argmin(scores, axis=0)
        return chosen, np.array(largest)[chosen, columns]

    while len(found) < most:
        far = places[[all(abs(p - f) >= edge for f, *_ in found) for p in places]]
        if len(far) == 0:
            break
        steps = [(x >= f).astype(float) for f, *_ in found]
        k = int(search(y[:, None], steps, far)[0][0])
        design = np.column_stack([base, bends[:, :k], *steps])
        near = far[scan(design, y[:, None], far)[0][:, 0].argmax()]
        gap = int(np.ceil(np.diff(places).max())) if len(places) > 1 else 1
        fine = np.arange(max(edge, near - gap), min(size - edge, near + gap) + 1)
        fine_score = scan(design, y[:, None], fine)[0][:, 0]
        at, value = int(fine[fine_score.argmax()]), float(fine_score.max())
        full = np.column_stack([design, x >= at])
        weights = np.linalg.lstsq(full, y, rcond=None)[0]
        left = y - full @ weights
        link = float(left[1:] @ left[:-1] / (left[:-1] @ left[:-1])) if left.any() else 0.0
        # Every smooth term fitted makes neighbours look less alike than they are.
        smooth = 3 + k + len(found)
        link = min(0.99, max(0.0, link + (smooth * (1 + link) + 2 * link) / n))
        shocks = rng.normal(size=(n + 100, simulations))
        for t in range(1, n + 100):
            shocks[t] += link * shocks[t - 1]
        largest = search(shocks[100:], steps, far)[1]
        p = (1 + (largest >= value).sum()) / (simulations + 1)
        if p > 0.01:
            break
        found.append((at, float(weights[-1]), float(p)))
    return sorted(found)


def describe(values, season, candidates, window, seed):
    raw = as_array(values)
    y = filled(raw)
    known = np.isfinite(raw)
    n = len(y)
    detected = season is None
    m = find_season(y, json.loads(candidates)) if detected else int(season)
    if m > 1 and n < 2 * m:
        raise Refused(f"A season of {m} periods needs at least {2 * m} periods of data.")
    trend, seasonal, rest = split(y, m)
    spread = 1.4826 * np.median(np.abs(rest[known] - np.median(rest[known])))
    score = (rest - np.median(rest[known])) / spread if spread > 0 else np.zeros(n)
    odd = np.flatnonzero((np.abs(score) > 4) & known)
    odd = odd[np.argsort(-np.abs(score[odd]))][:50]
    window = int(window or (m if m > 1 else max(3, n // 12)))
    kernel = np.ones(window + (window % 2 == 0))
    if window % 2 == 0:
        kernel[[0, -1]] = 0.5
    average = np.full(n, np.nan)
    if n >= len(kernel):
        half = len(kernel) // 2
        average[half : n - half] = np.convolve(y, kernel / kernel.sum(), "valid")
    slope = stats.theilslopes(trend, np.arange(n))[0]
    lags = min(n // 3, 2 * m if m > 1 else 12)
    centred = y - trend
    power = float(centred @ centred)
    return json.dumps(
        {
            "season": m,
            "detected": detected,
            "trend": trend.tolist(),
            "seasonal": seasonal.tolist() if m > 1 else None,
            "rest": rest.tolist(),
            "strength": {"trend": strength(trend, rest), "season": strength(seasonal, rest) if m > 1 else None},
            "slope": float(slope),
            "average": {"window": window, "values": [None if np.isnan(v) else float(v) for v in average]},
            "changes": [{"at": at, "size": size, "p": p} for at, size, p in change_points(y, m, seed, known)],
            "unusual": [{"at": int(i), "value": float(raw[i]), "expected": float(trend[i] + seasonal[i]), "score": float(score[i])} for i in sorted(odd)],
            "similar": [float(centred[k:] @ centred[: n - k] / power) if power > 0 else 0.0 for k in range(1, lags + 1)],
        }
    )


def compare(values, first, second):
    """Averages of two stretches. The interval allows for neighbouring periods being alike."""
    raw = as_array(values)
    parts = []
    for start, end in (json.loads(first), json.loads(second)):
        part = raw[start : end + 1]
        part = part[np.isfinite(part)]
        if len(part) < 2:
            raise Refused("Each stretch needs at least two periods with a value.")
        parts.append(part)

    def variance(part):
        n = len(part)
        left = part - part.mean()
        lags = int(4 * (n / 100) ** (2 / 9)) if n >= 10 else 0
        total = left @ left / n
        for k in range(1, lags + 1):
            total += 2 * (1 - k / (lags + 1)) * (left[k:] @ left[:-k]) / n
        return max(total, 0) / (n - 1)

    a, b = parts
    va, vb = variance(a), variance(b)
    error = math.sqrt(va + vb)
    free = (va + vb) ** 2 / (va**2 / (len(a) - 1) + vb**2 / (len(b) - 1)) if va + vb > 0 else 1
    gap = float(b.mean() - a.mean())
    reach = float(stats.t.ppf(0.975, free)) * error
    return json.dumps({"means": [float(a.mean()), float(b.mean())], "counts": [len(a), len(b)], "difference": gap, "low": gap - reach, "high": gap + reach})


# Forecasting. Each method returns the centre, the standard deviation of its error, and a description.


def naive(y, horizon, season, setup):
    spread = math.sqrt(np.mean(np.diff(y) ** 2))
    return np.repeat(y[-1], horizon), spread * np.sqrt(np.arange(1, horizon + 1)), ""


def seasonal(y, horizon, season, setup):
    spread = math.sqrt(np.mean((y[season:] - y[:-season]) ** 2))
    ahead = np.arange(horizon)
    return y[len(y) - season + ahead % season], spread * np.sqrt(ahead // season + 1), f"Season of {season} periods"


def moving(y, horizon, season, setup):
    window = min(max(3, season), len(y) // 2)
    total = np.concatenate([[0], np.cumsum(y)])
    before = (total[window:-1] - total[: -window - 1]) / window
    spread = math.sqrt(np.mean((y[window:] - before) ** 2))
    return np.repeat(y[-window:].mean(), horizon), np.repeat(spread, horizon), f"Last {window} periods"


def without_season(y, season):
    """The seasonally adjusted series, and the last season to add back."""
    if season > 1 and len(y) >= 2 * season:
        part = split(y, season)[1]
        return y - part, part[-season:]
    return y, np.zeros(1)


def smoothing(y, horizon, season, setup):
    adjusted, last = without_season(y, season)
    adjusted = adjusted[-LONGEST_FIT:]
    scale = np.std(adjusted) or 1.0
    centre = adjusted.mean()
    best = None
    for trend in (None, "add"):
        fit = ETSModel(pd.Series((adjusted - centre) / scale), error="add", trend=trend, damped_trend=trend is not None).fit(disp=False)
        if best is None or fit.aicc < best[0].aicc:
            best = (fit, trend)
    fit, trend = best
    n = len(adjusted)
    prediction = fit.get_prediction(start=n, end=n + horizon - 1)
    middle = np.asarray(prediction.predicted_mean)
    spread = np.sqrt(np.asarray(prediction.forecast_variance))
    add = last[np.arange(horizon) % len(last)]
    return middle * scale + centre + add, spread * scale, "Level and fading trend" if trend else "Level only"


def arima_order(y, season):
    """Chosen once, on the earliest training periods, so later ones cannot influence it."""
    adjusted, _ = without_season(y, season)
    adjusted = adjusted[-300:] / (np.std(adjusted) or 1.0)
    try:
        d = int(kpss(adjusted, regression="c", nlags="auto")[1] <= 0.05)
    except (ValueError, OverflowError):
        d = 0
    trend = "n" if d else "c"
    best = None

    def judge(order, trend):
        try:
            return ARIMA(adjusted, order=order, trend=trend).fit().aicc
        except (ValueError, np.linalg.LinAlgError):
            return math.inf

    for p, q in ((0, 0), (1, 0), (0, 1), (1, 1), (2, 0), (0, 2), (2, 1), (1, 2), (2, 2)):
        if p + q + d + 1 >= len(adjusted) // 4:
            continue
        score = judge((p, d, q), trend)
        if np.isfinite(score) and (best is None or score < best[0]):
            best = (score, (p, d, q), trend)
    if d and best:  # A steady drift is only used where it earns its place.
        score = judge(best[1], "t")
        if score < best[0]:
            best = (score, best[1], "t")
    return best[1:] if best else ((0, 1, 0), "n")


def arima(y, horizon, season, setup):
    order, trend = setup
    adjusted, last = without_season(y, season)
    adjusted = adjusted[-LONGEST_FIT:]
    scale = np.std(adjusted) or 1.0
    ahead = ARIMA(adjusted / scale, order=order, trend=trend).fit().get_forecast(horizon)
    add = last[np.arange(horizon) % len(last)]
    return ahead.predicted_mean * scale + add, ahead.se_mean * scale, f"Order ({order[0]}, {order[1]}, {order[2]}){' with drift' if trend == 't' else ''}"


METHODS = {"naive": naive, "seasonal": seasonal, "average": moving, "smoothing": smoothing, "arima": arima}


def forecast(values, season, horizon, level, log):
    raw = as_array(values)
    y = filled(raw)
    if log:
        if (y <= 0).any():
            raise Refused("Proportional changes need values above zero.")
        y = np.log(y)
    n = len(y)
    season, horizon = int(season), int(horizon)
    smallest = max(2 * season + 1, 12)
    room = n - smallest - horizon
    if room < 0:
        raise Refused(f"Forecasting {horizon} periods needs at least {smallest + horizon} periods, so that the methods can be tested. There are {n}.")
    count = min(5, room // max(1, horizon // 2) + 1)
    origins = sorted({n - horizon - round(i * min(horizon, room / max(1, count - 1))) for i in range(count)})
    reach = stats.norm.ppf(0.5 + level / 2)
    back = np.exp if log else (lambda v: v)
    names = [m for m in METHODS if m != "seasonal" or season > 1]
    order = arima_order(y[: origins[0]], season)
    # Errors are scaled by those of the simplest method inside the earliest training periods.
    lag = season if season > 1 else 1
    first = back(y[: origins[0]])
    unit = np.mean(np.abs(first[lag:] - first[:-lag]))
    scores, paths = [], {}
    for name in names:
        off, inside, relative, detail = [], [], [], ""
        try:
            for origin in origins:
                middle, spread, detail = METHODS[name](y[:origin], horizon, season, order)
                actual = raw[origin : origin + horizon]
                known = np.isfinite(actual)
                off.append((back(middle) - actual)[known])
                target = np.log(actual[known]) if log else actual[known]
                relative.append((middle[known] - target) / np.maximum(spread[known], 1e-12))
                inside.append(((back(middle - reach * spread) <= actual) & (actual <= back(middle + reach * spread)))[known])
            middle, spread, detail = METHODS[name](y, horizon, season, order)
        except (ValueError, np.linalg.LinAlgError):
            continue
        off = np.concatenate(off)
        if not len(off) or not np.isfinite(off).all() or not np.isfinite(spread).all():
            continue
        # Where the real errors were larger than the method expected, its interval is widened to match.
        widen = max(1.0, math.sqrt(np.mean(np.concatenate(relative) ** 2)))
        spread = spread * widen
        if widen > 1.05:
            detail = f"{detail}{', ' if detail else ''}interval widened {widen:.1f} times to match the backtest"
        paths[name] = {"value": back(middle).tolist(), "low": back(middle - reach * spread).tolist(), "high": back(middle + reach * spread).tolist()}
        scores.append(
            {
                "method": name,
                "mae": float(np.abs(off).mean()),
                "rmse": float(np.sqrt((off**2).mean())),
                "mase": float(np.abs(off).mean() / unit) if unit > 0 else None,
                "coverage": float(np.concatenate(inside).mean()),
                "detail": detail,
            }
        )
    if not scores:
        raise Refused("No method could be tested, because the latest periods have no values.")
    return json.dumps({"scores": scores, "paths": paths, "origins": origins, "tested": len(off)})
