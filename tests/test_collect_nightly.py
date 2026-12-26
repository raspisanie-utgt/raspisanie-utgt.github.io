from pathlib import Path
import subprocess
import sys
import pytest
from tools import nochnaya

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "tools" / "collect_nightly.py"

def create_parts(tmp_path):
    p = tmp_path / "parts"
    files = {
        "unit/00_testy.txt":"ИТОГ: проблем 0\n",
        "ocr/ocr-summary.txt":"01_ocr_targeted проблем: 0\n",
        "ocr/01_ocr_targeted.txt":"ocr log\n",
        "browser/svodka.txt":"04_vyorstka проблем: 0\n",
        "browser/04_vyorstka.txt":"ИТОГ: проблем 0\n",
        "browser/screenshot.png":"fixture",
    }
    for path, text in files.items():
        dest = p / path
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(text, encoding="utf-8")
    return p

def run_collect(tmp_path, parts, statuses):
    out = tmp_path / "out"
    result = subprocess.run([sys.executable, str(SCRIPT), str(parts), str(out), *statuses], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    return out, nochnaya.report(out, {"00_testy","01_ocr_targeted","04_vyorstka"})[0]

def test_clean_all_three_reports(tmp_path):
    out, total = run_collect(tmp_path, create_parts(tmp_path), ["success"]*4)
    assert total == 0
    assert (out / "screenshot.png").read_text() == "fixture"
    assert (out / "01_ocr_targeted.txt").read_text() == "ocr log\n"

@pytest.mark.parametrize("index,status", [(0,"failure"), (1,"cancelled"), (2,"skipped"), (3,"failure"), (0,"")])
def test_bad_result_never_allows_close(tmp_path,index,status):
    parts = create_parts(tmp_path)
    statuses = ["success"]*4
    statuses[index] = status
    assert run_collect(tmp_path, parts, statuses)[1] > 0

def test_missing_artifact_never_allows_close(tmp_path):
    parts = create_parts(tmp_path)
    (parts / "ocr" / "ocr-summary.txt").unlink()
    assert run_collect(tmp_path, parts, ["success"]*4)[1] > 0

def test_duplicate_report_never_allows_close(tmp_path):
    parts = create_parts(tmp_path)
    f = parts / "browser" / "svodka.txt"
    f.write_text(f.read_text() + "00_testy проблем: 0\n", encoding="utf-8")
    assert run_collect(tmp_path, parts, ["success"]*4)[1] > 0

def test_nonzero_original_test_never_allows_close(tmp_path):
    parts = create_parts(tmp_path)
    (parts / "unit" / "00_testy.txt").write_text("ИТОГ: проблем 1\n", encoding="utf-8")
    assert run_collect(tmp_path, parts, ["success"]*4)[1] > 0
