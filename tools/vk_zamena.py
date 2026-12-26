"""Замена, присланная в беседу ВК: фото -> распознавание -> файл дня -> сайт.

Кто что делает:
  * бот домашки (dz-bot, скрипт Гугла) ловит в беседе «Помощник 11-А» фото с словом
    «замена»/«распоряжение», кладёт картинку в репозиторий сайта (data/vk-incoming/)
    и запускает проверку сайта на GitHub;
  * эта проверка (scraper.py -> process_incoming) распознаёт картинку и, если всё прочиталось
    уверенно, публикует замену: data/zameny/<дата>.json и <дата>-1.png, список дней (index.json);
  * что получилось — пишется в data/vk-results.json и в старый data/vk-result.json для бота,
    а если распозналось сомнительно — ещё и открывает задачу в GitHub.

Дата замены — только с картинки («... на 06.11.2026 года»), как решил владелец.
Распознавание — тем же кодом, что и ежечасная проверка сайта (scraper.ocr_table).

Запуск вручную (для проверки):

    python tools/vk_zamena.py --file data/zameny/2026-11-06-1.png
    python tools/vk_zamena.py --url https://vk.com/photo-... --msg 12345
"""
import argparse
import datetime as dt
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import requests  # noqa: E402

import scraper  # noqa: E402
import vk_ai  # noqa: E402

# месяцы распоряжения словами: «на 6 ноября 2026 года»
MONTHS = {"январ": 1, "феврал": 2, "март": 3, "апрел": 4, "май": 5, "мая": 5, "мае": 5,
          "июн": 6, "июл": 7, "август": 8, "сентябр": 9, "октябр": 10, "ноябр": 11, "декабр": 12}
MONTH_WORD = "|".join(sorted(MONTHS, key=len, reverse=True))
LABEL = "замена из ВК"
# сколько фото одного распоряжения берём (второй лист — продолжение таблицы)
MAX_PHOTOS = 3
# папка, куда бот кладёт присланные фото (в репозитории)
INCOMING = "vk-incoming"
REVIEW = "vk-review"
RESULT_QUEUE = "vk-results.json"
RESULT_BACKUP = "vk-results.backup.json"
TEXT_LIMIT = 1200
ISSUE_BODY_BYTES = 60000
LEGACY_REASON_BYTES = 52000  # запас под заголовок, группы и text в действующем боте
AI_REPORT_MARKER = "\n\nРасшифровка ИИ:\n"


# ---------- дата замены с картинки ----------

def _norm(text):
    """Текст в одну строку, без неразрывных пробелов."""
    return " ".join(str(text).replace("\u00a0", " ").split())


def _date(y, m, d):
    try:
        return dt.date(y, m, d)
    except ValueError:
        return None


def _month_num(word):
    for k, v in MONTHS.items():
        if word.startswith(k):
            return v
    return None


def find_dates(text):
    """Все даты в тексте: [(дата, стоит ли перед датой «на»)] — по порядку появления."""
    t = _norm(text).lower()
    found = []
    for m in re.finditer(r"\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b", t):
        d = _date(int(m.group(3)), int(m.group(2)), int(m.group(1)))
        if d:
            found.append((m.start(), d))
    for m in re.finditer(r"\b(\d{1,2})\s+(" + MONTH_WORD + r")[а-яё]*\s+(\d{4})\b", t):
        mon = _month_num(m.group(2))
        d = _date(int(m.group(3)), mon, int(m.group(1))) if mon else None
        if d:
            found.append((m.start(), d))
    found.sort()
    out = []
    for pos, d in found:
        before = t[max(0, pos - 40):pos]
        out.append((d, bool(re.search(r"(?:^|[\s,;:])на\s+$", before))))
    return out


def _header_dates(text):
    """Даты шапки листа: «09 ноября 2026 года № 68» — день подписания распоряжения, а не день замены."""
    t = _norm(text).lower()
    out = set()
    for m in re.finditer(r"\b(\d{1,2})\s+(" + MONTH_WORD + r")[а-яё]*\s+(\d{4})\s*(?:года|г\.?)?\s*№", t):
        mon = _month_num(m.group(2))
        d = _date(int(m.group(3)), mon, int(m.group(1))) if mon else None
        if d:
            out.add(d)
    for m in re.finditer(r"\b(\d{1,2})\.(\d{1,2})\.(\d{4})\s*(?:года|г\.?)?\s*№", t):
        d = _date(int(m.group(3)), int(m.group(2)), int(m.group(1)))
        if d:
            out.add(d)
    return out


def date_from_text(text, today=None, strict=False):
    """Дата замены из текста распоряжения.

    Так записана дата замены: «... на 06.11.2026 года» (числом или словами) — берём такую дату.
    Если «на» нет, берём последнюю дату в тексте, но не дату шапки («09 ноября 2026 года № 68»).
    С strict=True берём только дату с «на».
    Дата вне диапазона (30 дней назад .. 45 дней вперёд) не подходит — значит, прочитали не то.
    """
    today = today or dt.datetime.now(scraper.TZ).date()
    cands = find_dates(text)
    if not cands:
        return None
    pref = [d for d, na in cands if na]
    if pref:
        pick = pref[-1]
    elif strict:
        return None
    else:
        head = _header_dates(text)
        rest = [d for d, na in cands if d not in head]
        if not rest:
            return None
        pick = rest[-1]
    if not (today - dt.timedelta(days=30) <= pick <= today + dt.timedelta(days=45)):
        return None
    return pick.isoformat()


def ocr_text(path, psm=6, lang="rus"):
    """Распознанный текст картинки (tesseract)."""
    r = subprocess.run(["tesseract", str(path), "-", "-l", lang, "--psm", str(psm)],
                       capture_output=True, encoding="utf-8", check=True)
    return r.stdout


def date_from_image(path, today=None):
    """Дата замены с картинки распоряжения и весь распознанный текст.

    Сначала верхняя часть листа: берём оттуда только дату после «на» (строка «... на 10.11.2026 года»).
    Если строка не прочиталась — весь лист. Дату шапки («09 ноября 2026 года № 68») за дату замены
    не принимаем: на неё когда-то могла уже быть замена, и бот молча сказал бы «уже есть».
    """
    from PIL import Image
    with Image.open(path) as src:
        im = src.convert("RGB")
        top = im.crop((0, 0, im.width, int(im.height * 0.5)))
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "top.png"
            top.save(p)
            text = ocr_text(p)
            date = date_from_text(text, today, strict=True)
            if date:
                return date, text
            whole_text = ocr_text(path, psm=3)
            whole_date = date_from_text(whole_text, today, strict=True)
            if whole_date:
                return whole_date, whole_text
            # На наклонённых и мелких снимках сначала восстанавливаем печатную строку
            # с датой занятий. Дата подписания не заменяет потерянную дату после «на».
            from PIL import ImageOps
            prepared, ink, borders, columns, _ = scraper._recover_grid(im.convert("L"))
            bottom = min(int(prepared.height * 0.5), borders[0]) if borders and borders[0] > 40 else int(prepared.height * 0.5)
            header = ImageOps.autocontrast(prepared.crop((0, 0, prepared.width, bottom)))
            header = header.resize((header.width * 2, header.height * 2), Image.Resampling.LANCZOS)
            header.save(p)
            readings = [ocr_text(p, psm=mode) for mode in (6, 11)]
            dates = [date_from_text(value, today, strict=True) for value in readings]
            if dates[0] and dates[0] == dates[1]:
                return dates[0], "\n".join(readings)
            if dates[0] and dates[1] and dates[0] != dates[1]:
                return None, "\n".join(readings)
            # В мелкой печати жирная строка над датой иногда принимается за границу сетки.
            # Берём только полосу до подтверждённой линейки, без строк самих замен.
            if len(columns) == 5 and borders and prepared.width < 800:
                left, right = columns[0], columns[-1]
                rule = next((y for y in borders[:6] if 40 < y < prepared.height // 2 and
                             ink[y, left:right].mean() >= 0.9 and
                             all(ink[y:y + 8, x].mean() >= 0.75 for x in (left, right))), None)
                if rule and rule > bottom:
                    band = prepared.crop((0, max(0, rule - 46), prepared.width, rule))
                    lines = [scraper._tesseract(ImageOps.expand(band.resize(
                        (band.width * k, band.height * k), Image.Resampling.LANCZOS), 12, 255), 6) for k in (3, 5)]
                    found = [date_from_text(line, today, strict=True) for line in lines]
                    if found[0] and found[0] == found[1] and all(d in (None, found[0]) for d in dates):
                        return found[0], "\n".join(lines)
                    if any(found):
                        return None, "\n".join(lines)
    return date_from_text(whole_text, today), whole_text


# ---------- решение: публиковать или задача ----------

def is_clean(meta):
    """Распознавание уверенное — можно публиковать на сайт."""
    return bool(meta.get("ocr_ok")
                and not meta.get("ocr_uncertain")
                and not meta.get("ocr_group_doubt")
                and not meta.get("week_doubt")
                and meta.get("groups_in_order"))


def why(meta):
    """Почему не публикуем — коротко, для задачи."""
    reasons = []
    if not meta.get("ocr_ok"):
        reasons.append("таблица не распозналась")
    if meta.get("ocr_uncertain"):
        reasons.append("есть неуверенно прочитанные строки")
    if meta.get("ocr_group_doubt"):
        reasons.append("не все группы прочитались")
    if meta.get("week_doubt"):
        reasons.append("неделя в заголовке не совпала с расчётом")
    if not meta.get("groups_in_order"):
        reasons.append("нет ни одной группы")
    return ", ".join(reasons) or "причина неясна"


# ---------- разбор фото ----------

def build_meta(date, images, tables, all_changes, title, now=None):
    """Файл дня — как у ежечасной проверки сайта, но из фото из беседы."""
    now = now or dt.datetime.now(scraper.TZ).isoformat(timespec="minutes")
    return {
        "date": date,
        "source": scraper.URL,
        "fetched_at": now,
        "first_seen": now,
        "updated_at": None,
        "prev_all_changes": None,
        "images": images,
        "title": title,
        "po_raspisaniyu": False,
        "ocr_ok": all(t.get("ok") for t in tables),
        "ocr_uncertain": scraper.ocr_uncertain(tables, all_changes),
        "ocr_group_doubt": any(t.get("group_doubt") for t in tables),
        "week_doubt": scraper.week_doubt(date, title),
        "groups_in_order": sorted({r["group"] for t in tables for r in t["rows"] if r.get("group")}),
        "all_changes": all_changes,
        "from_vk": True,
    }


def suggestion_context(date):
    folder = scraper.DATA / "groups"
    index = json.loads((folder / "index.json").read_text(encoding="utf-8"))
    day = dt.date.fromisoformat(date)
    week = scraper.expected_week(date)
    scheduled = {}
    if week and index.get("valid_from", date) <= date <= index.get("valid_to", date):
        for group in index["groups"]:
            schedule = json.loads((folder / group["file"]).read_text(encoding="utf-8"))
            scheduled[group["group"]] = {
                n for row in schedule["days"].get(str(day.isoweekday()), [])
                if not row.get("week") or row["week"] == week
                for n in row["lessons"]
            }
    bells = json.loads((scraper.DATA / "bells.json").read_text(encoding="utf-8"))
    times = bells["monday" if day.weekday() == 0 else "other_days"]
    bell_times = {}
    for pair, (start, _) in times["pairs"].items():
        second = dt.datetime.strptime(start, "%H:%M") + dt.timedelta(minutes=bells["lesson_minutes"])
        bell_times[start] = int(pair) * 2 - 1
        bell_times[second.strftime("%H:%M")] = int(pair) * 2
    if times.get("razgovory"):
        bell_times[times["razgovory"][0]] = 0
    return scheduled, bell_times


def add_ai_suggestion(result, files, tables, log):
    if os.environ.get("OPENROUTER_MODE") != "suggest":
        return
    date = result["date"]
    try:
        scheduled, bell_times = suggestion_context(date)
        page_counts = [len(t["rows"]) if t.get("ok") else None for t in tables]
        summary, report = vk_ai.suggest(files, date, page_counts, scraper.known_groups(),
                                       scheduled, bell_times, scraper.known_rooms())
    except (OSError, ValueError, KeyError, TypeError) as exc:
        log(f"отчёт ИИ недоступен ({type(exc).__name__})")
        return
    result["reason"] += "\n\n" + summary
    if report:
        result["reason"] += AI_REPORT_MARKER + report
        summary += " Полная расшифровка в reason."
    result["text"] = (summary + "\n" + result["text"])[:TEXT_LIMIT]


def review_details(tables):
    lines = [f"Распознано строк: {sum(len(table['rows']) for table in tables)}."]
    for page, table in enumerate(tables, 1):
        if not table.get("ok"):
            lines.append(f"Лист {page}: {table.get('error') or 'таблица не подтверждена'}")
        for position, row in enumerate(table["rows"], 1):
            if row.get("uncertain"):
                problems = "; ".join(row.get("review") or ["строка не подтверждена"])
                lines.append(f"Лист {page}, строка {position} ({row['group']}): {problems}")
                lines.append("Прочитано: " + " | ".join(_norm(value)[:500] for value in row.get("raw", [])))
                lines.append("Сверьте указанные поля с исходной строкой фотографии.")
    return "\n".join(lines)


def verify_ocr(files, tables, vocab, date, title):
    second = []
    for path in files:
        second.append(scraper.ocr_table(path, vocab, continued=any(t.get("in_table") for t in second),
                                        alternate=True))
    scraper.check_with_schedule(second, date, title)
    problems = []
    for page, (first, other) in enumerate(zip(tables, second), 1):
        if not other.get("ok") or other.get("group_doubt") or len(first["rows"]) != len(other["rows"]):
            problems.append(f"лист {page}: повторное OCR не подтвердило таблицу"
                            f" (строк: первое чтение {len(first['rows'])}, повторное {len(other['rows'])};"
                            f" структура подтверждена: {bool(other.get('ok'))};"
                            f" сомнение в группах: {bool(other.get('group_doubt'))})."
                            " Сверьте количество строк, заголовок и группы с фотографией.")
            if len(first["rows"]) != len(other["rows"]):
                for label, table in (("Первое чтение", first), ("Повторное чтение", other)):
                    for number, value in enumerate(table["rows"], 1):
                        evidence = value.get("raw") or [value.get(field, "") for field in
                                                     ("group", "lessons", "subject", "room")]
                        problems.append(f"{label}, строка {number}: "
                                        + " | ".join(_norm(item)[:500] for item in evidence))
                continue
        fields = {"group": "группа", "lessons": "уроки", "time": "время", "subject": "дисциплина", "room": "кабинет"}
        for row, (a, b) in enumerate(zip(first["rows"], other["rows"]), 1):
            different = [label for field, label in fields.items() if a[field] != b[field]]
            if b.get("uncertain") or different:
                detail = "; ".join(filter(None, (", ".join(different), *(b.get("review") or []))))
                problems.append(f"лист {page}, строка {row}: повторное OCR не подтвердило строку"
                        + (f" ({detail})" if detail else "")
                        + "\nПервое чтение: " + " | ".join(_norm(v)[:500] for v in a.get("raw", []))
                        + "\nПовторное чтение: " + " | ".join(_norm(v)[:500] for v in b.get("raw", []))
                        + "\nСверьте расходящиеся поля с фотографией.")
    return "\n".join(problems) or None


def order_numbers(path):
    readings = []
    for psm in (6, 3):
        text = ocr_text(path, psm=psm)
        header = re.split(r"Внести|обязыва", text, maxsplit=1, flags=re.I)[0]
        readings.append(re.findall(r"№\s*(\d+)\b", header))
    return sorted({number for reading in readings for number in reading})


def order_number_evidence(files):
    """Номер — диагностическое поле, чтения сохраняются без выбора по большинству."""
    numbers = order_numbers(files[0])
    if len(numbers) > 1:
        return "Номер распоряжения: OCR расходится (" + ", ".join(numbers) + "). Сверьте номер на фотографии."
    if numbers:
        return "Номер распоряжения в OCR: " + numbers[0] + " (без подтверждения человеком)."
    return "Номер распоряжения не прочитан. Сверьте шапку фотографии."


def saved_order_numbers(existing, out_dir):
    images = existing.get("images") or []
    if not images:
        return []
    name = images[0].get("file") or ""
    if not re.fullmatch(re.escape(existing["date"]) + r"-1\.(?:png|jpe?g)", name, re.I):
        return []
    source = out_dir / name
    if not source.is_file() or hashlib.sha1(source.read_bytes()).hexdigest() != images[0].get("sha1"):
        return []
    return order_numbers(source)


def compare_existing(existing, candidate, files, out_dir, tables):
    """Новое фото не меняет опубликованный день. В отчёт идут только различия."""
    old, new = existing.get("all_changes") or {}, candidate["all_changes"]
    date = candidate["date"]
    reasons = []
    try:
        incoming = order_numbers(files[0])
        known = saved_order_numbers(existing, out_dir)
        if len(known) != 1 or incoming != known:
            reasons.append("Сверьте номер распоряжения. На сайте — " + (", ".join(known) or "?") +
                           ", на новом фото — " + (", ".join(incoming) or "?") + ".")
    except (OSError, subprocess.SubprocessError):
        reasons.append("Номер распоряжения требует проверки.")
    if len(existing.get("images") or []) != len(files):
        reasons.append("Количество страниц отличается. Сверьте комплектность распоряжения.")
    if not is_clean(existing) or existing.get("retained_previous") or existing.get("manual_outdated"):
        reasons.append("Распознавание на сайте не подтверждено. " + why(existing))
    if not is_clean(candidate):
        reasons.append("Новое фото требует сверки. " + why(candidate))
    fields = {"lessons": "уроки", "time": "время", "subject": "предмет", "room": "аудитория"}
    for group in sorted(set(old) | set(new)):
        before, after = old.get(group, []), new.get(group, [])
        if len(before) != len(after):
            reasons.append(f"{group} — строк на сайте {len(before)}, на фото {len(after)}.")
            continue
        for i, (a, b) in enumerate(zip(before, after), 1):
            changed = [label for field, label in fields.items() if a.get(field) != b.get(field)]
            if b.get("uncertain"):
                changed.append("неуверенное чтение")
            if changed:
                reasons.append(f"{group}, строка {i} — " + ", ".join(changed) + ".")
    if not reasons and old:
        return {"status": "already", "date": date}
    return {"status": "uncertain", "date": date, "published": True,
            "groups": existing.get("groups_in_order", []),
            "reason": "Сравнение с фото из ВК. Проверьте, не является ли оно исправлением или дополнением.\n" +
                      "\n".join(reasons) + f"\nНа фото прочитано строк: {sum(len(t['rows']) for t in tables)}."}


def publish(files, out_dir=None, today=None, dry=False, log=print):
    """Распознать фото и, если всё чисто, опубликовать замену на сайте.

    files — пути к картинкам (первая — с шапкой распоряжения, остальные — продолжение таблицы).
    Возвращает результат: {status, date, groups, ...}.
    """
    out_dir = Path(out_dir) if out_dir else scraper.OUT_DIR
    today = today or dt.datetime.now(scraper.TZ).date()
    files = [Path(f) for f in files]
    if len(files) > MAX_PHOTOS:
        return {"status": "uncertain",
                "reason": f"Получено {len(files)} страниц, предел автоматической проверки — {MAX_PHOTOS}. "
                          "Нужно проверить полный комплект вручную."}

    date, text = None, ""
    for p in files:  # дата на первом листе, но если там не нашлось — посмотрим остальные
        d, t = date_from_image(p, today)
        text = text or t
        if d:
            date = d
            break
    if not date:
        result = {"status": "no_date", "error": "на картинке не нашлась дата замены",
                  "text": _norm(text)[:400]}
        suggested, report = vk_ai.suggest_date(files, today)
        if report:
            summary = (f"Две модели предложили дату {suggested}. Нужна ручная проверка."
                       if suggested else "ИИ не подтвердил дату. Нужна ручная проверка.")
            result.update(suggested_date=suggested, reason=result["error"] + "\n\n" + summary
                          + AI_REPORT_MARKER + report)
        return result

    meta_path = out_dir / ("%s.json" % date)
    existing = None
    if meta_path.exists():
        existing = json.loads(meta_path.read_text(encoding="utf-8"))
        if existing.get("date") != date or existing.get("manual"):
            return {"status": "uncertain", "date": date,
                    "groups": existing.get("groups_in_order", []),
                    "reason": "За эту дату есть сохранённые данные. Сверьте новое фото вручную.", "published": True}
        known = [image.get("sha1") for image in existing.get("images", [])]
        incoming = [hashlib.sha1(path.read_bytes()).hexdigest() for path in files]
        if incoming and incoming == known:
            if is_clean(existing) and not existing.get("retained_previous") and not existing.get("manual_outdated"):
                return {"status": "already", "date": date}
            return {"status": "uncertain", "date": date, "published": True,
                    "groups": existing.get("groups_in_order", []),
                    "reason": "Фото уже получено, распознавание не подтверждено. " + why(existing)}
        if not existing.get("all_changes") and is_clean(existing):
            return {"status": "uncertain", "date": date,
                    "groups": existing.get("groups_in_order", []),
                    "reason": "За эту дату уже есть замены, но присланное фото отличается от сохранённого. "
                              "Проверьте, не является ли оно исправлением или дополнением.", "published": True}

    vocab = scraper.subject_vocab()
    tables = []
    for p in files:
        tables.append(scraper.ocr_table(p, vocab, continued=any(x.get("in_table") for x in tables)))
    title = next((t["title"] for t in tables if t.get("title")), "")
    scraper.check_with_schedule(tables, date, title)
    all_changes = scraper.all_group_changes(tables)

    images = []
    for i, p in enumerate(files, 1):
        blob = p.read_bytes()
        ext = ".jpg" if blob[:2] == b"\xff\xd8" else ".png"
        images.append({"url": scraper.URL, "file": "%s-%d%s" % (date, i, ext),
                       "sha1": hashlib.sha1(blob).hexdigest()})

    meta = build_meta(date, images, tables, all_changes, title)
    if existing is not None:
        return compare_existing(existing, meta, files, out_dir, tables)
    scraper.apply_manual(meta)
    mismatch = None
    if is_clean(meta) and not meta.get("checked_by_hand"):
        mismatch = verify_ocr(files, tables, vocab, date, title)
    if mismatch or not is_clean(meta):
        diagnostics = review_details(tables)
        reason = diagnostics + "\n" + (mismatch or why(meta))
        if re.search(r"№\s*\d", text):
            try:
                reason += "\n" + order_number_evidence(files)
            except (OSError, subprocess.SubprocessError):
                reason += "\nНомер распоряжения: повторное чтение недоступно. Сверьте шапку фотографии."
        evidence = [[[_norm(cell)[:500] for cell in row.get("raw", [])]
                     for row in table["rows"]] for table in tables]
        result = {"status": "uncertain", "date": date, "groups": meta["groups_in_order"],
                  "reason": reason, "text": _norm(reason + "\n" + text)[:TEXT_LIMIT],
                  "ocr_rows": evidence}
        add_ai_suggestion(result, files, tables, log)
        return result
    if dry:
        return {"status": "ok", "date": date, "groups": meta["groups_in_order"], "dry": True}

    out_dir.mkdir(parents=True, exist_ok=True)
    for img, p in zip(images, files):
        scraper.write_atomic(out_dir / img["file"], p.read_bytes())
    scraper.write_atomic(meta_path, json.dumps(meta, ensure_ascii=False, indent=1))
    scraper.write_index(out_dir)
    return {"status": "ok", "date": date, "groups": meta["groups_in_order"],
            "files": [i["file"] for i in images]}


def download(url, dest):
    """Скачать фото сообщения ВК."""
    r = requests.get(url, timeout=60, headers=scraper.UA)
    r.raise_for_status()
    dest.write_bytes(r.content)
    return dest


def incoming_groups(incoming):
    """Фото, присланные ботом: {номер сообщения: [фото по порядку]}.

    Бот кладёт страницы одного распоряжения как <номер>_1.png, <номер>_2.png —
    они разбираются вместе, как картинки одного дня с сайта техникума.
    """
    groups = {}
    for path in sorted(incoming.iterdir()):
        if path.suffix.lower() not in (".png", ".jpg", ".jpeg"):
            continue
        stem = path.stem
        key, _, tail = stem.rpartition("_")
        if not key or not tail.isdigit():
            key = stem
        groups.setdefault(key, []).append(path)
    for files in groups.values():
        files.sort(key=page_number)
    return groups


def review_folder(data_dir, inputs):
    fingerprint = hashlib.sha256(json.dumps(inputs, sort_keys=True).encode()).hexdigest()
    return data_dir / REVIEW / fingerprint


def page_number(path):
    tail = path.stem.rpartition("_")[2]
    return (int(tail) if tail.isdigit() else 0, path.name)


def process_incoming(data_dir=None, out_dir=None, today=None, log=print):
    """Разобрать фото, присланные ботом в data/vk-incoming/.

    Вызывается из ежечасной проверки сайта (scraper.py) — до обращения к сайту техникума:
    если тот лежит, распоряжение из беседы всё равно попадёт на сайт.
    """
    data_dir = Path(data_dir) if data_dir else scraper.DATA
    out_dir = Path(out_dir) if out_dir else scraper.OUT_DIR
    incoming = data_dir / INCOMING
    history = read_results(data_dir)
    if (data_dir / RESULT_QUEUE).exists() or (data_dir / RESULT_BACKUP).exists():
        save_queue(data_dir, history)
    if not incoming.is_dir():
        return []
    results, cleanup = [], []
    by_message = {res.get("msg"): res for res in history}
    previous_inputs = {res.get("msg"): res["inputs"] for res in history if res.get("inputs")}
    for msg, files in sorted(incoming_groups(incoming).items()):
        prior = by_message.get(msg, {})
        try:
            # Новые страницы того же сообщения должны отличаться от повторного запуска.
            inputs = {path.name: hashlib.sha256(path.read_bytes()).hexdigest() for path in files}
            saved = previous_inputs.get(msg, {})
            if prior.get("status") != "error" and inputs.items() <= saved.items():
                cleanup.append((prior, files, files))
                continue
            # Если бот успел отправить только часть снимков, подбираем ранее сохранённые листы.
            sources = {path.name: path for path in files}
            for name in saved.keys() - inputs.keys():
                if Path(name).name != name:
                    raise ValueError("неверное имя сохранённой страницы")
                old = review_folder(data_dir, saved) / name
                if hashlib.sha256(old.read_bytes()).hexdigest() != saved[name]:
                    raise ValueError("сохранённая страница не совпала с исходной")
                sources[name] = old
            ordered = sorted(sources.values(), key=page_number)
            res = publish(ordered, out_dir=out_dir, today=today, log=log)
        except Exception as e:
            # Фото остаются на месте. Одинаковый сбой не порождает уведомление каждый час.
            res = {"status": "error", "error": f"обработка фото не завершилась ({type(e).__name__})"}
            if prior.get("status") == "error" and prior.get("error") == res["error"]:
                continue
        else:
            res["inputs"] = {**saved, **inputs}
            cleanup.append((res, files, ordered))
        res["msg"] = msg
        results.append(res)
        log("замена из ВК (%s): %s%s" % (msg, res.get("status"),
                                         (" за " + res["date"]) if res.get("date") else ""))
    if results:
        write_results(results, data_dir, history)
    elif cleanup and history:
        write_legacy_result(history[-1], data_dir)
    # Сначала сохраняем все отчёты. При ошибке записи фото остаются в очереди.
    for res, files, sources in cleanup:
        if res["status"] == "error":
            continue
        archive = review_folder(data_dir, res["inputs"])
        try:
            archive.mkdir(parents=True, exist_ok=True)
            for path in sources:
                if path.parent != archive:
                    scraper.write_atomic(archive / path.name, path.read_bytes())
        except OSError as exc:
            log(f"не удалось сохранить исходное фото ВК ({type(exc).__name__})")
            continue
        for path in files:
            try:
                path.unlink()
            except OSError:
                pass
    return results


def read_results(data_dir):
    copies = []
    for filename in (RESULT_QUEUE, RESULT_BACKUP):
        path = data_dir / filename
        if not path.exists():
            continue
        try:
            results = json.loads(path.read_text(encoding="utf-8"))["results"]
            if not isinstance(results, list) or any(
                not isinstance(item, dict) or not isinstance(item.get("at"), str)
                or not isinstance(item.get("status"), str)
                or not isinstance(item.get("inputs", {}), dict) for item in results
            ):
                raise ValueError("некорректная структура очереди")
        except (ValueError, KeyError, TypeError):
            copies.append(None)
        else:
            copies.append(results)
    valid = [copy for copy in copies if copy is not None]
    if valid:
        return max(valid, key=len)
    if copies:
        raise ValueError("Очередь ВК и её резервная копия недоступны. Входные фото сохранены.")
    legacy = data_dir / "vk-result.json"
    return [json.loads(legacy.read_text(encoding="utf-8"))] if legacy.exists() else []


def save_queue(data_dir, history):
    data_dir.mkdir(parents=True, exist_ok=True)
    payload = json.dumps({"results": history}, ensure_ascii=False, indent=1).encode("utf-8")
    for filename in (RESULT_BACKUP, RESULT_QUEUE):
        path = data_dir / filename
        if not path.exists() or path.read_bytes() != payload:
            scraper.write_atomic(path, payload)


def write_legacy_result(result, data_dir):
    last = {k: v for k, v in result.items() if k not in ("inputs", "ocr_rows")}
    reason = last.get("reason", "")
    if AI_REPORT_MARKER in reason:
        summary, _, report = reason.partition(AI_REPORT_MARKER)
        formatted = summary + AI_REPORT_MARKER + "\n" + "\n".join("    " + line for line in report.split("\n"))
        if len(formatted.encode("utf-8")) <= LEGACY_REASON_BYTES:
            last["reason"] = formatted
        else:
            last["reason"] = summary + "\n\n" + report_link(last.get("msg"))
            last["text"] = last.get("text", "").replace("Полная расшифровка в reason.", "Полная расшифровка в vk-results.json.")
    legacy = data_dir / "vk-result.json"
    payload = json.dumps(last, ensure_ascii=False, indent=1)
    if not legacy.exists() or legacy.read_text(encoding="utf-8") != payload:
        scraper.write_atomic(legacy, payload)
    return legacy


def write_results(results, data_dir=None, history=None):
    """История по сообщениям ВК и совместимая копия последнего результата."""
    data_dir = Path(data_dir) if data_dir else scraper.DATA
    if history is None:
        history = read_results(data_dir)
    stamp = dt.datetime.now(scraper.TZ).isoformat(timespec="microseconds")
    new = [{**{k: v for k, v in res.items() if k != "meta"}, "at": stamp} for res in results]
    # У бота может быть длительный простой. Сохраняем все события, а не только последние 100.
    save_queue(data_dir, history + new)
    return write_legacy_result(new[-1], data_dir)


def write_result(res, data_dir=None):
    return write_results([res], data_dir)


def report_link(msg):
    repo = os.environ.get("GITHUB_REPOSITORY", "raspisanie-utgt/raspisanie-utgt.github.io")
    return (f"Полный отчёт для сообщения {msg or 'ВК'} сохранён в "
            f"[data/vk-results.json](https://github.com/{repo}/blob/main/data/vk-results.json).")


def issue_body(date, groups, reason_text, text, msg):
    summary = _norm(text)[:TEXT_LIMIT]
    header = (f"Замена из беседы ВК на **{date}** требует ручной проверки.\n\n"
              f"Группы в распоряжении: {', '.join(groups) or 'не прочитались'}.\n\n")
    report = "\n".join("    " + line for line in reason_text.split("\n"))
    body = f"{header}Причина и расшифровка:\n\n{report}\n\nКратко: {summary}"
    if len(body.encode("utf-8")) <= ISSUE_BODY_BYTES:
        return body
    return f"{header}Кратко: {summary}\n\n{report_link(msg)}"


def open_issue(date, groups, reason_text, text, log=print, msg=""):
    """Задача в GitHub: распозналось сомнительно — пусть посмотрит человек."""
    token = os.environ.get("GITHUB_TOKEN")
    repo = os.environ.get("GITHUB_REPOSITORY", "raspisanie-utgt/raspisanie-utgt.github.io")
    assignee = os.environ.get("HEALTH_ASSIGNEE") or None
    if not token:
        log("нет GITHUB_TOKEN — задачу не открыть")
        return None
    h = {"Authorization": "Bearer " + token, "Accept": "application/vnd.github+json"}
    base = "https://api.github.com/repos/" + repo
    try:
        requests.post(base + "/labels", headers=h, json={"name": LABEL, "color": "2456c7"}, timeout=30)
    except Exception:
        pass
    body = issue_body(date, groups, reason_text, text, msg)
    data = {"title": "Замена из ВК на %s: распознано сомнительно" % date,
            "body": body, "labels": [LABEL]}
    if assignee:
        data["assignees"] = [assignee]
    r = requests.post(base + "/issues", headers=h, json=data, timeout=30)
    r.raise_for_status()
    return r.json().get("number")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", help="ссылки на фото распоряжения из беседы ВК (через запятую)")
    ap.add_argument("--file", help="локальный файл — для проверки без ВК")
    ap.add_argument("--msg", default="", help="номер сообщения ВК — для отчёта")
    ap.add_argument("--dry", action="store_true", help="только показать, что получилось, ничего не писать")
    args = ap.parse_args()
    urls = [x.strip() for x in (args.url or "").split(",") if x.strip()]
    if not args.file and len(urls) > MAX_PHOTOS:
        ap.error(f"больше {MAX_PHOTOS} страниц — требуется ручная проверка всего комплекта")
    tmpdir = tempfile.mkdtemp(prefix="vkzam")
    try:
        if args.file:
            files = [Path(args.file)]
        else:
            files = []
            for i, u in enumerate(urls, 1):
                p = Path(tmpdir) / ("photo%d.png" % i)
                download(u.strip(), p)
                files.append(p)
        if not files:
            print("нужен --url или --file")
            return 2
        res = publish(files, dry=args.dry)
    except Exception as e:
        res = {"status": "error", "error": str(e)[:300]}
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)
    res["msg"] = args.msg
    print("итог: " + json.dumps(res, ensure_ascii=False))
    if res.get("status") in ("uncertain", "no_date", "error") and not args.dry:
        try:
            n = open_issue(res.get("date") or "?", res.get("groups") or [],
                           res.get("reason") or res.get("error") or res.get("status"),
                           res.get("text") or "", msg=args.msg)
            if n:
                res["issue"] = n
                print("открыта задача #" + str(n))
        except Exception as e:
            print("задачу не открыть: " + str(e))
        try:
            write_result(res)
        except Exception as e:
            print("результат не записать: " + str(e))
    return 0


if __name__ == "__main__":
    sys.exit(main())
