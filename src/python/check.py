"""Confirms that scikit-learn computes correctly in this browser."""

import json
import platform

import numpy as np
import sklearn
from sklearn.datasets import make_classification
from sklearn.linear_model import LinearRegression, LogisticRegression
from sklearn.model_selection import StratifiedKFold, cross_val_score
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler


def run(seed: int) -> str:
    rng = np.random.default_rng(seed)
    x = rng.normal(size=(200, 3))
    expected = np.array([2.0, -1.0, 0.5])
    fitted = LinearRegression().fit(x, x @ expected + 4.0)
    error = max(np.abs(fitted.coef_ - expected).max(), abs(fitted.intercept_ - 4.0))

    features, labels = make_classification(
        n_samples=400, n_features=8, n_informative=4, class_sep=1.5, random_state=seed
    )
    # Scaling sits inside the pipeline so each fold fits it on training rows only.
    model = make_pipeline(StandardScaler(), LogisticRegression())
    folds = StratifiedKFold(n_splits=5, shuffle=True, random_state=seed)
    scores = cross_val_score(model, features, labels, cv=folds)

    return json.dumps(
        {
            "python": platform.python_version(),
            "scikitLearn": sklearn.__version__,
            "regressionError": float(error),
            "crossValidatedAccuracy": float(scores.mean()),
        }
    )
