import datetime as dt
import hashlib
import json
import os
from pathlib import Path

import pytest

from tools import vk_zamena


def existing_order(tmp_path, monkeypatch, **changes):
    photo = tmp_path / 'incoming.png'
    photo.write_bytes(b'test-image')
    day = '2026-11-19'
    monkeypatch.setattr(vk_zamena, 'date_from_image', lambda *args: (day, 'order'))
    meta = {'date': day, 'ocr_ok': True, 'ocr_uncertain': False,
            'ocr_group_doubt': False, 'week_doubt': False, 'groups_in_order': ['31-А'],
            'images': [{'sha1': hashlib.sha1(photo.read_bytes()).hexdigest()}]}
    meta.update(changes)
    target = tmp_path / (day + '.json')
    original = json.dumps(meta, ensure_ascii=False)
    target.write_text(original, encoding='utf-8')
    result = vk_zamena.publish([photo], out_dir=tmp_path, today=dt.date(2026, 11, 18), dry=True)
    assert target.read_text(encoding='utf-8') == original
    assert photo.read_bytes() == b'test-image'
    return result


def test_existing_uncertain_order_is_not_reported_as_verified(tmp_path, monkeypatch):
    result = existing_order(tmp_path, monkeypatch, ocr_uncertain=True)
    assert result['status'] == 'uncertain'
    assert result['published'] is True
    assert 'не подтверждено' in result['reason']


def test_different_photo_on_same_date_requires_review(tmp_path, monkeypatch):
    result = existing_order(tmp_path, monkeypatch, images=[{'sha1': 'different'}])
    assert result['status'] == 'uncertain'
    assert 'исправлением или дополнением' in result['reason']


def test_identical_verified_photo_is_already_published(tmp_path, monkeypatch):
    assert existing_order(tmp_path, monkeypatch)['status'] == 'already'


@pytest.mark.parametrize("flag", ["manual_outdated", "retained_previous"])
def test_identical_image_cannot_certify_superseded_data(tmp_path, monkeypatch, flag):
    assert existing_order(tmp_path, monkeypatch, **{flag: True})["status"] == "uncertain"


@pytest.mark.parametrize("scenario, expected", [
    ("same", None), ("uncertain", "не подтверждено"), ("number", "номер"),
    ("wrong_time", "время"), ("room", "аудитория"), ("lesson", "уроки"),
    ("subject", "предмет"), ("missing", "строк на сайте"), ("unknown", "номер"),
])
def test_compare_new_photo_without_replacing_published_order(tmp_path, monkeypatch, scenario, expected):
    day = "2026-12-26"
    saved = tmp_path / (day + "-1.png")
    saved.write_bytes(b"published image")
    photo = tmp_path / "input.jpg"
    photo.write_bytes(b"another photo")
    row = dict(lessons=[], time="13:00", room="1-30", subject="Экзамен", uncertain=False)
    original = dict(date=day, ocr_ok=True, ocr_uncertain=scenario == "uncertain",
                    groups_in_order=["31-С"], all_changes={"31-С": [row]},
                    checked_by_hand=scenario != "uncertain",
                    images=[dict(file=saved.name, sha1=hashlib.sha1(saved.read_bytes()).hexdigest())])
    target = tmp_path / (day + ".json")
    target.write_text(json.dumps(original), encoding="utf-8")
    before = {p.name: p.read_bytes() for p in tmp_path.iterdir()}
    candidate = dict(row, group="31-С")
    candidate.update({
        "wrong_time": {"time": "14:00"}, "room": {"room": "2-12"},
        "subject": {"subject": "Практика"}, "lesson": {"lessons": [3, 4]},
    }.get(scenario, {}))
    calls = []

    def recognize(path, *args, **kwargs):
        calls.append(path)
        return {"ok": True, "rows": [] if scenario == "missing" else [candidate]}

    def numbers(path):
        assert path in (photo, saved)
        if path == photo and scenario == "unknown":
            return []
        return ["109" if path == photo and scenario == "number" else "108"]

    monkeypatch.setattr(vk_zamena, "date_from_image", lambda *args: (day, ""))
    monkeypatch.setattr(vk_zamena, "order_numbers", numbers)
    monkeypatch.setattr(vk_zamena.scraper, "ocr_table", recognize)
    monkeypatch.setattr(vk_zamena.scraper, "check_with_schedule", lambda *args: None)
    monkeypatch.setattr(vk_zamena, "add_ai_suggestion", lambda *args: pytest.fail("unexpected external call"))
    result = vk_zamena.publish([photo], out_dir=tmp_path)
    assert calls == [photo]
    assert before == {p.name: p.read_bytes() for p in tmp_path.iterdir()}
    if expected is None:
        assert result["status"] == "already"
    else:
        assert result["status"] == "uncertain"
        assert expected in result["reason"]
        assert result["published"] is True


@pytest.mark.skipif(not os.environ.get("UTGT_ORDER108_PHOTO"), reason="Требуется локальная копия фото №108")
def test_private_photo_matches_verified_lesson_slots():
    # Фотография остаётся у владельца. Тест использует только локальное распознавание.
    photo = Path(os.environ["UTGT_ORDER108_PHOTO"])
    scraper = vk_zamena.scraper
    day = "2026-12-26"
    expected = json.loads(scraper.POPRAVKI.read_text(encoding="utf-8"))["days"][day]["all_changes"]
    assert vk_zamena.date_from_image(photo, dt.date(2026, 12, 25))[0] == day
    assert vk_zamena.order_numbers(photo) == ["108"]
    table = scraper.ocr_table(photo, scraper.subject_vocab())
    scraper.check_with_schedule([table], day, table["title"])
    result = scraper.all_group_changes([table])
    assert result.keys() == expected.keys()
    for group, rows in expected.items():
        def slots(items):
            return [(row["lessons"], row["time"], row["room"]) for row in items]
        assert slots(result[group]) == slots(rows), group
