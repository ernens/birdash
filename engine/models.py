"""BirdEngine — model wrappers (BirdNET v1/v2.4/v3, Perch v2, geographic filters).

Extracted from engine.py during the refactor; behavior unchanged.
"""

import csv
import errno
import json
import logging
import math
import os
import re

import numpy as np

log = logging.getLogger("birdengine")

V3_NAMES_DIR = "l18n_v3"
GEOMODEL = "BirdNET_Geomodel_V4.1_Global_17K_FP16"


# ---------------------------------------------------------------------------
# Label loading
# ---------------------------------------------------------------------------

def load_labels(model_name, models_dir):
    """Load species labels for a model.

    Tries the per-variant name first ({model_name}_Labels.txt). Falls back
    to a generic labels.txt — the HF Perch release ships a single shared
    label file for all variants, and install.sh symlinks each variant
    name to it. Fallback is the safety net for installs that predate the
    symlinking step (and for non-bootstrap deployments)."""
    label_path = os.path.join(models_dir, f"{model_name}_Labels.txt")
    if not os.path.exists(label_path):
        generic = os.path.join(models_dir, "labels.txt")
        if os.path.exists(generic):
            label_path = generic
    with open(label_path) as f:
        labels = [line.strip() for line in f.readlines()]
    # Strip common name suffix if present (e.g. "Pica pica_Eurasian Magpie")
    # Check multiple labels to avoid edge case where first label differs
    has_suffix = any(l.count("_") == 1 for l in labels[:10] if l)
    if has_suffix:
        labels = [re.sub(r"_.+$", "", label) for label in labels]
    return labels


def birdnet_names(perch_labels, birdnet_labels, synonyms):
    """{Perch name: BirdNET name} for the species the two name differently.

    Perch follows eBird (the Jackdaw is Coloeus monedula), BirdNET an older
    list (Corvus monedula). The geographic filter, BirdNET's echo and the
    database only know the BirdNET name: under its own one, a Perch detection
    was always dropped. `synonyms` is BirdNET -> eBird. Left alone: a name
    both know, and one eBird name standing for several BirdNET ones.
    """
    perch, birdnet = set(perch_labels), set(birdnet_labels)
    out, several = {}, set()
    for bn, ebird in synonyms.items():
        if bn in perch or bn not in birdnet or ebird not in perch or ebird in birdnet:
            continue
        if ebird in out:
            several.add(ebird)
        out[ebird] = bn
    return {k: v for k, v in out.items() if k not in several}


def load_synonyms():
    """BirdNET -> eBird names (config/taxonomy-synonyms.json), {} without it."""
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "config",
                        "taxonomy-synonyms.json")
    try:
        with open(path) as f:
            return json.load(f).get("synonyms", {})
    except (OSError, ValueError) as e:
        log.warning("Species synonyms not available: %s", e)
        return {}


def load_language(lang, models_dir):
    """Load localized species names, with those of the birds only BirdNET V3
    knows when it is installed (get_birdnet_v3.py)."""
    path = os.path.join(models_dir, "l18n", f"labels_{lang}.json")
    with open(path) as f:
        names = json.load(f)
    try:
        with open(os.path.join(models_dir, V3_NAMES_DIR, f"labels_{lang}.json")) as f:
            names = {**json.load(f), **names}
    except (OSError, ValueError):
        pass
    return names


def birdnet3_names():
    """BirdNET V3 name -> the name the station stores (config/birdnet-v3-names.json).

    V3 follows a newer list: the Eurasian Wren became Nannus troglodytes. Under
    that name it would start a second life in the database, without photo,
    history nor geographic filter. A missing table is an error: the engine must
    not write names it would have to correct later.
    """
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "config", "birdnet-v3-names.json")
    with open(path, encoding="utf-8") as f:
        return json.load(f)["names"]


def family(name):
    """Which of the three detectors a model name belongs to: 'perch',
    'birdnet3' or 'birdnet' (V1 and V2.4). server/lib/detectors.js says the same."""
    n = str(name or "").lower()
    if n.startswith("perch"):
        return "perch"
    return "birdnet3" if re.match(r"birdnet.*v3\.", n) else "birdnet"


# ---------------------------------------------------------------------------
# TFLite interpreter factory
# ---------------------------------------------------------------------------

def create_interpreter(model_path, num_threads=None, input_shape=None):
    """Create a TFLite interpreter, supporting both ai_edge_litert and tflite_runtime.

    input_shape: for a model whose file leaves the length of the sound open
    (BirdNET V3 says 1 sample). It is given before anything is prepared:
    ai-edge-litert 2.2 and later refuse to prepare a sound of 1 sample.
    """
    try:
        from ai_edge_litert.interpreter import Interpreter
    except ImportError:
        try:
            import tflite_runtime.interpreter as tflite
            Interpreter = tflite.Interpreter
        except ImportError:
            from tensorflow import lite as tflite
            Interpreter = tflite.Interpreter

    # TFLite raises a bare ValueError for a missing file, which main() cannot
    # tell from a transient failure — the service then restarted forever.
    if not os.path.exists(model_path):
        raise FileNotFoundError(errno.ENOENT, "model file not found", model_path)

    kwargs = {"model_path": model_path}
    if num_threads:
        kwargs["num_threads"] = num_threads
    interp = Interpreter(**kwargs)
    if input_shape:
        interp.resize_tensor_input(interp.get_input_details()[0]["index"], list(input_shape))
    interp.allocate_tensors()
    return interp


# ---------------------------------------------------------------------------
# Model classes
# ---------------------------------------------------------------------------

class MDataModel:
    """Geographic species filter using BirdNET metadata model."""

    def __init__(self, model_path, sf_thresh):
        self.interpreter = create_interpreter(model_path)
        inp = self.interpreter.get_input_details()
        out = self.interpreter.get_output_details()
        self._input_idx = inp[0]["index"]
        self._output_idx = out[0]["index"]
        self._sf_thresh = sf_thresh
        self._cache_key = None
        self._cached_list = None

    def get_species_list(self, labels, lat, lon, week):
        key = (lat, lon, week)
        if self._cache_key == key and self._cached_list is not None:
            return self._cached_list

        sample = np.expand_dims(np.array([lat, lon, week], dtype="float32"), 0)
        self.interpreter.set_tensor(self._input_idx, sample)
        self.interpreter.invoke()
        scores = self.interpreter.get_tensor(self._output_idx)[0]

        filtered = [
            labels[i].split("_")[0]
            for i, s in enumerate(scores)
            if s >= self._sf_thresh
        ]
        self._cache_key = key
        self._cached_list = filtered
        return filtered


class BirdNETv1Model:
    """BirdNET V1 (6K Global) model wrapper — has metadata input layer."""

    name = "BirdNET_6K_GLOBAL_MODEL"
    family = "birdnet"
    sample_rate = 48000
    chunk_duration = 3

    def __init__(self, models_dir, sensitivity, sf_thresh, mdata_version):
        model_path = os.path.join(models_dir, f"{self.name}.tflite")
        self.interpreter = create_interpreter(model_path)

        inp = self.interpreter.get_input_details()
        out = self.interpreter.get_output_details()
        self._input_idx = inp[0]["index"]
        self._mdata_idx = inp[1]["index"]
        self._output_idx = out[0]["index"]

        self.labels = load_labels(self.name, models_dir)
        self._sensitivity = max(0.5, min(1.0 - (sensitivity - 1.0), 1.5))
        self._mdata = None

    def set_meta_data(self, lat, lon, week):
        m = np.array([lat, lon, week], dtype=np.float32)
        if 1 <= m[2] <= 48:
            m[2] = math.cos(math.radians(m[2] * 7.5)) + 1
        else:
            m[2] = -1
        mask = np.ones(3, dtype=np.float32)
        if m[0] == -1 or m[1] == -1:
            mask = np.zeros(3, dtype=np.float32)
        if m[2] == -1:
            mask[2] = 0.0
        self._mdata = np.expand_dims(np.concatenate([m, mask]), 0)

    def predict(self, chunk):
        self.interpreter.set_tensor(self._input_idx, chunk[np.newaxis, :].astype(np.float32))
        if self._mdata is not None:
            self.interpreter.set_tensor(self._mdata_idx, self._mdata)
        self.interpreter.invoke()
        logits = self.interpreter.get_tensor(self._output_idx)[0]
        probs = 1.0 / (1.0 + np.exp(-self._sensitivity * logits))
        return sorted(zip(self.labels, probs), key=lambda x: x[1], reverse=True)

    def get_species_list(self, lat, lon, week):
        self.set_meta_data(lat, lon, week)
        return []


class BirdNETModel:
    """BirdNET V2.4 model wrapper (FP16 or FP32 weights)."""

    name = "BirdNET_GLOBAL_6K_V2.4_Model_FP16"
    family = "birdnet"
    sample_rate = 48000
    chunk_duration = 3

    _FP16 = "BirdNET_GLOBAL_6K_V2.4_Model_FP16"

    def __init__(self, models_dir, sensitivity, sf_thresh, mdata_version,
                 model_name=None):
        # Load the variant that was asked for. FP16 stays the fallback because
        # it ships with the repo, whereas FP32 needs a separate download.
        if model_name and model_name != self._FP16:
            if ("MData" not in model_name and os.path.exists(
                    os.path.join(models_dir, f"{model_name}.tflite"))):
                self.name = model_name
            else:
                log.warning("BirdNET model %s not available, using %s",
                            model_name, self._FP16)
        model_path = os.path.join(models_dir, f"{self.name}.tflite")
        self.interpreter = create_interpreter(model_path)

        inp = self.interpreter.get_input_details()
        out = self.interpreter.get_output_details()
        self._input_idx = inp[0]["index"]
        self._output_idx = out[0]["index"]

        # Both variants share one label list.
        label_owner = self.name
        if not os.path.exists(os.path.join(models_dir, f"{self.name}_Labels.txt")):
            label_owner = self._FP16
        self.labels = load_labels(label_owner, models_dir)
        self._sensitivity = max(0.5, min(1.0 - (sensitivity - 1.0), 1.5))

        # Load MData model for geographic filtering
        mdata_name = (
            "BirdNET_GLOBAL_6K_V2.4_MData_Model_FP16" if mdata_version == 1
            else "BirdNET_GLOBAL_6K_V2.4_MData_Model_V2_FP16"
        )
        mdata_path = os.path.join(models_dir, f"{mdata_name}.tflite")
        self.mdata = MDataModel(mdata_path, sf_thresh) if os.path.exists(mdata_path) else None
        if self.mdata is None:
            log.warning("[range] %s missing — geographic filter is off", mdata_path)

    def predict(self, chunk):
        self.interpreter.set_tensor(self._input_idx, chunk[np.newaxis, :].astype(np.float32))
        self.interpreter.invoke()
        logits = self.interpreter.get_tensor(self._output_idx)[0]
        probs = 1.0 / (1.0 + np.exp(-self._sensitivity * logits))
        return sorted(zip(self.labels, probs), key=lambda x: x[1], reverse=True)

    def get_species_list(self, lat, lon, week):
        if self.mdata:
            return self.mdata.get_species_list(self.labels, lat, lon, week)
        return []


class PerchModel:
    """Google Perch V2 model wrapper (FP32 or INT8)."""

    name = "Perch_v2"
    family = "perch"
    sample_rate = 32000
    chunk_duration = 5

    def __init__(self, models_dir, sensitivity, sf_thresh, mdata_version, model_name=None):
        if model_name:
            self.name = model_name
        # "int8" was the name of the variant now published as "dynint8"; old
        # configs and the setup wizard still refer to it.
        if (self.name.lower() == "perch_v2_int8" and not os.path.exists(
                os.path.join(models_dir, f"{self.name}.tflite"))):
            self.name = "perch_v2_dynint8"
        model_path = os.path.join(models_dir, f"{self.name}.tflite")
        self.interpreter = create_interpreter(model_path, num_threads=2)

        inp = self.interpreter.get_input_details()
        out = self.interpreter.get_output_details()
        self._input_idx = inp[0]["index"]
        # Perch output layer is index 3
        self._output_idx = out[3]["index"]

        self.labels = load_labels(self.name, models_dir)

        # Temperature from sensitivity
        self._temperature = max(0.25, 2.0 - float(sensitivity))
        log.info("Perch temperature=%.2f (sensitivity=%.2f)", self._temperature, sensitivity)

        # Bird-only filter — prefer variant-specific index, fallback to generic
        # ("Perch_v2_bird_indices.json"), then to the HF-release filename
        # ("bird_indices.json") for installs that didn't run the symlink step.
        idx_path = os.path.join(models_dir, f"{self.name}_bird_indices.json")
        if not os.path.exists(idx_path):
            idx_path = os.path.join(models_dir, "Perch_v2_bird_indices.json")
        if not os.path.exists(idx_path):
            idx_path = os.path.join(models_dir, "bird_indices.json")
        if os.path.exists(idx_path):
            with open(idx_path) as f:
                self._bird_indices = np.array(json.load(f), dtype=int)
            self._bird_labels = [self.labels[i] for i in self._bird_indices]
            log.info("Perch bird filter: %d / %d species", len(self._bird_indices), len(self.labels))
        else:
            self._bird_indices = None
            self._bird_labels = self.labels

        # MData geographic filter (reuses BirdNET labels)
        mdata_name = (
            "BirdNET_GLOBAL_6K_V2.4_MData_Model_FP16" if mdata_version == 1
            else "BirdNET_GLOBAL_6K_V2.4_MData_Model_V2_FP16"
        )
        mdata_path = os.path.join(models_dir, f"{mdata_name}.tflite")
        if os.path.exists(mdata_path):
            self.mdata = MDataModel(mdata_path, sf_thresh)
        else:
            self.mdata = None
        try:
            self._birdnet_labels = load_labels("BirdNET_GLOBAL_6K_V2.4_Model_FP16", models_dir)
        except OSError:
            self._birdnet_labels = None

        # Same bird, same name as BirdNET (see birdnet_names).
        self.renamed = birdnet_names(self._bird_labels, self._birdnet_labels or [], load_synonyms())
        if self.renamed:
            self._bird_labels = [self.renamed.get(label, label) for label in self._bird_labels]
            if self._bird_indices is None:
                self.labels = self._bird_labels
            log.info("Perch: %d species given their BirdNET name", len(self.renamed))
        self._known = frozenset(self._bird_labels)

    def knows(self, sci_name):
        """Whether Perch can name this species at all."""
        return sci_name in self._known

    def predict(self, chunk):
        self.interpreter.set_tensor(self._input_idx, chunk[np.newaxis, :].astype(np.float32))
        self.interpreter.invoke()
        logits = self.interpreter.get_tensor(self._output_idx)[0]

        # Filter to bird-only BEFORE softmax (avoids probability dilution
        # across insects, frogs, mammals etc.)
        if self._bird_indices is not None:
            bird_logits = logits[self._bird_indices]
            labels = self._bird_labels
        else:
            bird_logits = logits
            labels = self.labels

        # Temperature-scaled softmax on bird-only logits
        scaled = (bird_logits - np.max(bird_logits)) / self._temperature
        exp_x = np.exp(scaled)
        probs = exp_x / np.sum(exp_x)

        order = np.argsort(probs)[::-1]
        return [(labels[i], float(probs[i])) for i in order]

    def get_species_list(self, lat, lon, week):
        if self.mdata and self._birdnet_labels:
            return self.mdata.get_species_list(self._birdnet_labels, lat, lon, week)
        return []


class GeoModel:
    """Which species to expect at a place and week: BirdNET Geomodel V4.

    One line per output in the labels: BirdNET id, scientific name, common
    name. The id is what the audio model shares with it.
    """

    def __init__(self, models_dir):
        self.interpreter = create_interpreter(os.path.join(models_dir, f"{GEOMODEL}.tflite"))
        self._input_idx = self.interpreter.get_input_details()[0]["index"]
        self._output_idx = self.interpreter.get_output_details()[0]["index"]
        with open(os.path.join(models_dir, f"{GEOMODEL}_Labels.txt"), encoding="utf-8") as f:
            self.ids = {line.split("\t")[0]: i for i, line in enumerate(f) if line.strip()}
        self._key = self._scores = None

    def scores(self, lat, lon, week):
        if self._key != (lat, lon, week):
            self.interpreter.set_tensor(self._input_idx, np.array([[lat, lon, week]], dtype=np.float32))
            self.interpreter.invoke()
            self._scores = self.interpreter.get_tensor(self._output_idx)[0].copy()
            self._key = (lat, lon, week)
        return self._scores


class BirdNET3Model:
    """BirdNET+ V3.0 (get_birdnet_v3.py installs it).

    Not a drop-in for V2.4: 32 kHz, scores already between 0 and 1 (the
    sensitivity setting does not apply), other species names, insects, dogs
    and engines among its classes (only birds are kept), and its own
    geographic model.
    """

    name = "BirdNET_V3.0_Global_12K_FP16_pruned"
    family = "birdnet3"
    sample_rate = 32000
    chunk_duration = 3
    # A silent window can score 0.25 for some species in the pruned file.
    SILENCE = 1e-5

    def __init__(self, models_dir, sf_thresh=0.1, model_name=None):
        if model_name:
            self.name = model_name
        self.interpreter = create_interpreter(os.path.join(models_dir, f"{self.name}.tflite"), num_threads=2,
                                              input_shape=[1, self.sample_rate * self.chunk_duration])
        self._input_idx = self.interpreter.get_input_details()[0]["index"]
        labels = os.path.join(models_dir, f"{self.name}_Labels.csv")
        with open(labels, encoding="utf-8", newline="") as f:
            rows = list(csv.DictReader(f))
        # Two outputs, the scores and an embedding: told apart by their size.
        self._output_idx = next(o["index"] for o in self.interpreter.get_output_details()
                                if o["shape"][-1] == len(rows))
        self._birds = np.array([i for i, r in enumerate(rows) if r["taxon_group"] == "Aves"], dtype=int)
        stored = birdnet3_names()
        self.labels = [stored.get(rows[i]["scientific_name"], rows[i]["scientific_name"]) for i in self._birds]
        self._known = frozenset(self.labels)
        self._sf_thresh = float(sf_thresh)
        self._cached = None
        # Not optional: without it, V3 hears American owls in the Ardennes.
        self.geo = GeoModel(models_dir)
        self._places = np.array([self.geo.ids.get(rows[i]["birdnet_id"], -1) for i in self._birds], dtype=int)
        log.info("%s: %d birds out of %d classes, %d under their stored name",
                 self.name, len(self.labels), len(rows), len(stored))

    def knows(self, sci_name):
        return sci_name in self._known

    def predict(self, chunk):
        if not len(chunk) or float(np.max(np.abs(chunk))) < self.SILENCE:
            return []
        self.interpreter.set_tensor(self._input_idx, chunk[np.newaxis, :].astype(np.float32))
        self.interpreter.invoke()
        scores = self.interpreter.get_tensor(self._output_idx)[0][self._birds]
        return [(self.labels[i], float(scores[i])) for i in np.argsort(scores)[::-1]]

    def get_species_list(self, lat, lon, week):
        key = (lat, lon, week)
        if self._cached is None or self._cached[0] != key:
            s = self.geo.scores(lat, lon, week)
            # A bird the geographic model has no line for is not expected anywhere.
            ok = (self._places >= 0) & (s[self._places] >= self._sf_thresh)
            self._cached = (key, [self.labels[i] for i in np.flatnonzero(ok)])
        return self._cached[1]


# ---------------------------------------------------------------------------
# Factory
# ---------------------------------------------------------------------------

def get_model(model_name, models_dir, sensitivity=1.0, sf_thresh=0.03, mdata_version=2, sf_thresh_v3=0.1):
    """Factory: instantiate a model by name."""
    if family(model_name) == "birdnet3":
        return BirdNET3Model(models_dir, sf_thresh_v3, model_name=model_name)
    if model_name.startswith("perch_v2") or model_name in ("Perch_v2", "Perch_v2_int8"):
        return PerchModel(models_dir, sensitivity, sf_thresh, mdata_version,
                          model_name=model_name)
    elif model_name == "BirdNET_6K_GLOBAL_MODEL":
        return BirdNETv1Model(models_dir, sensitivity, sf_thresh, mdata_version)
    else:
        return BirdNETModel(models_dir, sensitivity, sf_thresh, mdata_version,
                            model_name=model_name)
