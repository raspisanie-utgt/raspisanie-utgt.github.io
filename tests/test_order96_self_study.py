import shutil
from pathlib import Path

import pytest
from PIL import Image

import scraper


def test_recheck_only_narrow_candidate_and_require_both_exact_reads(monkeypatch):
    im = Image.new("L", (500, 60), 255)
    reads = iter(["День самоподготовки", "ЛЕНЬ САМОПОЛГОТОВКИ"])
    monkeypatch.setattr(scraper, "read_binary_cell", lambda *args: next(reads))
    for other in ("История", "День самоподготовки?", "Отменить день самоподготовки"):
        assert not scraper._confirm_self_study(im, (5, 5, 480, 40), other)
    assert not scraper._confirm_self_study(im, (5, 5, 480, 40), "ЛЕНЬ САМОПОЛГОТОВКИ")


def test_conflicting_order_on_another_page_is_flagged():
    study = {"group": "31-А", "lessons": [], "subject": scraper.SELF_STUDY, "uncertain": False}
    lesson = dict(study, subject="История", lessons=[1, 2])
    scraper.check_with_schedule([{"rows": [study]}, {"rows": [lesson]}], "2026-12-12", schedules={}, past={})
    assert study["uncertain"] and study["review"]
    assert not lesson["uncertain"]


@pytest.mark.skipif(not shutil.which("tesseract"), reason="нет tesseract")
def test_order_96_uncropped_letters():
    original = Path(__file__).parent / "fixtures/order96.png"
    with Image.open(original) as image:
        assert scraper._confirm_self_study(image.convert("L"), (156, 652, 609, 669), "ЛЕНЬ САМОПОЛГОТОВКИ")
