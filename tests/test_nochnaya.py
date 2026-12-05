from tools import nochnaya


def test_reports_preserve_ocr_failures(tmp_path):
    (tmp_path / "svodka.txt").write_text(
        "04_vyorstka проблем: 0\n00_testy проблем: 0\n01_ocr_targeted проблем: 2\n",
        encoding="utf-8",
    )
    total, _ = nochnaya.report(tmp_path, {"04_vyorstka", "00_testy", "01_ocr_targeted"})
    assert total == 2


def test_missing_or_duplicate_report_never_passes(tmp_path):
    expected = {"04_vyorstka", "00_testy", "01_ocr_targeted"}
    assert nochnaya.report(tmp_path, expected)[0] > 0
    (tmp_path / "svodka.txt").write_text(
        "04_vyorstka проблем: 0\n00_testy проблем: 0\n04_vyorstka проблем: 0\n",
        encoding="utf-8",
    )
    total, report = nochnaya.report(tmp_path, expected)
    assert total == 2
    assert "01_ocr_targeted" in report and "Дубли строк" in report


def test_clean_complete_report_passes(tmp_path):
    (tmp_path / "svodka.txt").write_text(
        "04_vyorstka проблем: 0\n00_testy проблем: 0\n01_ocr_targeted проблем: 0\n",
        encoding="utf-8",
    )
    assert nochnaya.report(tmp_path, {"04_vyorstka", "00_testy", "01_ocr_targeted"})[0] == 0


def test_cli_exits_nonzero_for_incomplete_report_without_api(tmp_path, monkeypatch):
    monkeypatch.delenv("GITHUB_TOKEN", raising=False)
    monkeypatch.delenv("GITHUB_REPOSITORY", raising=False)
    assert nochnaya.main(tmp_path) == 1
