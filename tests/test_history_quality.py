import hashlib
import json
from pathlib import Path

import build_site
import scraper
from tools import archive


def test_saved_review_checks_original_and_reaches_history_once(tmp_path, monkeypatch):
    z, a = tmp_path / "data/zameny", tmp_path / "data/archive"
    z.mkdir(parents=True)
    monkeypatch.setattr(build_site, "ROOT", tmp_path)
    date = "2026-12-16"
    source = z / f"{date}-1.png"
    source.write_bytes((Path(__file__).parent / "fixtures/order98.png").read_bytes())
    sha = hashlib.sha1(source.read_bytes()).hexdigest()
    path = z / (date + ".json")
    meta = {"date": date, "images": [{"file": source.name, "sha1": sha}], "title": "",
            "first_seen": "2026-12-15T16:36+03:00", "ocr_uncertain": True, "ocr_ok": True,
            "all_changes": {"11-П": [{"subject": "Меропоиятие", "uncertain": True}]}}
    path.write_text(json.dumps(meta), encoding="utf-8")
    reg = tmp_path / "review.json"
    checked = {"11-П": [{"subject": "Мероприятие", "time": "14:00", "lessons": [], "room": "1-34"}]}
    reg.write_text(json.dumps({"days": {date: {"images": [sha], "all_changes": checked}}}), encoding="utf-8")
    archive.update(z, a)
    messages = []
    scraper.apply_saved_reviews(z, reg, messages.append)
    scraper.apply_saved_reviews(z, reg, messages.append)
    saved = json.loads(path.read_text(encoding="utf-8"))
    assert len(messages) == 1 and saved["first_seen"] == meta["first_seen"]
    assert saved["all_changes"] == checked and not saved["ocr_uncertain"]
    # Сборка без обновления месячного архива всё равно показывает позднюю сверку.
    before = (a / "2026-12.json.gz").read_bytes()
    build_site.write_history(tmp_path / "preview", z)
    review, = json.loads((tmp_path / "preview/all.json").read_text(encoding="utf-8"))["days"]
    assert review["quality"] == "reviewed" and review["groups"]["11-П"][0]["subject"] == "Мероприятие"
    assert (a / "2026-12.json.gz").read_bytes() == before
    source.write_bytes(b"replaced")
    build_site.write_history(tmp_path / "replaced", z)
    original, = json.loads((tmp_path / "replaced/all.json").read_text(encoding="utf-8"))["days"]
    assert original["quality"] == "check"
    source.write_bytes((Path(__file__).parent / "fixtures/order98.png").read_bytes())
    archive.update(z, a)
    build_site.write_history(tmp_path / "out")
    day, = json.loads((tmp_path / "out/all.json").read_text(encoding="utf-8"))["days"]
    assert day["quality"] == "reviewed" and day["groups"]["11-П"][0]["subject"] == "Мероприятие"
    assert (tmp_path / "out/img" / source.name).is_file()
    for flags in [{"manual": True}, {"images": [{"file": source.name, "sha1": "b" * 40}]}, {}]:
        if not flags:
            source.write_bytes(b"replaced")
        original = json.dumps(dict(meta, **flags))
        path.write_text(original, encoding="utf-8")
        scraper.apply_saved_reviews(z, reg, messages.append)
        assert path.read_text(encoding="utf-8") == original


def test_reprocess_respects_saved_review_and_checks_local_scan(tmp_path, monkeypatch):
    day = "2026-12-16"
    image = tmp_path / (day + "-1.png")
    image.write_bytes(b"verified image")
    record = {"date": day, "images": [{"file": image.name, "sha1": hashlib.sha1(image.read_bytes()).hexdigest()}],
              "all_changes": {"11-А": [{"subject": "История"}]}}
    path = tmp_path / (day + ".json")

    def unexpected_ocr(*args, **kwargs):
        raise AssertionError("Проверенную запись или подменённый скан нельзя перераспознавать")

    monkeypatch.setattr(scraper, "ocr_table", unexpected_ocr)
    for checked, content in [(True, b"verified image"), (False, b"different image")]:
        image.write_bytes(content)
        original = json.dumps(dict(record, checked_by_hand=checked))
        path.write_text(original, encoding="utf-8")
        scraper.reprocess(tmp_path, vocab=["История"])
        assert path.read_text(encoding="utf-8") == original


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
