"""Бот обратной связи: сообщения Telegram -> задачи GitHub (без сети)."""
import sys
from pathlib import Path

import pytest
import requests

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import tg_feedback as T  # noqa: E402


def msg(text, mid=1, chat=100, first="Аня", last=None, username="anya_secret"):
    return {"message_id": mid, "text": text, "chat": {"id": chat, "type": "private"},
            "from": {"first_name": first, "last_name": last, "username": username}}


def test_spam_rules():
    assert T.spam_reason("Заработок от 5000 в день, пиши") == "рекламные слова"
    assert T.spam_reason("заходи https://example.com") == "есть ссылка"
    assert T.spam_reason("ПОДПИСЫВАЙТЕСЬ СРОЧНО НА МЕНЯ ВСЕ") == "КАПСЛОК"
    assert T.spam_reason("ааааааааааааааааааа") == "повтор символов"
    assert T.spam_reason("В пятницу у 21-С стоит физика, а по факту химия") is None
    assert T.spam_reason("на сайте не та аудитория у 11-А, должна быть 2-18") is None
    # обычные слова — не реклама
    assert T.spam_reason("пара переходит на 3 урок, а ставка преподавателя тут ни при чём") is None
    assert T.spam_reason("в новостях про доходы техникума ошибка") is None


def test_issue_keeps_only_text_no_personal_data():
    title, body, labels = T.issue_for(msg("У 11-А завтра история в 2-10, а не в 2-18", chat=987654,
                                          first="Аня", last="Иванова"))
    assert title == "Telegram: У 11-А завтра история в 2-10, а не в 2-18"
    assert "> У 11-А завтра история в 2-10, а не в 2-18" in body
    for secret in ("Аня", "Иванова", "anya_secret", "987654", "tg-chat"):
        assert secret not in body
    assert labels == ["telegram"]


def test_phones_emails_mentions_in_text_are_hidden():
    title, body, _ = T.issue_for(msg("Пишите мне +7 912 345-67-89 или 8(912)3456789, anya@mail.ru, @anya_tg — "
                                     "у 21-С в 2-10 пара 3-4"))
    for secret in ("345-67-89", "3456789", "anya@mail.ru", "@anya_tg"):
        assert secret not in body and secret not in title
    assert body.count("[скрыто]") == 4 and "у 21-С в 2-10 пара 3-4" in body


def test_issue_long_title_and_spam_label():
    title, body, labels = T.issue_for(msg("Крипта! " + "очень длинный текст " * 10))
    assert title.endswith("…") and len(title) <= len("Telegram: ") + 61
    assert labels == ["telegram", "возможно спам"] and "похоже на спам" in body


def test_commands_and_empty_messages_are_not_issues():
    assert T.issue_for(msg("/start")) is None
    assert T.issue_for({"message_id": 1, "chat": {"id": 1, "type": "private"}, "photo": [{}]}) is None


class FakeBot:
    token = "offline-test-key"

    def __init__(self, updates):
        self.updates, self.calls = updates, []

    def call(self, method, **p):
        self.calls.append((method, p))
        return self.updates if method == "getUpdates" and "offset" not in p else True


class FakeRepo:
    def __init__(self):
        self.issues = []

    def ensure_labels(self):
        pass

    def published(self, marker, since):
        return any(body.endswith(marker) for body in getattr(self, "bodies", []))

    def create_issue(self, title, body, labels, assignees=()):
        self.issues.append((title, labels))
        self.bodies = getattr(self, "bodies", []) + [body]
        self.assignees = getattr(self, "assignees", []) + [list(assignees)]
        return len(self.issues)


def test_run_creates_issues_replies_and_acknowledges():
    updates = [
        {"update_id": 10, "message": msg("/start", mid=1, chat=1)},
        {"update_id": 11, "message": msg("/report Ошибка в расписании 31-А в среду", mid=2, chat=2)},
        {"update_id": 12, "message": msg("/report Пассивный доход, инвестиции t.me/xxx", mid=3, chat=3)},
        {"update_id": 13, "message": {"message_id": 4, "chat": {"id": 4, "type": "group"}, "text": "привет всем"}},
    ]
    bot, repo = FakeBot(updates), FakeRepo()
    assert T.run(bot, repo, log=lambda *_: None) == 1
    assert repo.issues == [("Telegram: Ошибка в расписании 31-А в среду", ["telegram"])]
    sent = [(p["chat_id"], p["text"]) for m, p in bot.calls if m == "sendMessage"]
    assert sent == [(1, T.GREETING), (2, T.THANKS)]  # спамеру не отвечаем, группы игнорируем
    for notice in (T.GREETING, T.THANKS):
        assert "без истории переписки" in notice
        assert "не сохраняет имя, аккаунт и номер чата" in notice
        assert "в одном сообщении" in notice
        assert "raspisanie.utgt@gmail.com" in notice
        assert "публичном списке задач" in notice
        assert "https://raspisanie-utgt.github.io/privacy.html" in notice
    assert bot.calls[-1] == ("getUpdates", {"offset": 14, "timeout": 0})


def test_each_message_is_a_separate_appeal_without_chat_history():
    updates = [
        {"update_id": 41, "message": msg("/report Ошибка в расписании", mid=1, chat=42)},
        {"update_id": 42, "message": msg("/report Ну что?", mid=2, chat=42)},
    ]
    bot, repo = FakeBot(updates), FakeRepo()
    assert T.run(bot, repo, log=lambda *_: None) == 2
    assert "Ну что?" not in repo.bodies[0]
    assert "Ошибка в расписании" not in repo.bodies[1]
    assert all("anya_secret" not in body for body in repo.bodies)
    assert [p["text"] for m, p in bot.calls if m == "sendMessage"] == [T.THANKS, T.THANKS]


def test_redelivery_after_failed_ack_does_not_repeat_issue_or_reply():
    class LostAck(FakeBot):
        def call(self, method, **params):
            if "offset" in params:
                raise RuntimeError("lost ack")
            return super().call(method, **params)

    updates = [{"update_id": 713268144, "message": msg("/report Кабинет в расписании", chat=970349)}]
    repo = FakeRepo()
    with pytest.raises(RuntimeError, match="lost ack"):
        T.run(LostAck(updates), repo)
    retry = FakeBot(updates)
    assert T.run(retry, repo) == 0
    assert len(repo.issues) == 1
    assert retry.calls[-1][1]["offset"] == 713268145
    assert not any(m == "sendMessage" for m, _ in retry.calls)
    assert all(value not in repo.bodies[0] for value in ("713268144", "970349", FakeBot.token))
    # Genuine new reports are not duplicates even if their text is identical.
    assert T.run(FakeBot([dict(updates[0], update_id=713268145)]), repo) == 1


def test_timeout_after_creation_and_failed_lookup_do_not_consume_or_duplicate():
    class Repo(FakeRepo):
        unavailable = False

        def published(self, marker, since):
            if self.unavailable:
                raise RuntimeError("lookup")
            return super().published(marker, since)

        def create_issue(self, *args, **kwargs):
            super().create_issue(*args, **kwargs)
            raise RuntimeError("timeout")

    bot, repo = FakeBot([{"update_id": 35, "message": msg("/report Проверить замену")}]), Repo()
    with pytest.raises(RuntimeError, match="timeout"):
        T.run(bot, repo)
    repo.unavailable = True
    with pytest.raises(RuntimeError, match="lookup"):
        T.run(bot, repo)
    assert all("offset" not in p for _, p in bot.calls)
    repo.unavailable = False
    assert T.run(bot, repo) == 0
    assert len(repo.issues) == 1


def test_published_includes_closed_and_paginates_but_ignores_forged_markers():
    class Session:
        def get(self, url, headers, params, timeout):
            from types import SimpleNamespace
            assert params["state"] == "all" and "since" in params
            page = params["page"]
            user = "github-actions[bot]" if page == 2 else "outsider"
            row = {"body": "текст\n\n<!-- mark -->", "user": {"login": user}, "state": "closed"}
            return SimpleNamespace(raise_for_status=lambda: None, json=lambda: [row],
                                   links={"next": {}} if page == 1 else {})

    repo = T.Repo("fake", "org/name", Session())
    assert repo.published("<!-- mark -->", 1700000000)
    assert not repo.published("<!-- different -->", 1700000000)


def test_run_without_updates_does_nothing():
    bot, repo = FakeBot([]), FakeRepo()
    assert T.run(bot, repo, log=lambda *_: None) == 0
    assert repo.issues == [] and len(bot.calls) == 1


def test_queue_delay_logs_only_age(monkeypatch):
    monkeypatch.setattr(T.time, "time", lambda: 2000)
    private = dict(msg("ошибка"), date=1300)
    group = dict(msg("чужое"), chat={"type": "group"}, date=100)
    logs = []
    T.run(FakeBot([{"update_id": 1, "message": private}, {"update_id": 2, "message": group}]),
          FakeRepo(), log=logs.append)
    assert logs[0] == "самое старое входящее сообщение ждало 700 с до опроса"


def test_telegram_transport_error_does_not_expose_token():
    token = "test-secret"

    class Session:
        def post(self, url, **options):
            response = requests.Response()
            response.status_code = 403
            response.url = url
            return response

    with pytest.raises(RuntimeError, match=r"^Telegram getUpdates: HTTP 403$") as failure:
        T.Bot(token, session=Session()).call("getUpdates")
    assert token not in str(failure.value)
    assert failure.value.__suppress_context__


def test_main_without_token_is_noop(monkeypatch, capsys):
    monkeypatch.delenv("TELEGRAM_BOT_TOKEN", raising=False)
    assert T.main() == 0
    assert "не задан" in capsys.readouterr().out


def test_failure_midway_acknowledges_only_processed():
    class Boom(FakeRepo):
        def create_issue(self, title, body, labels, assignees=()):
            if "второе" in title:
                raise RuntimeError("GitHub недоступен")
            return super().create_issue(title, body, labels, assignees)
    updates = [{"update_id": 20, "message": msg("/report первое сообщение", chat=1)},
               {"update_id": 21, "message": msg("/report второе сообщение", chat=2)}]
    bot, repo = FakeBot(updates), Boom()
    try:
        T.run(bot, repo, log=lambda *_: None)
    except RuntimeError:
        pass
    assert repo.issues == [("Telegram: первое сообщение", ["telegram"])]
    assert bot.calls[-1] == ("getUpdates", {"offset": 21, "timeout": 0})  # второе придёт снова


def test_real_messages_are_assigned_spam_is_not():
    updates = [{"update_id": 30, "message": msg("/report ошибка у 41-Д", chat=1)},
               {"update_id": 31, "message": msg("/report казино бонус", chat=2)}]
    bot, repo = FakeBot(updates), FakeRepo()
    T.run(bot, repo, log=lambda *_: None, assignee="owner")
    assert repo.assignees == [["owner"]]


def test_blocked_user_does_not_block_queue():
    """Человек заблокировал бота (ответ 403) — задача одна, сообщение подтверждено, очередь идёт дальше."""
    class Bot:
        token = FakeBot.token
        def __init__(self): self.offset = None
        def call(self, method, **k):
            if method == "getUpdates":
                if "offset" in k:
                    self.offset = k["offset"]
                    return []
                return [{"update_id": 7, "message": {"chat": {"id": 1, "type": "private"}, "text": "/report у 11-А не та аудитория"}}]
            if method == "sendMessage":
                raise RuntimeError("403 Forbidden: bot was blocked by the user")
    class Repo:
        issues = 0
        def ensure_labels(self): pass
        def published(self, marker, since): return False
        def create_issue(self, *a, **k):
            Repo.issues += 1
            return Repo.issues
    bot = Bot()
    assert T.run(bot, Repo(), log=lambda *_: None) == 1
    assert bot.offset == 8 and Repo.issues == 1

def test_only_explicit_public_reports_are_published():
    updates = [
        {"update_id": 60, "message": msg("Личное обращение", chat=1)},
        {"update_id": 61, "message": msg("/report звоните +7 912 345-67-89", chat=2)},
        {"update_id": 62, "message": msg("/report ошибка в кабинете 2-18", chat=3)},
    ]
    bot, repo = FakeBot(updates), FakeRepo()
    assert T.run(bot, repo, log=lambda *_: None) == 1
    assert len(repo.issues) == 1
    assert repo.issues[0][0] == "Telegram: ошибка в кабинете 2-18"
    assert [p["text"] for m, p in bot.calls if m == "sendMessage"] == [T.PUBLIC_OPT_IN, T.PRIVATE_NOTICE, T.THANKS]


@pytest.mark.parametrize("text", ["/report", "/report   ", "/reporter текст", "продолжение прошлого обращения"])
def test_missing_or_unrelated_consent_never_creates_issue(text):
    bot, repo = FakeBot([]), FakeRepo()
    assert T.handle(msg(text), bot, repo, lambda *_: None) is False
    assert repo.issues == []


@pytest.mark.parametrize("contact", ["name@example.org", "@private_user", "+7 912 345-67-89"])
def test_opt_in_does_not_publish_detected_contacts(contact):
    bot, repo, logs = FakeBot([]), FakeRepo(), []
    assert T.handle(msg("/report ошибка; " + contact), bot, repo, logs.append) is False
    assert repo.issues == [] and not any(contact in line for line in logs)
    assert bot.calls[-1][1]["text"] == T.PRIVATE_NOTICE


def test_explicit_multiline_report_preserves_text_but_not_sender():
    bot, repo = FakeBot([]), FakeRepo()
    assert T.handle(msg("/REPORT Ошибка у 11-А\nНе та аудитория"), bot, repo, lambda *_: None)
    assert len(repo.issues) == 1
    assert all(line in repo.bodies[0] for line in ("Ошибка у 11-А", "Не та аудитория"))
    assert "anya_secret" not in repo.bodies[0]


@pytest.mark.parametrize("field,entities", [("text", "entities"), ("caption", "caption_entities")])
def test_report_rejects_telegram_phone_before_public_issue(field, entities):
    # Fictional number. The existing local-number regexp does not match it.
    prefix, phone = "/report Ошибка у 31-Д ", "+1-202-555-0100"
    message = {"chat": {"type": "private", "id": 42}, field: prefix + phone, entities: [
        {"type": "bot_command", "offset": 0, "length": 7},
        {"type": "phone_number", "offset": len(prefix), "length": len(phone)},
    ]}
    bot, repo, logs = FakeBot([{"update_id": 101, "message": message}]), FakeRepo(), []
    assert T.run(bot, repo, logs.append) == 0
    assert not repo.issues and not getattr(repo, "bodies", [])
    assert not any(phone in line for line in logs)
    assert [p["text"] for m, p in bot.calls if m == "sendMessage"] == [T.PRIVATE_NOTICE]
    assert bot.calls[-1] == ("getUpdates", {"offset": 102, "timeout": 0})


def test_report_with_formatting_and_room_is_still_accepted():
    message = msg("/report Ошибка у 31-Д в 1-31")
    message["entities"] = [{"type": "bot_command", "offset": 0, "length": 7},
                           {"type": "bold", "offset": 8, "length": 6}]
    bot, repo = FakeBot([{"update_id": 102, "message": message}]), FakeRepo()
    assert T.run(bot, repo, lambda *_: None) == 1
    assert "1-31" in repo.bodies[0]
