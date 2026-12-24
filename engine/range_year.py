#!/usr/bin/env python3
"""The year of every species around a place, from BirdNET's geographic model.

    range_year.py <lat> <lon> <models dir>

prints one JSON line:

    here   {scientific name: [48 chances, 0 to 100]}, the species that reach 1 %

Called once a year by server/lib/migration-data.js.
"""

import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
MIN_HERE = 0.01


def asker(path):
    from models import create_interpreter
    it = create_interpreter(path)
    i, o = it.get_input_details()[0]["index"], it.get_output_details()[0]["index"]

    def ask(lat, lon, week):
        it.set_tensor(i, np.array([[lat, lon, week]], dtype="float32"))
        it.invoke()
        return it.get_tensor(o)[0]
    return ask


def main():
    from models import load_labels
    lat, lon, models = float(sys.argv[1]), float(sys.argv[2]), sys.argv[3]
    path = next((p for p in (os.path.join(models, f"BirdNET_GLOBAL_6K_V2.4_MData_Model{v}_FP16.tflite") for v in ("_V2", "")) if os.path.exists(p)), None)
    if not path:
        print(json.dumps({"error": "mdata_model_missing"}))
        return 0
    names = load_labels("BirdNET_GLOBAL_6K_V2.4_Model_FP16", models)
    ask = asker(path)
    year = np.array([ask(lat, lon, w).copy() for w in range(1, 49)])
    keep = np.flatnonzero(year.max(0) >= MIN_HERE)

    print(json.dumps({
        "here": {n: [int(round(100 * float(v))) for v in year[:, i]] for n, i in ((str(names[i]).split("_")[0], i) for i in keep)},
    }))
    return 0


if __name__ == "__main__":
    sys.exit(main())
