"""Данные расписаний без явных ошибок: пустых предметов, накладок, странных кабинетов и имён, опечаток."""
import sys
import json
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import check_data  # noqa: E402


def test_schedules_have_no_errors():
    groups = check_data.load_groups()
    errors, _, subjects = check_data.check_schedules(groups, set())
    assert errors == []
    assert check_data.typo_words(subjects) == []


def test_typo_detector_finds_letter_swaps():
    assert check_data.typo_words(["Безопасность жизнедеятельности", "Техническая безопансость"]) == [
        ("безопансость", "безопасность")]


def test_room_ok_two_rooms_and_auditorium():
    """Два кабинета через «/» (с пробелами и без) и «акт. зал» — нормальные значения."""
    assert check_data.room_ok("1-28 / 2-15")
    assert check_data.room_ok("1-14/2-7")
    assert check_data.room_ok("акт. зал")
    assert check_data.room_ok("2-7")
    assert not check_data.room_ok("1-28 / 2-15 / аудитория")
    assert not check_data.room_ok("1-28 / 2-15 / ???")


def test_practice_audit_uses_calendar_without_hiding_unknown_words(tmp_path, monkeypatch):
    monkeypatch.setattr(check_data, 'DATA', tmp_path)
    (tmp_path / 'zameny').mkdir()
    (tmp_path / 'calendar.json').write_text(json.dumps({'groups': {'31-А': {'periods': [
        {'type': 'praktika', 'name': 'Учебная практика: Монтаж устройств СЦБ и ЖАТ'}]}}}), encoding='utf-8')
    (tmp_path / 'zameny/2026-11-19.json').write_text(json.dumps({'date': '2026-11-19', 'ocr_ok': True,
        'all_changes': {'31-А': [
            {'subject': 'Учебная практика', 'room': '1-10'},
            {'subject': 'Учебная практика: выдуманная специальность', 'room': '1-10'}]}}), encoding='utf-8')
    _, warnings = check_data.check_zameny({'31-А': {'week_anchor': {'date': '2026-11-09', 'week': 2}}}, {'Математика'})
    unknown = [value for value in warnings if 'незнакомые слова' in value]
    assert len(unknown) == 1 and 'выдуманная' in unknown[0]


def test_order_only_titles_are_exact_and_missing_venue_is_only_for_an_event(tmp_path, monkeypatch):
    monkeypatch.setattr(check_data, 'DATA', tmp_path)
    (tmp_path / 'zameny').mkdir()
    (tmp_path / 'zameny/2026-12-09.json').write_text(json.dumps({
        'date': '2026-12-09', 'ocr_ok': True, 'all_changes': {'21-С': [
            {'subject': 'Мероприятие (парадная форма)', 'room': 'Место уточнить'},
            {'subject': 'Мероприятие', 'room': '1-34'},
            {'subject': 'День самоподготовки', 'room': ''},
            {'subject': 'Математика (КОНСУЛЬТАЦИЯ)', 'room': '1-9'},
            {'subject': 'Математика (консультация)', 'room': '1-9'},
            {'subject': 'Математика (КОНСУЛЬТАПИЯ)', 'room': '1-9'},
            {'subject': 'Математика', 'room': 'Место уточнить'},
            {'subject': 'Меропоиятие', 'room': '1-34', 'uncertain': True}]}
    }), encoding='utf-8')
    _, warnings = check_data.check_zameny({'21-С': {'week_anchor': {'date': '2026-11-09', 'week': 2}}}, {'Математика'})
    assert len(warnings) == 4
    assert any('незнакомые слова' in w and 'КОНСУЛЬТАПИЯ' in w for w in warnings)
    assert sum('странный кабинет' in w for w in warnings) == 1
    assert any('незнакомые слова' in w and 'Меропоиятие' in w for w in warnings)
    assert any('распознано неуверенно' in w for w in warnings)


def test_history_reports_just_the_missing_scan(tmp_path, monkeypatch):
    from tools import archive
    monkeypatch.setattr(check_data, "DATA", tmp_path)
    img = tmp_path / "archive/img"
    img.mkdir(parents=True)
    (img / "one.png").write_bytes(b"existing")
    archive.write_month(img.parent / "2026-11.json.gz", {"2026-11-07": {"images": ["one.png", "two.png"]}})
    warnings = check_data.check_archive_images()
    assert len(warnings) == 1 and "2026-11-07" in warnings[0] and "two.png" in warnings[0]
