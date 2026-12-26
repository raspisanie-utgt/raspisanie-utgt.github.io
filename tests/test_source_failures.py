import sys

import pytest
import requests

import scraper
import vk_zamena
from tools import news


@pytest.mark.parametrize(("failure", "message"), [
    (403, "HTTP 403 (доступ запрещён)"),
    (404, "HTTP 404 (страница не найдена)"),
    (requests.Timeout("read"), "истекло время ожидания"),
    (requests.exceptions.SSLError("certificate"), "не удалось проверить HTTPS-сертификат"),
])
def test_official_source_failure_keeps_saved_data(failure, message, tmp_path, monkeypatch, capsys):
    called = []

    def get(*args, **kwargs):
        called.append("источник")
        if isinstance(failure, Exception):
            raise failure
        response = requests.Response()
        response.status_code = failure
        response.url = scraper.URL
        return response

    monkeypatch.setattr(sys, "argv", ["update"])
    monkeypatch.setattr(vk_zamena, "process_incoming", lambda: called.append("ВК"))
    monkeypatch.setattr(scraper, "apply_saved_reviews", lambda: None)
    monkeypatch.setattr(requests.Session, "get", get)
    monkeypatch.setattr(requests, "get", get)
    old_news = tmp_path / "news.json"
    old_news.write_bytes(b'{"items":[]}')
    monkeypatch.setattr(news, "OUT", old_news)
    old_order = tmp_path / "2026-11-11.json"
    old_order.write_bytes(b'{"manual":"checked"}')
    monkeypatch.setattr(scraper, "OUT_DIR", tmp_path)

    assert scraper.main() == news.main() == 1
    assert called == ["ВК", "источник", "источник"]
    assert old_news.read_bytes() == b'{"items":[]}'
    assert old_order.read_bytes() == b'{"manual":"checked"}'
    error = capsys.readouterr().err
    assert error.count(message) == 2


def test_only_failed_recognition_exports_the_order_date(tmp_path, monkeypatch):
    day = '2099-12-21'
    source = tmp_path / 'page.html'
    source.write_text('test', encoding='utf-8')
    out = tmp_path / 'step'
    monkeypatch.setenv('GITHUB_OUTPUT', str(out))
    monkeypatch.setattr(sys, 'argv', ['scraper.py', '--html', str(source)])
    monkeypatch.setattr(scraper, 'OUT_DIR', tmp_path)
    monkeypatch.setattr(vk_zamena, 'process_incoming', lambda: None)
    for name in ('write_index', 'fix_week_anchor', 'apply_saved_reviews'):
        monkeypatch.setattr(scraper, name, lambda: None)
    block = dict(date=day, section='ochnoe', images=['scan.png'])
    monkeypatch.setattr(scraper, 'parse_page', lambda _: [block])
    (tmp_path / f'{day}.json').write_text('{"images":[{}],"ocr_ok":false}', encoding='utf-8')
    monkeypatch.setattr(scraper, 'process_block', lambda *_: False)
    assert scraper.main() == 1
    assert out.read_text().strip() == 'ocr_dates=' + day

    def offline(*_):
        raise requests.ConnectionError()

    out.write_text('')
    monkeypatch.setattr(scraper, 'process_block', offline)
    assert scraper.main() == 1
    assert not out.read_text()
