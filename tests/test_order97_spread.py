import shutil
from pathlib import Path

import pytest
from PIL import Image

import scraper


SPREAD = Path(__file__).parent / "fixtures/order97-spread.png"


def test_spread_grids_are_independent():
    left, right = scraper._side_by_side(Image.open(SPREAD).convert("L"))
    assert left.width + right.width == 1241
    for page in left, right:
        _, _, rows, columns, _ = scraper._recover_grid(page)
        assert len(columns) == 5
        assert rows[-1] == (798 if page is left else 491)
    assert scraper._side_by_side(left.crop((0, 238, left.width, 500))) is None


@pytest.mark.parametrize("right", [
    {"ok": False, "rows": []},
    {"ok": True, "title": "Вторник, 1-я неделя", "rows": [{"group": "41-С"}]},
])
def test_incomplete_or_conflicting_spread_is_not_a_valid_order(monkeypatch, right):
    results = iter([{"ok": True, "title": "Понедельник, 1-я неделя", "rows": [{"group": "11-А"}]}, right])
    monkeypatch.setattr(scraper, "_read_table", lambda *args: next(results))
    table = scraper.ocr_table(SPREAD)
    assert not table["ok"] and not table["rows"]


def test_language_order_requires_agreement(monkeypatch):
    image = Image.open(SPREAD).convert("L")
    box = (781, 394, 1145, 421)
    name = "Иностранный язык в профессиональной деятельности"
    vocab = [name + " (немецкий)", name + " (английский)"]
    original = name + " ({немепкия/автлняский)"
    readings = [name + " (немепкий/английский)"]
    for pair, expected in [("(немецкий/английский)", " / ".join(vocab)),
                           ("(английский/немецкий)", None), ("(немецкий/французский)", None)]:
        monkeypatch.setattr(scraper, "_tesseract", lambda *args: pair)
        assert scraper._read_language_lines(image, box, vocab, original, readings) == expected


@pytest.mark.skipif(not shutil.which("tesseract"), reason="нет tesseract")
def test_order97_both_pages_without_manual_override():
    table = scraper.ocr_table(SPREAD, scraper.subject_vocab())
    assert table["ok"] and len(table["rows"]) == 47
    assert table["box"][0] == 26 and table["box"][2:4] == [1213, 798]
    changes = scraper.all_group_changes([table])
    assert list(changes) == scraper.KNOWN_GROUPS
    assert [(r["lessons"], r["subject"]) for r in changes["11-А"]] == [
        ([0], "Отменить"), ([1, 2], "Отменить"), ([5, 6], "Отменить")]
    assert changes["31-С"][0]["time"] == "08:30" and changes["31-С"][0]["room"] == "1-24"
    assert changes["41-С"][-1]["lessons"] == [9, 10] and changes["41-С"][-1]["room"] == "1-9"
    assert [r["lessons"] for r in changes["31-Д"][1:]] == [[1, 2, 3], [4, 5, 6]]
    assert all(r["uncertain"] for r in changes["31-Д"][1:])
