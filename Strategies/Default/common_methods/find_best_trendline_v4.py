import numpy as np
from common_methods import detect_pivot_lows

def find_best_trendline_v4(df, atr14):
    """Finds the best fitting trendline from a set of windows using iterative polyfit."""
    low = df['low'].values
    close = df['close'].values
    best_line = None
    max_touches = -1
    for window in [250, 150, 100, 60]:
        if len(df) < window: continue
        subset_lows = low[-window:]
        pivot_indices = detect_pivot_lows(subset_lows, 0, window, window=4)
        if len(pivot_indices) < 3: continue
        fit_indices = np.array(pivot_indices)
        fit_lows = subset_lows[fit_indices]
        slope, intercept = 0, 0
        for _ in range(int(np.ceil(0.1 * len(fit_indices)) + 1)):
            poly = np.polyfit(fit_indices, fit_lows, 1)
            slope, intercept = poly
            if slope <= 0: break
            residuals = fit_lows - (slope * fit_indices + intercept)
            worst_idx = np.argmin(residuals)
            if residuals[worst_idx] < -1.0 * atr14:
                fit_indices = np.delete(fit_indices, worst_idx)
                fit_lows = np.delete(fit_lows, worst_idx)
            else: break
        if slope <= 0: continue
        touches = sum(1 for i in pivot_indices if abs(subset_lows[i] - (slope * i + intercept)) <= 1.0 * atr14)
        if touches < 4: continue
        broken = all((close[-3+i] < (slope * (window-3+i) + intercept) - 1.5 * atr14) for i in range(3))
        if not broken and touches > max_touches:
            max_touches = touches
            best_line = {"slope": slope, "intercept": intercept, "touches": touches, "val_today": slope * (window-1) + intercept}
    return best_line
