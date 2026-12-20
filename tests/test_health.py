"""Мониторинг автопроверки: задача о сбое после 3 неудач подряд и закрытие после успеха."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import health as H  # noqa: E402

OK, BAD = {"scrape": True, "news": True}, {"scrape": False, "news": True}


def run(results_seq):
    state, actions = {}, []
    for i, r in enumerate(results_seq):
        state, a = H.update(state, r, f"t{i}")
        actions.append(a)
    return state, actions


def test_single_failures_do_not_alert():
    _, actions = run([BAD, OK, BAD, BAD, OK])
    assert actions == [None] * 5


def test_three_in_a_row_opens_once_then_closes():
    state, actions = run([BAD, BAD, BAD, BAD, BAD, OK, OK])
    assert actions == [None, None, "open", None, None, "close", None]
    assert state["failures"] == 0 and not state["issue_open"]


def test_state_remembers_since_and_what_failed():
    state, _ = run([OK, BAD, {"scrape": False, "news": False}])
    assert state["failures"] == 2 and state["since"] == "t1" and state["failing"] == ["scrape", "news"]


def test_unreadable_scan_is_not_reported_as_unavailable_source():
    state, actions = run([BAD] * 3)
    state["since"] = "2026-12-19T12:27+03:00"
    assert actions == [None, None, "open"]
    title, body = H.failure_message(state, 'https://github.com', '2026-12-21,2026-12-22')
    assert '19.12.2026 в 12:27 МСК' in body
    assert '21.12.2026, 22.12.2026' in title and 'таблица не распознана' in body
    for dates in (None, '', 'not-a-date'):
        assert H.failure_message(state, 'log', dates)[0] == H.TITLE
    state, _ = run([{"scrape": False, "news": False}] * 3)
    title, body = H.failure_message(state, 'log', '2026-12-21')
    assert title == H.TITLE and 'новости' in body
