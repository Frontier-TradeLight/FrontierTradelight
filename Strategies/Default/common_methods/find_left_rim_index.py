import numpy as np

def find_left_rim_index(high, C):
    """Finds the left rim index A by searching backwards from C-30 to max(10, C-250)."""
    for i in range(C - 30, max(10, C - 250) - 1, -1):
        if high[i] >= np.max(high[i-10:i+11]) and high[i] >= np.max(high[i:C]):
            return i
    return -1
