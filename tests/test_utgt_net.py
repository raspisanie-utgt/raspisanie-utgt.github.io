"""Запасной путь к сайту техникума по http, когда https не отвечает (tools/utgt_net.py)."""
import sys
from pathlib import Path

import pytest
import requests

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import utgt_net  # noqa: E402


def test_fallback_to_http(monkeypatch):
    calls = []

    def fake(self, method, url, *a, **kw):
        calls.append(url)
        if url.startswith("https://utgt-pgups.ru"):
            raise requests.exceptions.ConnectTimeout("нет https")
        return "ok " + url
    monkeypatch.setattr(utgt_net, "_orig", fake)
    monkeypatch.setattr(utgt_net, "_https_dead", False)
    s = requests.Session()
    assert s.request("GET", "https://utgt-pgups.ru/zamena.html", timeout=60) == "ok http://utgt-pgups.ru/zamena.html"
    assert s.request("GET", "https://utgt-pgups.ru/img.png") == "ok http://utgt-pgups.ru/img.png"  # дальше сразу http
    assert calls == ["https://utgt-pgups.ru/zamena.html", "http://utgt-pgups.ru/zamena.html", "http://utgt-pgups.ru/img.png"]
    # другие сайты — как было
    assert s.request("GET", "https://api.github.com/x") == "ok https://api.github.com/x"
    assert not utgt_net.ours("https://utgt-pgups.ru.evil.com/x") and utgt_net.ours("https://www.utgt-pgups.ru/x")


def test_retry_https_after_both_connections_failed(monkeypatch):
    page = "https://utgt-pgups.ru/index.php?option=com_content&view=article&id=58"
    image = "https://utgt-pgups.ru/images/23-12-2026.png"
    calls = []

    def fake(self, method, url, **kw):
        calls.append(url)
        if len(calls) == 1:
            raise requests.ConnectionError("HTTPS disconnected")
        if len(calls) == 2:
            raise requests.ConnectTimeout("HTTP unavailable")
        return "ok"

    monkeypatch.setattr(utgt_net, "_orig", fake)
    monkeypatch.setattr(utgt_net, "_https_dead", False)
    monkeypatch.setattr("time.sleep", lambda _: None)
    assert requests.get(page, timeout=60) == "ok"
    assert requests.get(image, timeout=60) == "ok"
    assert calls == [page, page.replace("https:", "http:"), page, image]


@pytest.mark.parametrize("method, path", [("GET", "images/23-12-2026.png"), ("HEAD", "bells.pdf")])
def test_saved_http_preference_is_not_permanent(monkeypatch, method, path):
    calls = []

    def fake(self, method, url, **kw):
        calls.append(url)
        if url.startswith("http:"):
            raise requests.ConnectTimeout()
        return "ok"

    monkeypatch.setattr(utgt_net, "_orig", fake)
    monkeypatch.setattr(utgt_net, "_https_dead", True)
    source = "https://utgt-pgups.ru/" + path
    assert requests.request(method, source, timeout=45) == "ok"
    assert calls == [source.replace("https:", "http:"), source]
    assert not utgt_net._https_dead


def test_outage_is_bounded_and_still_reported(monkeypatch):
    calls = []

    def fake(self, method, url, **kw):
        calls.append((url, kw["timeout"]))
        raise requests.ConnectTimeout()

    monkeypatch.setattr(utgt_net, "_orig", fake)
    monkeypatch.setattr(utgt_net, "_https_dead", False)
    monkeypatch.setattr("time.sleep", lambda _: None)
    with pytest.raises(requests.ConnectTimeout):
        requests.get("https://utgt-pgups.ru/images/23-12-2026.png", timeout=(5, 45))
    assert len(calls) == 4
    assert all(timeout == (5, 45) for _, timeout in calls)
    assert not utgt_net._https_dead


def test_no_retry_for_http_status_or_write(monkeypatch):
    calls = []

    def fake(self, method, url, **kw):
        calls.append(url)
        if method.upper() == "POST":
            raise requests.ConnectionError()
        response = requests.Response()
        response.status_code = 403
        return response

    monkeypatch.setattr(utgt_net, "_orig", fake)
    monkeypatch.setattr(utgt_net, "_https_dead", False)
    page = "https://utgt-pgups.ru/index.php"
    assert requests.get(page).status_code == 403
    with pytest.raises(requests.ConnectionError):
        requests.post(page)
    assert calls == [page, page]
