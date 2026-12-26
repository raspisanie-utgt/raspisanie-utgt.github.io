"""Полные ФИО преподавателей из PDF «Педагогический состав» (сохранённая копия)."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FIXD = Path(__file__).parent / "fixtures" / "data"  # замороженный снимок данных, а не живые data/
sys.path.insert(0, str(ROOT / "tools"))
import teachers as T  # noqa: E402

PDF = Path(__file__).parent / "fixtures" / "pedsostav_2026-09-10.pdf"


def test_full_names_from_pdf():
    full = T.full_names(PDF)
    assert len(full) == 23
    assert full[0] == "Абрамова Татьяна Юрьевна"
    assert "Черных Светлана Семёновна" in full and "Изъюрова Наталья Михайловна" in full


def test_match_short_names():
    full = T.full_names(PDF)
    assert T.match("Изъюрова Н.М.", full) == "Изъюрова Наталья Михайловна"
    assert T.match("Черных С.С.", full) == "Черных Светлана Семёновна"   # ё/е
    assert T.match("Канева О.В.", full) == "Канева Ольга Петровна"       # опечатка в отчестве в расписании
    assert T.match("Дудников В.Ю.", full) is None                        # нет в списке педсостава
    assert T.match("Ю.В.", full) is None


def test_every_11A_teacher_has_full_name():
    by_short = json.loads((FIXD / "teachers.json").read_text(encoding="utf-8"))["by_short"]
    sched = json.loads((FIXD / "groups" / "11a.json").read_text(encoding="utf-8"))
    for day in sched["days"].values():
        for e in day:
            assert not e["teacher"] or e["teacher"] in by_short, e["teacher"]


def test_manual_names_file(tmp_path):
    p = tmp_path / "teachers_manual.json"
    p.write_text(json.dumps({"Иванов И.И.": "Иванов Иван Иванович"}, ensure_ascii=False), encoding="utf-8")
    assert T.manual_names(p) == {"Иванов И.И.": "Иванов Иван Иванович"}
    assert T.manual_names(tmp_path / "нет-такого.json") == {}


def test_manual_teacher_survives_automatic_update():
    """Ручные правки (data/teachers_manual.json) накладываются поверх автоматических и их не затирает обновление."""
    manual = T.manual_names()
    assert manual["Топчий О.В."] == "Топчий Оксана Владимировна"
    # что было в педсоставе — перетирается ручной записью
    merged = T.apply_manual({"Топчий О.В.": "Топчий Оксана Олеговна"}, manual)
    assert merged["Топчий О.В."] == "Топчий Оксана Владимировна"
    # и в data/teachers.json то же имя, что и в ручном файле
    live = json.loads((ROOT / "data" / "teachers.json").read_text(encoding="utf-8"))["by_short"]
    assert live["Топчий О.В."] == manual["Топчий О.В."]


def test_downloaded_teacher_pdf_is_cleaned(tmp_path, monkeypatch):
    """The downloaded PDF is temporary, even if parsing raises."""
    from types import SimpleNamespace
    import pytest
    monkeypatch.setattr(T.tempfile, "tempdir", str(tmp_path))
    monkeypatch.setattr(T, "pdf_url", lambda: "https://example.test/teachers.pdf")
    monkeypatch.setattr(T.requests, "get", lambda *a, **k: SimpleNamespace(
        content=PDF.read_bytes(), raise_for_status=lambda: None))
    monkeypatch.setattr(T, "OUT", tmp_path / "teachers.json")
    monkeypatch.setattr(sys, "argv", ["teachers.py"])
    assert T.main() == 0
    assert json.loads(T.OUT.read_text(encoding="utf-8"))["teachers"] == T.full_names(PDF)
    assert list(tmp_path.iterdir()) == [T.OUT]
    # Simulate parser failure after it has opened the downloaded file.
    def invalid(path):
        assert Path(path).read_bytes() == PDF.read_bytes()
        raise ValueError("invalid test PDF")
    monkeypatch.setattr(T, "full_names", invalid)
    with pytest.raises(ValueError, match="invalid test PDF"):
        T.main()
    assert list(tmp_path.iterdir()) == [T.OUT]


def test_local_teacher_pdf_is_not_removed(tmp_path, monkeypatch):
    local = tmp_path / "local.pdf"
    local.write_bytes(PDF.read_bytes())
    monkeypatch.setattr(T, "OUT", tmp_path / "teachers.json")
    monkeypatch.setattr(sys, "argv", ["teachers.py", "--pdf", str(local)])
    assert T.main() == 0
    assert local.read_bytes() == PDF.read_bytes()
