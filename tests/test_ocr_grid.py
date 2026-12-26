from pathlib import Path
import shutil

import numpy as np
import pytest
from PIL import Image

import scraper


def test_photo_header_requires_two_complete_readings(monkeypatch):
    correct = "группа | урок | наименование лисциилины | аудитория"
    for other in (correct, "группа | урок | математика | 2-15", "11-С | 3-6 | отменить |", ""):
        reads = iter([correct, other])
        monkeypatch.setattr(scraper, "_small_line", lambda *args: next(reads))
        assert scraper._photo_table_header(None, [1, 21, 41, 101, 121], 4, 29) == (other == correct)


def test_small_rotation_recovers_full_real_grid():
    image = Image.open(Path(__file__).parent / 'fixtures/zameny/2026-10-27-1.png').convert('L')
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


def test_tiny_hall_needs_matching_reads(monkeypatch):
    readings = iter(['актовый', '2-18'])
    monkeypatch.setattr(scraper, 'read_binary_cell', lambda *args: next(readings))
    monkeypatch.setattr(scraper, '_small_line', lambda *args: 'неясно')
    assert not scraper._confirm_hall(Image.new('L', (60, 12), 255), (0, 0, 59, 11), True)


@pytest.mark.skipif(not shutil.which('tesseract'), reason='нет tesseract')
def test_small_order_93_time_lesson_range_and_room():
    # First three printed rows. Do not mix in the later message on the dress code.
    with Image.open(Path(__file__).parent / 'fixtures/order93.png') as source:
        image = source.convert('L').crop((0, 161, source.width, 215))
    table = scraper._read_table(image, scraper.subject_vocab(), scraper.known_rooms(), False, False)
    assert table['ok'] and table['compact_recovery']
    assert [(r['group'], r['time'], r['lessons'], r['room']) for r in table['rows']] == [
        ('11-П', '09:00', [], '1-34'),
        ('11-П', None, [3, 4], '2-18'),
        ('11-П', None, [7, 8, 9, 10], '1-28'),
    ]
