import datetime as dt

from PIL import Image

from tools import vk_zamena


def test_bold_text_above_actual_grid_keeps_the_date_band(tmp_path, monkeypatch):
    import numpy as np
    path = tmp_path / 'order.png'
    image = Image.new('L', (300, 400), 255)
    image.save(path)
    ink = np.zeros((400, 300), dtype=bool)
    ink[105, 10:291] = True
    ink[105:, [10, 290]] = True
    monkeypatch.setattr(vk_zamena.scraper, '_recover_grid',
                        lambda im: (im, ink, [70, 105, 120], [10, 50, 80, 260, 290], 0))
    monkeypatch.setattr(vk_zamena, 'ocr_text', lambda *args, **kwargs: '08 декабря 2026 года №93')
    correct = 'Внести изменения на 09.12.2026 года'
    lines = iter([correct, correct, correct, 'Изменения на 10.12.2026 года'])
    monkeypatch.setattr(vk_zamena.scraper, '_tesseract', lambda *args: next(lines))
    today = dt.date(2026, 12, 8)
    assert vk_zamena.date_from_image(path, today)[0] == '2026-12-09'
    assert vk_zamena.date_from_image(path, today)[0] is None


def test_small_header_needs_two_matching_dates(tmp_path, monkeypatch):
    path = tmp_path / 'test.png'
    Image.new('L', (100, 200), 255).save(path)
    readings = iter(['Подписано 18.11.2026', 'Подписано 18.11.2026',
                     'Занятия на 19.11.2026 года', 'Занятия на 19.11.2026 года'])
    monkeypatch.setattr(vk_zamena, 'ocr_text', lambda *args, **kwargs: next(readings))
    assert vk_zamena.date_from_image(path, dt.date(2026, 11, 18))[0] == '2026-11-19'


def test_conflicting_header_dates_are_not_chosen_arbitrarily(tmp_path, monkeypatch):
    path = tmp_path / 'test.png'
    Image.new('L', (100, 200), 255).save(path)
    readings = iter(['Подписано 18.11.2026', 'Подписано 18.11.2026',
                     'Занятия на 19.11.2026 года', 'Занятия на 20.11.2026 года'])
    monkeypatch.setattr(vk_zamena, 'ocr_text', lambda *args, **kwargs: next(readings))
    assert vk_zamena.date_from_image(path, dt.date(2026, 11, 18))[0] is None


def test_readable_full_page_date_does_not_need_recovery(tmp_path, monkeypatch):
    path = tmp_path / 'test.png'
    Image.new('L', (100, 200), 255).save(path)
    readings = iter(['Подписано 18.11.2026', 'Занятия на 19.11.2026 года'])
    monkeypatch.setattr(vk_zamena, 'ocr_text', lambda *args, **kwargs: next(readings))
    assert vk_zamena.date_from_image(path, dt.date(2026, 11, 18))[0] == '2026-11-19'
