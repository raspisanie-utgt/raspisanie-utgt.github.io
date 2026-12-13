from pathlib import Path

import numpy as np
from PIL import Image

import scraper


def test_small_rotation_recovers_full_real_grid():
    image = Image.open(Path(__file__).parent / 'fixtures/27.10.2026.png').convert('L')
    original, _, rows, columns, angle = scraper._recover_grid(image)
    assert angle == 0
    assert np.array_equal(np.asarray(original), np.asarray(image))
    rotated = image.rotate(1, Image.Resampling.BICUBIC, fillcolor=255)
    _, _, recovered_rows, recovered_columns, correction = scraper._recover_grid(rotated)
    assert correction != 0
    assert len(recovered_columns) == len(columns) == 5
    assert len(recovered_rows) >= len(rows)


def test_blank_image_does_not_become_table():
    _, _, rows, columns, angle = scraper._recover_grid(Image.new('L', (600, 800), 255))
    assert not rows and not columns and angle == 0


def test_compact_header_needs_both_labels_twice(monkeypatch):
    header = 'группа | урок | предмет | аудитория'
    lines = iter([header, header, header, '11-А | 1-2 | Физика | 1-1'])
    monkeypatch.setattr(scraper, '_small_line', lambda *args: next(lines))
    args = (None, [5, 65, 110, 340, 400], 10, 23)
    assert scraper._small_table_header(*args)
    assert not scraper._small_table_header(*args)


def test_compact_subject_never_guesses_code_cancellation_or_split(monkeypatch):
    name = 'МДК.02.01 Организация движения (по видам транспорта)'
    other = name.replace('02.01', '02.02')
    lines = iter([name, name, name, other, 'Отменить', name])
    monkeypatch.setattr(scraper, '_small_line', lambda *args: next(lines))
    args = (None, (5, 10, 450, 23), [name, other, 'Отменить'])
    assert scraper._compact_subject(*args, 'нечётко') == name
    assert scraper._compact_subject(*args, '') is None
    assert scraper._compact_subject(*args, '') is None
    assert scraper._compact_subject(*args, other) is None
    assert scraper._compact_subject(*args, 'Физика / немецкий') is None


def test_room_slash_spacing_is_not_a_reading_disagreement():
    known = {'1-14', '2-7'}
    assert scraper.snap_room('1-14 /2-7', known) == '1-14 / 2-7'
    assert scraper.snap_room('1-14/2-7', known) == '1-14 / 2-7'
    assert scraper.snap_room('1-14 /9-99', known) == '1-14 /9-99'
    assert scraper.snap_room('1-14 12-18', known) == '1-14 12-18'
