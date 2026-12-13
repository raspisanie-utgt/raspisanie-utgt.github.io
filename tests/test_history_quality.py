import json

import build_site
from tools import archive


def test_history_keeps_original_and_distinguishes_failed_partial_and_verified(tmp_path, monkeypatch):
    folder = tmp_path / "data/archive"
    folder.mkdir(parents=True)
    monkeypatch.setattr(build_site, "ROOT", tmp_path)
    row = {"lessons": [3, 4], "subject": "Химия", "room": "2-7"}
    base = {"images": [{"file": "order.png"}], "all_changes": {"11-А": [row]}, "ocr_ok": True}
    cases = [
        dict(base, ocr_ok=False, retained_previous=True),
        dict(base, ocr_ok=False, all_changes={}),
        dict(base, ocr_uncertain=True),
        dict(base, week_doubt=True),
        dict(base, all_changes={"11-А": [dict(row, uncertain=True)]}),
        dict(base, all_changes={"?": [row]}),
        dict(base, checked_by_hand="служебная запись"),
        dict(base, all_changes={}),
        {"po_raspisaniyu": True, "images": [], "all_changes": {}, "ocr_ok": True},
        base,
    ]
    records = {f"2026-12-{n:02d}": archive.record(meta) for n, meta in enumerate(cases, 1)}
    archive.write_month(folder / "2026-12.json.gz", records)
    build_site.write_history(tmp_path / "out")
    raw = (tmp_path / "out/all.json").read_text(encoding="utf-8")
    days = json.loads(raw)["days"][::-1]
    assert [d["quality"] for d in days] == [
        "failed", "failed", "check", "check", "check", "check", "reviewed", "failed", "read", "read"
    ]
    assert days[0]["groups"] == {} and days[0]["images"] == ["order.png"]
    assert days[2]["groups"]["11-А"][0]["subject"] == "Химия"
    assert days[8]["po_raspisaniyu"]
    assert "служебная запись" not in raw
    assert archive.load_all(folder)["2026-12-01"]["all_changes"] == base["all_changes"]
