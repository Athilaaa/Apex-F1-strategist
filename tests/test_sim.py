"""Engine tests: the NumPy engine must agree with the browser engine (web/sim.js)."""
import json
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from apex import sim  # noqa: E402

DATA = ROOT / "web" / "data.js"
pytestmark = pytest.mark.skipif(not DATA.exists(), reason="run scripts/export_web.py first")


def races():
    txt = DATA.read_text()
    return json.loads(txt[txt.index("=") + 1:].rstrip().rstrip(";"))["races"]


def test_snapshot_never_sees_the_future():
    r = races()[0]
    snap = sim.snapshot(r, 20)
    for c in snap["cars"]:
        assert all(row[1] is None or row[1] <= snap["cutoff"] + 1e-6 for row in c["seen"])


def test_all_options_share_randomness_and_valid_positions():
    r = races()[0]
    snap = sim.snapshot(r, 15)
    res = sim.simulate(r, snap, [sim.Plan(), sim.Plan(target=snap["cars"][0]["n"], box=1)], 200)
    n = len(snap["cars"])
    for pos in res:
        assert pos.shape == (200, n)
        assert (np.sort(pos, axis=1) == np.arange(1, n + 1)).all()   # every sim is a valid finishing order


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed")
def test_python_engine_matches_browser_engine():
    r = races()[0]
    snap = sim.snapshot(r, 20)
    tgt = snap["cars"][min(3, len(snap["cars"]) - 1)]["n"]
    py = [x["mean"] for x in sim.evaluate(r, snap, tgt, n_sims=3000, seed=5)]
    js = subprocess.run(["node", "-e", f"""global.window=global;require('{DATA.as_posix()}');
      const S=require('{(ROOT / 'web' / 'sim.js').as_posix()}');const r=window.APEX_DATA.races.find(x=>x.key==={r['key']});
      const o=S.evaluate(r,S.snapshot(r,20),{tgt},[{{id:'STAY'}},{{id:'BOX',comp:0}},{{id:'BOX',comp:1}},{{id:'BOX',comp:2}}],3000,9);
      console.log(JSON.stringify(o.map(x=>x.mean)))"""], capture_output=True, text=True, check=True).stdout
    assert np.allclose(py, json.loads(js), atol=0.2)
