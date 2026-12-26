#!/usr/bin/env python3
"""Install BirdNET+ V3.0 and its geographic model in a models folder.

    get_birdnet_v3.py <models dir>

Asked for from Settings -> Detection, once the person has read the terms:
Apache 2.0, with the acceptable use policy of the BirdNET team. Nothing is
shipped with the repository. Each file is checked against its SHA-256 before
it takes its place, so a broken download never becomes a model. Prints one
JSON line at a time: {"done": bytes, "total": bytes}, then {"ok": true} or
{"error": "network" | "checksum" | "space" | "write", "file": ...}.
"""

import csv
import hashlib
import json
import os
import shutil
import sys
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from models import GEOMODEL, V3_NAMES_DIR, BirdNET3Model, birdnet3_names, load_labels

ZENODO = "https://zenodo.org/records/24362980/files/BirdNET%2B_V3.0_Global_12K_{}?download=1"
GITHUB = "https://github.com/birdnet-team/geomodel/releases/download/v4.1/BirdNET+_Geomodel_V4.1_Global_17K_{}"
V3 = BirdNET3Model.name
# (address, name here, bytes, SHA-256): BirdNET+ V3.0.1 and Geomodel V4.1
FILES = [
    (ZENODO.format("Labels.csv"), f"{V3}_Labels.csv", 8007144,
     "88d976477fac81127ac8ac4c215c37749d0a6537944112ea606d321317cb7640"),
    (GITHUB.format("Labels.txt"), f"{GEOMODEL}_Labels.txt", 851671,
     "d29ac5169565bc26c89ec406bc969937622f0e41500ef9a40b959a1ec5e83615"),
    (GITHUB.format("FP16.tflite"), f"{GEOMODEL}.tflite", 18885188,
     "e7367740c0505a66d52ca9b3db0c5eeddbff3a97cb6e9b580307aa692cbf2783"),
    # Last: its presence is what makes the model appear in the settings.
    (ZENODO.format("FP16_pruned.tflite"), f"{V3}.tflite", 70887084,
     "26eaf4c1fabfed48dfb849e460ae67a3856af5b82c989e55c806d479c3a771ba"),
]


def say(**line):
    print(json.dumps(line), flush=True)


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def fetch(url, out, on_bytes):
    req = urllib.request.Request(url, headers={"User-Agent": "Birdash (https://github.com/ernens/birdash)"})
    with urllib.request.urlopen(req, timeout=60) as r, open(out, "wb") as f:
        while block := r.read(1 << 18):
            f.write(block)
            on_bytes(len(block))


def write_names(models_dir):
    """The common names, in every language, of the birds V2.4 does not know:
    the station's own label files have the others."""
    with open(os.path.join(models_dir, f"{V3}_Labels.csv"), encoding="utf-8", newline="") as f:
        rows = [r for r in csv.DictReader(f) if r["taxon_group"] == "Aves"]
    try:
        known = set(load_labels("BirdNET_GLOBAL_6K_V2.4_Model_FP16", models_dir))
    except OSError:
        known = set()
    stored, folder = birdnet3_names(), os.path.join(models_dir, V3_NAMES_DIR)
    os.makedirs(folder, exist_ok=True)
    new = [(stored.get(r["scientific_name"], r["scientific_name"]), r) for r in rows]
    new = [(n, r) for n, r in new if n not in known]
    for col in rows[0]:
        if not col.startswith("common_name_"):
            continue
        names = {n: r[col] or r["common_name"] for n, r in new}
        with open(os.path.join(folder, f"labels_{col[len('common_name_'):]}.json"), "w", encoding="utf-8") as f:
            json.dump(names, f, ensure_ascii=False)
    return len(new)


def install(models_dir, files=FILES):
    os.makedirs(models_dir, exist_ok=True)
    missing = [x for x in files if not (os.path.exists(os.path.join(models_dir, x[1]))
                                        and os.path.getsize(os.path.join(models_dir, x[1])) == x[2]
                                        and sha256(os.path.join(models_dir, x[1])) == x[3])]
    total = sum(x[2] for x in missing)
    if shutil.disk_usage(models_dir).free < total + 200 * 1024 * 1024:
        say(error="space")
        return 1
    done, said = 0, 0
    for url, name, size, digest in missing:
        part = os.path.join(models_dir, name + ".part")
        base = done

        def count(n):
            nonlocal done, said
            done += n
            if done - said >= 1 << 20:
                said = done
                say(done=min(done, total), total=total)
        try:
            for attempt in (1, 2, 3):
                try:
                    done = base
                    fetch(url, part, count)
                    break
                except (urllib.error.URLError, OSError) as e:
                    if attempt == 3 or getattr(e, "errno", None) == 28:
                        say(error="network", file=name, detail=str(e)[:200])
                        return 1
            if os.path.getsize(part) != size or sha256(part) != digest:
                say(error="checksum", file=name)
                return 1
            if name.endswith(".tflite") and name.startswith(V3):
                write_names(models_dir)
            os.replace(part, os.path.join(models_dir, name))
        finally:
            if os.path.exists(part):
                os.unlink(part)
        done = base + size
        say(done=done, total=total)
    if not missing:
        write_names(models_dir)
    say(ok=True)
    return 0


def main():
    if len(sys.argv) != 2:
        print(__doc__, file=sys.stderr)
        return 2
    try:
        return install(sys.argv[1])
    except OSError as e:
        say(error="write", detail=str(e)[:200])
        return 1


if __name__ == "__main__":
    sys.exit(main())
