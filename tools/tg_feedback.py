"""Забирает новые сообщения из Telegram-бота обратной связи. Создаёт публичную задачу
только для явно подтверждённых обращений /report без распознанных контактов и спама.

Запускается из GitHub Actions (.github/workflows/feedback.yml). Нужны переменные:
  TELEGRAM_BOT_TOKEN — токен бота от @BotFather (секрет репозитория)
  GITHUB_TOKEN, GITHUB_REPOSITORY — выдаёт сам GitHub Actions

Задачи публичные: в них попадает только подтверждённый текст — без имени, @username
и id чата. При обнаружении телефонов, почты и @упоминаний публикация отклоняется;
фильтр не выявляет все возможные личные сведения. Id чата нужен лишь на время запуска,
чтобы сразу ответить «спасибо», и нигде не записывается — поэтому позже ответить человеку нельзя.
"""
import hmac
import os
import re
import sys
import time

import requests

TG = "https://api.telegram.org/bot{token}/{method}"
LABEL = "telegram"
SPAM_LABEL = "возможно спам"
# фразы, а не кусочки слов: «переходит», «ставка», «доходы» в обычном сообщении — не реклама
SPAM_WORDS = re.compile(
    r"(крипт|bitcoin|\bbtc\b|usdt|казино|инвестиц|пассивн\w* доход|заработ\w* (?:от|до|в день|без вложени)|"
    r"ставк\w* на спорт|бесплатн\w* деньг|подпис\w* на (?:мой |наш )?канал|переходи(?:те)? по ссылке|"
    r"промокод|скидк\w* \d|onlyfans|18\+)", re.I)
LINK = re.compile(r"(https?://|t\.me/|www\.|@\w{5,}bot\b)", re.I)

CONTEXT_NOTICE = ("Для защиты ваших данных бот не сохраняет имя, аккаунт и номер чата. "
                  "Автор сайта получает только отдельные сообщения, без истории переписки. "
                  "Продолжить диалог или ответить вам позже через бота нельзя.\n"
                  "Описывайте вопрос полностью в одном сообщении, даже если уже писали раньше. "
                  "Если нужен личный ответ, напишите на raspisanie.utgt@gmail.com.\n"
                  "Текст обращения, отправленного через /report, сохраняется в публичном списке задач проекта. Не указывайте личные данные.\n"
                  "Политика обработки данных: https://raspisanie-utgt.github.io/privacy.html")

GREETING = ("Привет! Это бот сайта с расписанием УТЖТ.\n"
            "Нашли ошибку или есть идея? Для публичного обращения отправьте /report и текст в одном сообщении.\n\n"
            + CONTEXT_NOTICE)
THANKS = ("Спасибо! Сообщение получено ✅\n"
          "Автор сайта рассмотрит ваше обращение.\n\n"
          + CONTEXT_NOTICE)
# личное в тексте сообщения: телефоны, почта, @упоминания
PRIVATE = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+|(?<!\w)@\w{3,}|(?:\+7|\b8)[\s(-]*\d{3}[\s)-]*\d{3}[\s-]*\d{2}[\s-]*\d{2}\b")
NOT_TEXT = "Пока принимаем только текстовые сообщения — опишите, пожалуйста, словами."
PUBLIC_OPT_IN = ("Сообщение не опубликовано. Чтобы отправить публичное обращение без личных данных, "
                 "напишите /report и весь текст в одном сообщении. "
                 "Для личного обращения: raspisanie.utgt@gmail.com.\n\n" + CONTEXT_NOTICE)
PRIVATE_NOTICE = ("Сообщение не опубликовано: в тексте обнаружены контактные данные. "
                  "Удалите их и отправьте /report с текстом заново или напишите на почту.\n\n" + CONTEXT_NOTICE)


def spam_reason(text):
    """Причина, по которой сообщение похоже на спам, или None."""
    if LINK.search(text):
        return "есть ссылка"
    if SPAM_WORDS.search(text):
        return "рекламные слова"
    letters = [c for c in text if c.isalpha()]
    if len(letters) >= 12 and sum(c.isupper() for c in letters) / len(letters) > 0.7:
        return "КАПСЛОК"
    if len(text) > 15 and len(set(text.replace(" ", ""))) <= 3:
        return "повтор символов"
    return None


def scrub(text):
    """Телефоны, почта и @упоминания -> «[скрыто]»."""
    return PRIVATE.sub("[скрыто]", text)


def issue_for(msg):
    """Сообщение Telegram -> (заголовок, текст, метки) или None, если задачу не создаём."""
    raw = (msg.get("text") or msg.get("caption") or "").strip()
    if not raw or raw.startswith("/"):
        return None
    text = scrub(raw)
    first_line = " ".join(text.split())[:60]
    title = "Telegram: " + first_line + ("…" if len(" ".join(text.split())) > 60 else "")
    quoted = "\n".join("> " + line for line in text.splitlines())
    body = f"{quoted}\n\n— сообщение в боте обратной связи (без данных отправителя)"
    labels = [LABEL]
    reason = spam_reason(raw)
    if reason:
        labels.append(SPAM_LABEL)
        body += f"\n\nАвтоматическая пометка: похоже на спам ({reason})."
    return title, body, labels


class Bot:
    def __init__(self, token, session=None):
        self.token, self.s = token, session or requests.Session()

    def call(self, method, **params):
        try:
            r = self.s.post(TG.format(token=self.token, method=method), json=params, timeout=30)
            r.raise_for_status()
            data = r.json()
        except requests.RequestException as error:
            # URL из исключения содержит токен бота.
            detail = f"HTTP {error.response.status_code}" if error.response is not None else type(error).__name__
            raise RuntimeError(f"Telegram {method}: {detail}") from None
        except ValueError:
            raise RuntimeError(f"Telegram {method}: неверный ответ") from None
        if not isinstance(data, dict) or not data.get("ok") or "result" not in data:
            code = data.get("error_code") if isinstance(data, dict) else None
            detail = f"код {code}" if isinstance(code, int) else "неверный ответ"
            raise RuntimeError(f"Telegram {method}: {detail}")
        return data["result"]


class Repo:
    def __init__(self, token, repo, session=None):
        self.repo, self.s = repo, session or requests.Session()
        self.h = {"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"}

    def ensure_labels(self):
        for name, color in ((LABEL, "2456c7"), (SPAM_LABEL, "b3261e")):
            r = self.s.post(f"https://api.github.com/repos/{self.repo}/labels", headers=self.h,
                            json={"name": name, "color": color}, timeout=30)
            if r.status_code not in (201, 422):  # 422 — метка уже есть
                r.raise_for_status()

    def published(self, marker, since):
        # A previous POST can succeed even when its HTTP response or Telegram ACK is lost.
        # Read the issue list directly (including closed reports), not the search index.
        params = {"state": "all", "per_page": 100, "sort": "created", "direction": "desc"}
        if type(since) is int and 0 < since <= time.time():
            params["since"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(max(0, since - 300)))
        for page in range(1, 11):
            r = self.s.get(f"https://api.github.com/repos/{self.repo}/issues", headers=self.h,
                           params=dict(params, page=page), timeout=30)
            r.raise_for_status()
            issues = r.json()
            if not isinstance(issues, list):
                raise RuntimeError("Не удалось проверить повтор обращения")
            for item in issues:
                if ("pull_request" not in item and item.get("user", {}).get("login") == "github-actions[bot]"
                        and (item.get("body") or "").rstrip().endswith(marker)):
                    return True
            if "next" not in r.links:
                return False
        raise RuntimeError("Проверка повтора обращения не завершена")

    def create_issue(self, title, body, labels, assignees=()):
        data = {"title": title, "body": body, "labels": labels}
        if assignees:
            data["assignees"] = list(assignees)
        r = self.s.post(f"https://api.github.com/repos/{self.repo}/issues", headers=self.h, json=data, timeout=30)
        r.raise_for_status()
        return r.json()["number"]


def run(bot, repo, log=print, assignee=None):
    updates = bot.call("getUpdates", timeout=0, allowed_updates=["message"])
    if not updates:
        log("новых сообщений нет")
        return 0
    received_at = int(time.time())
    dates = []
    for update in updates:
        msg = update.get("message") or {}
        date = msg.get("date")
        if msg.get("chat", {}).get("type") == "private" and type(date) is int and 0 < date <= received_at:
            dates.append(date)
    if dates:
        log(f"самое старое входящее сообщение ждало {received_at - min(dates)} с до опроса")
    repo.ensure_labels()
    created, done = 0, None
    try:
        for u in updates:
            created += handle(u.get("message"), bot, repo, log, assignee, u["update_id"])
            done = u["update_id"]
    finally:
        # подтверждаем Telegram только то, что уже обработано, — без дублей при сбое
        if done is not None:
            bot.call("getUpdates", offset=done + 1, timeout=0)
    log(f"обработано обновлений: {len(updates)}, создано задач: {created}")
    return created


def say(bot, chat, text, log):
    """Ответ человеку. Не вышло (заблокировал бота — 403) — не беда: задача уже создана, а сообщение
    иначе не подтвердилось бы Telegram и каждые 15 минут создавало бы такую же задачу снова."""
    try:
        bot.call("sendMessage", chat_id=chat, text=text)
    except Exception as e:  # noqa: BLE001
        log(f"не удалось ответить в чат: {e!r}")


def handle(msg, bot, repo, log, assignee=None, update_id=None):
    """Одно сообщение. True, если создана задача."""
    if not msg or msg.get("chat", {}).get("type") != "private":
        return False
    chat = msg["chat"]["id"]
    raw = (msg.get("text") or msg.get("caption") or "").strip()
    if raw.split(maxsplit=1)[:1] == ["/start"]:
        say(bot, chat, GREETING, log)
        return False
    match = re.fullmatch(r"/report(?:\s+([\s\S]+))?", raw, flags=re.I)
    if not match or not (match.group(1) or "").strip():
        if not raw:
            say(bot, chat, NOT_TEXT, log)
        elif not spam_reason(raw):
            say(bot, chat, PUBLIC_OPT_IN, log)
        return False
    text = match.group(1).strip()
    # Telegram may mark a phone number outside the formats covered by PRIVATE.
    has_phone = any(
        isinstance(entity, dict) and entity.get("type") == "phone_number"
        for field in ("entities", "caption_entities")
        for entity in (msg.get(field) or ())
    )
    if has_phone or PRIVATE.search(text):
        say(bot, chat, PRIVATE_NOTICE, log)
        return False
    issue = issue_for({"text": text})
    if issue is None:
        say(bot, chat, PUBLIC_OPT_IN, log)
        return False
    if SPAM_LABEL in issue[2]:
        return False
    if update_id is not None:
        # No chat ID, sender, raw Telegram ID or message text in the replay marker.
        data = f"utgt-report-v1:{update_id}:{msg.get('date', 0)}".encode("ascii")
        digest = hmac.digest(bot.token.encode(), data, "sha256").hex()
        marker = f"<!-- utgt-report:{digest} -->"
        if repo.published(marker, msg.get("date")):
            log("обращение уже зарегистрировано")
            return False
        title, body, labels = issue
        issue = title, body + "\n\n" + marker, labels
    number = repo.create_issue(*issue, assignees=[assignee] if assignee else [])
    log(f"создано обращение #{number}")
    say(bot, chat, THANKS, log)
    return True


def main():
    token = os.environ.get("TELEGRAM_BOT_TOKEN")
    if not token:
        print("TELEGRAM_BOT_TOKEN не задан — бот обратной связи ещё не настроен, пропускаю")
        return 0
    bot = Bot(token)
    repo = Repo(os.environ["GITHUB_TOKEN"], os.environ["GITHUB_REPOSITORY"])
    me = bot.call("getMe")
    hook = bot.call("getWebhookInfo")
    print(f"бот: @{me.get('username')}, ждут в очереди: {hook.get('pending_update_count', 0)}"
          + (", ВНИМАНИЕ: установлен вебхук — getUpdates не работает" if hook.get("url") else ""))
    if hook.get("url"):
        bot.call("deleteWebhook")  # сообщения забираем сами, вебхук мешает
    run(bot, repo, assignee=os.environ.get("FEEDBACK_ASSIGNEE") or None)
    return 0


if __name__ == "__main__":
    sys.exit(main())
