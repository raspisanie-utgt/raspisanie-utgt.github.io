"""Скачивает страницу «Замена уроков» УТЖТ, сохраняет картинки замен
(очное отделение) и распознаёт в них строки всех групп (all_changes; сайт берёт строки своей группы оттуда).

Результат: data/zameny/<YYYY-MM-DD>.json + картинки data/zameny/<YYYY-MM-DD>-<n>.png
и сводный data/zameny/index.json, который читает сайт.

    python scraper.py                 # живой сайт
    python scraper.py --html page.html --offline   # разбор сохранённой страницы
    python scraper.py --ocr картинка.png           # распознать одну картинку
"""
import argparse
import datetime as dt
import difflib
import hashlib
import io
import json
import os
import re
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path
from urllib.parse import urljoin
from zoneinfo import ZoneInfo

import numpy as np
import requests

sys.path.insert(0, str(Path(__file__).resolve().parent / "tools"))
import utgt_net  # noqa: E402
from bs4 import BeautifulSoup
from PIL import Image, ImageOps

URL = "https://utgt-pgups.ru/index.php?option=com_content&view=article&id=58"
TZ = ZoneInfo("Europe/Moscow")  # Ухта живёт по московскому времени
ROOT = Path(__file__).resolve().parent
# данные сайта; тесты подменяют на замороженный снимок (tests/conftest.py)
DATA = ROOT / "data"
OUT_DIR = ROOT / "data" / "zameny"
KEEP_DAYS = 21

MONTHS = {m: i + 1 for i, m in enumerate(
    "января февраля марта апреля мая июня июля августа сентября октября ноября декабря".split())}

# Группы очного отделения — из расписания на сайте (data/groups/index.json, и отложенного нового семестра в
# data/next/): с нового учебного года появляются новые (21-В, 31-В…). Этот список — если файлов нет.
KNOWN_GROUPS = ["11-П", "11-Д", "11-А", "11-С", "11-В", "11-Л",
                "21-П", "21-Д", "21-А", "21-С", "21-Л",
                "31-П", "31-Д", "31-А", "31-С",
                "41-П", "41-Д", "41-А", "41-С"]
_GROUPS_CACHE = {}


def known_groups():
    out = []
    for p in (DATA / "groups" / "index.json", DATA / "next" / "index.json"):
        try:
            key = (str(p), p.stat().st_mtime)
        except OSError:
            continue
        if key not in _GROUPS_CACHE:
            try:
                _GROUPS_CACHE[key] = [g["group"] for g in json.loads(p.read_text(encoding="utf-8"))["groups"]]
            except (OSError, ValueError, KeyError):
                _GROUPS_CACHE[key] = []
        out += [g for g in _GROUPS_CACHE[key] if g not in out]
    return out or KNOWN_GROUPS
# Как tesseract путает буквы групп. Цифру вместо буквы («11-1», «21-7») не угадываем: на мелких картинках
# так читаются и «Д», и «П» — пусть решают другие чтения той же ячейки.
LETTER_FIX = {"п": "П", "д": "Д", "а": "А", "a": "А", "с": "С",
              "c": "С", "©": "С", "в": "В", "b": "В", "л": "Л"}

CANCEL = "Отменить"
SELF_STUDY = "День самоподготовки"
EXTRA_SUBJECTS = [CANCEL, "Разговоры о важном", "Химия", "Обществознание", "Биология",
                  "Физическая культура", "Русский язык", "Литература", "История",
                  "История России", "География", "Информатика", "Математика", "Физика",
                  "Иностранный язык (английский)", "Иностранный язык (немецкий)",
                  "Основы безопасности и защиты Родины", "Индивидуальный проект",
                  "Иностранный язык в профессиональной деятельности (английский)",
                  "Иностранный язык в профессиональной деятельности (немецкий)"]

UA = {"User-Agent": "Mozilla/5.0 (utgt schedule bot; +https://github.com/raspisanie-utgt/raspisanie-utgt.github.io)"}


# ---------- разбор HTML ----------

def parse_page(html, base_url=URL):
    """Возвращает [{date, section, images}] в порядке страницы."""
    soup = BeautifulSoup(html, "html.parser")
    body = soup.select_one(".com-content-article__body") or soup.select_one("[itemprop=articleBody]")
    if body is None:
        raise ValueError("на странице не найден блок статьи")
    today = dt.datetime.now(TZ).date()
    blocks, date, section = [], None, None
    for el in body.find_all(["p", "div", "h1", "h2", "h3", "h4", "img"]):
        if el.name == "img":
            if date and section:
                src = urljoin(base_url, el.get("src", "").split("#")[0])
                key = (date, section)
                if not blocks or (blocks[-1]["date"], blocks[-1]["section"]) != key:
                    blocks.append({"date": date, "section": section, "images": []})
                if src not in blocks[-1]["images"]:
                    blocks[-1]["images"].append(src)
            continue
        if el.find(["p", "div"]):
            continue  # берём только листовые абзацы, чтобы текст не дублировался
        text = " ".join(el.get_text(" ").split()).lower()
        m = re.search(r"на\s+(\d{1,2})\s+([а-я]+)(?:\s+(\d{4}))?", text)
        if m and m.group(2) in MONTHS:
            year = int(m.group(3)) if m.group(3) else today.year
            try:
                d = dt.date(year, MONTHS[m.group(2)], int(m.group(1)))
                if abs((d - today).days) > 180:
                    # дата за полгода от сегодня — соседний год: «на 2 января» без года 30 декабря, или по привычке
                    # «на 12 января 2026 года» в январе 2027 (такая дата сразу удалилась бы как старая)
                    fixed = d.replace(year=year + (1 if d < today else -1))
                    if m.group(3):
                        print(f"ВНИМАНИЕ: на странице «{m.group(0)}» — похоже, ошибка в годе, беру {fixed.isoformat()}", file=sys.stderr)
                    d = fixed
                date = d.isoformat()
            except ValueError:  # опечатка на странице («на 31 ноября») — пропускаем, остальное разбираем
                print(f"ВНИМАНИЕ: неверная дата на странице: «{m.group(0)}»", file=sys.stderr)
                date = None
            section = None
        # целым словом: «срочно», «досрочно», «уточнение» тоже содержат «очн»
        if re.search(r"(^|[^а-яё])заочн", text):
            section = "zaochnoe"
        elif re.search(r"(^|[^а-яё])очн(ое|ого|ому|ым|ом|ая|ой|ую|ые|ых)?([^а-яё]|$)", text):
            section = "ochnoe"
        if "по расписанию" in text and date and section:
            # вместо картинки написано «по расписанию» — замен в этот день нет
            if not blocks or (blocks[-1]["date"], blocks[-1]["section"]) != (date, section):
                blocks.append({"date": date, "section": section, "images": []})
    # одна дата и отделение встретились на странице дважды («дополнение» ниже) — один блок со всеми картинками,
    # иначе второй затирал бы первый (тот же <дата>.json), и каждый час они менялись бы местами
    merged = {}
    for b in blocks:
        m = merged.setdefault((b["date"], b["section"]), {"date": b["date"], "section": b["section"], "images": []})
        m["images"] += [i for i in b["images"] if i not in m["images"]]
    return list(merged.values())


def write_atomic(path, data):
    """Запись через временный файл: прерванный запуск не оставит полузаписанный файл."""
    tmp = path.with_name(path.name + ".tmp")
    if isinstance(data, bytes):
        tmp.write_bytes(data)
    else:
        tmp.write_text(data, encoding="utf-8")
    tmp.replace(path)


# ---------- распознавание таблицы ----------

def _runs(mask):
    out, start = [], None
    for i, v in enumerate(list(mask) + [False]):
        if v and start is None:
            start = i
        elif not v and start is not None:
            out.append((start, i))
            start = None
    return out


def _tesseract(img, psm, lang="rus", extra=()):
    with tempfile.TemporaryDirectory() as tmp:
        image = Path(tmp) / "input.png"
        img.save(image)
        r = subprocess.run(["tesseract", str(image), "-", "-l", lang, "--psm", str(psm), *extra],
                           capture_output=True, encoding="utf-8", check=True)
    return " ".join(r.stdout.split())


# только цифры и дефис: на мелких картинках «7-8» иначе читается как «1-8», «8-30» — как «8-50»
DIGITS = ("-c", "tessedit_char_whitelist=0123456789-")


VOTE_SHARE = 0.6  # доля согласных прочтений, чтобы считать ответ уверенным (подобрано: tools/ocr_proverka.py)
ROOM_ALT_MIN = 1  # сколько прочтений должно быть за другой кабинет, чтобы считать кабинет спорным


def _vote(values):
    """Самое частое из прочитанного (None — не прочиталось) и уверенность: за него не меньше VOTE_SHARE прочтений.
    Одно и то же место читаем по-разному — так случайная ошибка не проходит, а расхождение видно."""
    vals = [v for v in values if v is not None]
    if not vals:
        return None, False
    best, n = Counter(vals).most_common(1)[0]
    return best, n >= VOTE_SHARE * len(vals)


def normalize_group(text):
    """'11-А' / '11-7' / '21-С©' -> ('11-А'|..., ok). None, если в ячейке нет группы."""
    s = re.sub(r"[\]\[|)(}{'\".,]", "", text)
    s = re.sub(r"[\s—–_]+", "-", s.strip())
    m = re.search(r"([1-4])1-*(\S)", s)
    if not m:
        return None, not re.search(r"\d", text)
    letter = LETTER_FIX.get(m.group(2), LETTER_FIX.get(m.group(2).lower(), m.group(2).upper()))
    group = f"{m.group(1)}1-{letter}"
    return (group, True) if group in known_groups() else (group, False)


def known_rooms():
    """Кабинеты из расписаний групп и data/rooms.json — чтобы ловить мусор распознавания."""
    rooms = set()
    for path in sorted((DATA / "groups").glob("*.json")):
        sched = json.loads(path.read_text(encoding="utf-8"))
        for day in sched.get("days", {}).values():
            for l in day:
                rooms |= {r.strip() for r in str(l.get("room") or "").split(" / ") if r.strip()}
    extra = DATA / "rooms.json"
    if extra.exists():
        extra_data = json.loads(extra.read_text(encoding="utf-8"))
        rooms |= set(extra_data.get("rooms", {})) | set(extra_data.get("other_rooms", []))
    return rooms


def is_known_room(room, known):
    return bool(room) and all(part.strip() in known for part in re.split(r"[/;]", room))


def snap_room(room, known):
    """Черта таблицы сразу за номером читается как «1»: «1-8|» -> «1-81». Такого кабинета нет,
    а «1-8» есть — берём его."""
    if "/" in room or ";" in room:
        parts = [part.strip() for part in re.split(r"[/;]", room)]
        if all(part and part in known for part in parts):
            return " / ".join(parts)
    if room and known and room not in known and room[-1].isdigit() and room[:-1] in known:
        return room[:-1]
    return room


def fix_digits(text):
    """OCR путает цифры в номере кабинета: «2-]2» -> «2-12», «1-З» -> «1-3»."""
    return text.translate(str.maketrans({"]": "1", "[": "1", "|": "1", "l": "1", "I": "1", "З": "3", "О": "0", "о": "0"}))


def parse_lessons(text):
    """'5-6' -> ([5, 6], None); '8-30' -> ([0], '08:30') ; '3' -> ([3], None).
    Дефис потерялся: '34' -> ([3, 4], None), '910' -> ([9, 10], None), '830' -> ([0], '08:30')."""
    # В графе «урок» время экзамена пишут и как 09.00, и как 14-00.
    clock = re.fullmatch(r"\s*(0?[89]|1[0-8])\s*[:.‐‑–—-]\s*00\s*", text)
    if clock:
        return [], f"{int(clock[1]):02d}:00"
    t = text.replace("—", "-").replace("–", "-").replace(":", "-")
    m = re.fullmatch(r"\s*(\d{2,4})\s*", t)
    if m and m.group(1) != "10":
        d = m.group(1)
        if d == "910":
            return [9, 10], None
        if len(d) == 2 and 1 <= int(d[0]) < int(d[1]) <= 9:
            return list(range(int(d[0]), int(d[1]) + 1)), None
        if len(d) >= 3 and int(d[-2:]) < 60 and 8 <= int(d[:-2]) <= 18:
            time = f"{int(d[:-2]):02d}:{d[-2:]}"
            return ([0] if time == "08:30" else []), time
    nums = [int(n) for n in re.findall(r"\d{1,2}", t)]
    if len(nums) >= 2:
        a, b = nums[0], nums[1]
        if b > 10:  # это время начала, а не номера уроков
            time = f"{a:02d}:{b:02d}"
            return ([0] if time == "08:30" else []), time
        if 1 <= a <= b <= 10:
            return list(range(a, b + 1)), None
    if len(nums) == 1 and re.search(r"\d\s*-+\s*$", t) and nums[0] % 2 == 1:
        return [nums[0], nums[0] + 1], None  # «3-» — вторая цифра не распозналась
    if len(nums) == 1 and 1 <= nums[0] <= 10:
        return [nums[0]], None
    return [], None


SUBJ_CODE = re.compile(r"^\s*(МДК|ПМ|ОП|ОГСЭ|ЕН|УП|ПП|ПДП|ОУД|УД|СГ|ОД|ПД)[.\s]*(\d+(?:[.\s]+\d+)*)", re.I)


def subject_code(s):
    """«МДК.03.01 Обеспечение…» -> «МДК.03.01»; без кода — None."""
    m = SUBJ_CODE.match(s or "")
    return m.group(1).upper() + "." + re.sub(r"[.\s]+", ".", m.group(2)) if m else None


def _exact_language_pair(text, vocab):
    match = re.fullmatch(r"(Иностранный язык(?: в профессиональной деятельности)?)\s*"
                         r"\((английский|немецкий)\s*[/;:|]\s*(английский|немецкий)\)", text, re.I)
    if not match:
        return None
    names = [f"{match[1]} ({language})" for language in match.group(2, 3)]
    exact = [next((name for name in vocab if name.casefold() == value.casefold()), None) for value in names]
    return " / ".join(exact) if all(exact) else None


def _looks_like_language_pair(text):
    match = re.fullmatch(r"([^()]*)\(([^()]*)\)", text)
    if not match or not re.search(r"[/;:|]|\s", match[2].strip()):
        return False
    return ('язык' in match[1].casefold()
            or any(token.startswith(('англ', 'нем')) for token in re.findall(r'[а-яё]+', match[2].casefold())))


def _within_one_edit(left, right):
    left, right = left.casefold(), right.casefold()
    if len(left) == len(right):
        return sum(a != b for a, b in zip(left, right)) <= 1
    if abs(len(left) - len(right)) != 1:
        return False
    short, long = sorted((left, right), key=len)
    return any(long[:index] + long[index + 1:] == short for index in range(len(long)))


def _same_language_slots(original, recovered):
    def slots(text):
        match = re.search(r'\(([^()]*)\)\s*$', text)
        return re.split(r'\s*[/;:|]\s*', match[1].strip()) if match else []
    before, after = slots(original), slots(recovered)
    return len(before) == len(after) == 2 and all(_within_one_edit(a, b) for a, b in zip(before, after))


def snap_subject(text, vocab):
    if not text:
        return text, True
    # При подборе похожего предмета нельзя терять пометку экзамена или менять код МДК.
    if "экзам" in text.casefold():
        exam = re.fullmatch(r"(.+?)\s*\(экзамен\)", text, re.I)
        if exam:
            subject = re.sub(r"^(МДК|ПМ)\s+(?=\d)", r"\1.", exam[1], flags=re.I)
            exact = next((name for name in vocab if name.casefold() == subject.casefold()), None)
            if exact and exact != CANCEL:
                return exact + " (ЭКЗАМЕН)", True
        return text, text in vocab
    # У длинного названия подбор по сходству незаметно отбрасывал «(КОНСУЛЬТАЦИЯ)».
    # Такую пометку проверяем по ячейке целиком, не подменяя её обычным занятием.
    if "консульт" in text.casefold():
        return text, text in vocab
    pair = _exact_language_pair(text, vocab)
    if pair:
        return pair, True
    if _looks_like_language_pair(text):
        # Потерянная косая черта не должна превращать две подгруппы в один похожий предмет.
        return text, False
    if "/" in text:
        # Разделитель подгрупп не должен исчезать при подборе одного похожего предмета.
        depth, start, parts = 0, 0, []
        for position, char in enumerate(text):
            if char == "(":
                depth += 1
            elif char == ")":
                depth = max(0, depth - 1)
            elif char == "/" and depth == 0:
                parts.append(text[start:position].strip())
                start = position + 1
        if parts:
            parts.append(text[start:].strip())
            matched = [snap_subject(part, vocab) for part in parts]
            return " / ".join(value for value, _ in matched), all(value and sure for value, sure in matched)
        # Не пытаемся угадать одно название вместо составной неподтверждённой строки.
        return (text, text in vocab)
    if text.casefold().startswith("учебная практика"):
        exact = next((name for name in vocab if name.casefold() == text.casefold()), None)
        return (exact, True) if exact else (text, False)
    best = difflib.get_close_matches(text, vocab, n=1, cutoff=0.75)
    if best:
        # похожие МДК различаются только цифрой кода («03.01» и «03.02»): если код прочитан и не совпал —
        # берём название, но строка неуверенная (цифра могла прочитаться неверно)
        a, b = subject_code(text), subject_code(best[0])
        if a and b and a != b:
            same = [v for v in vocab if subject_code(v) == a]
            if same:
                return difflib.get_close_matches(text, same, n=1, cutoff=0)[0], True
            return best[0], False
        return best[0], True
    if difflib.SequenceMatcher(None, text.lower()[:9], CANCEL.lower()).ratio() > 0.7:
        return CANCEL, True
    if text.lower().startswith(("разгов", "разтов", "разговоры")):
        return "Разговоры о важном", True
    return text, False


def read_binary_cell(crop, scale, threshold, psm):
    enlarged = crop.resize((crop.width * scale, crop.height * scale), Image.LANCZOS)
    binary = ImageOps.autocontrast(enlarged).point(lambda p: 255 if p >= threshold else 0)
    bounds = ImageOps.invert(binary).getbbox()
    return _tesseract(ImageOps.expand(binary.crop(bounds), border=8, fill=255), psm) if bounds else ""


def read_cell_variants(image, box, clean_grid=False):
    x0, y0, x1, y1 = box
    readings = []
    for scale, threshold, psm in ((3, None, 6), (5, 190, 7)):
        crop = image.crop((x0 + 3, y0 + 1, x1 - 3, y1 - 1))
        if crop.width <= 0 or crop.height <= 0:
            return []
        if clean_grid:
            pixels = np.asarray(crop)
            background = np.percentile(pixels, 90, axis=0)
            normalized = np.clip(pixels.astype(float) + (255 - background), 0, 255)
            foreground = pixels < min(192, float(np.percentile(pixels, 90)) - 24)
            normalized[foreground.mean(axis=1) > 0.5, :] = 255
            normalized[:, foreground.mean(axis=0) > 0.85] = 255
            crop = Image.fromarray(normalized.astype(np.uint8))
        enlarged = ImageOps.autocontrast(crop.resize((crop.width * scale, crop.height * scale), Image.LANCZOS))
        if threshold is not None:
            enlarged = enlarged.point(lambda p: 255 if p >= threshold else 0)
        bounds = ImageOps.invert(enlarged).getbbox()
        if not bounds:
            return []
        readings.append(_tesseract(ImageOps.expand(enlarged.crop(bounds), border=12, fill=255), psm))
    return readings


def _reread_room(image, box, rooms, original):
    readings = read_cell_variants(image, box, True)
    if len(readings) != 2:
        return None
    normalized = [snap_room(fix_digits(text).replace(" ", ""), rooms) for text in readings]
    if normalized[0] != normalized[1] or not is_known_room(normalized[0], rooms):
        return None
    if re.search(r"[/;]", original) and "/" not in normalized[0]:
        return None
    return normalized[0]


def _confirm_self_study(image, box, text):
    # In a short cell the bottom feet of both Д can be cropped into Л.
    # Only an exact full phrase on two less tightly cropped reads is sufficient.
    if not re.fullmatch(r"[дл]ень самопо[дл]готовки", " ".join(text.casefold().split())):
        return False
    x0, y0, x1, y1 = box
    crop = image.crop((x0 + 3, y0 + 1, x1 - 3, y1 - 1))
    return all(" ".join(read_binary_cell(crop, scale, threshold, mode).casefold().split()) == SELF_STUDY.casefold()
               for scale, threshold, mode in ((5, 180, 6), (3, 140, 7)))


def _reread_legacy_subject(image, box, vocab, original=None):
    x0, y0, x1, y1 = box
    readings = []
    for inset, scale, threshold, psm in ((2, 3, 180, 6), (3, 4, 195, 7)):
        crop = image.crop((x0 + 3, y0 + inset, x1 - 3, y1 - inset))
        if crop.width <= 0 or crop.height <= 0:
            return None
        readings.append(read_binary_cell(crop, scale, threshold, psm))
    first, second = readings
    compound = bool(original and ("/" in original or _looks_like_language_pair(original)))
    if first == second and first != CANCEL and first in vocab and not compound:
        return first
    # Старые бинарные обрезки не подходят для мелких букв и составных дисциплин.
    # Два заранее заданных прохода; принимаем только одинаковые буквальные чтения
    # из справочника либо точную пару известных языков. Нечёткий подбор здесь запрещён.
    readings = read_cell_variants(image, box)
    if len(readings) != 2:
        return None
    first, second = readings
    if first == second and first != CANCEL:
        if first in vocab and not compound:
            return first
        pair = _exact_language_pair(first, vocab)
        if pair and (not original or (_looks_like_language_pair(original) and _same_language_slots(original, first))):
            return pair
    if compound:
        return _read_language_lines(image, box, vocab, original, readings)
    return None


def _read_language_lines(image, box, vocab, original, readings):
    """Мелкая строка языков под названием. Два точных чтения, с проверкой порядка."""
    match = re.fullmatch(r"(Иностранный язык(?: в профессиональной деятельности)?)\s*"
                         r"\(\{?([ан])[а-я]+\s*/\s*([ан])[а-я]+\)", original.replace(" — ", " "), re.I)
    if not match:
        return None
    x, y, right, bottom = box
    crop = image.crop((x + 2, y + 1, right - 1, bottom))
    lines = _runs((np.asarray(crop) < 128).any(1))
    if len(lines) != 2:
        return None
    start, end = lines[1]
    line = crop.crop((0, start, crop.width, end))
    line = line.crop(ImageOps.invert(line).getbbox())
    reads = [_tesseract(ImageOps.expand(line.resize((line.width * k, line.height * k), Image.LANCZOS),
                                        border=16, fill=255), 7) for k in (3, 4)]
    names = re.fullmatch(r"\((\w+)\s*/\s*(\w+)\)", reads[0])
    if reads[0] != reads[1] or not names or any(names[i][0].lower() != match[i + 1].lower() for i in (1, 2)):
        return None
    if not any(_same_language_slots(value, reads[0]) for value in readings):
        return None
    return _exact_language_pair(match[1] + " " + reads[0], vocab)



def _table_grid(ink):
    hlines = [(s + e) // 2 for s, e in _runs(ink.mean(1) > 0.5)]
    # на картинке может быть всё распоряжение: длинные линии бланка над таблицей мешают найти столбцы —
    # берём самую большую группу близко стоящих линий (это и есть таблица)
    if len(hlines) > 3:
        step, groups = np.median(np.diff(hlines)), [[hlines[0]]]
        for a, b in zip(hlines, hlines[1:]):
            if b - a > 4 * step:
                groups.append([])
            groups[-1].append(b)
        best = max(groups, key=len)
        if len(best) >= 3:
            hlines = best
    if len(hlines) < 3:
        return hlines, []
    band = ink[hlines[0]:hlines[-1]]
    vlines = [(s + e) // 2 for s, e in _runs(band.mean(0) > 0.6)]
    return hlines, vlines


def _grid_continues_below(ink, rows, columns):
    """Не принимаем внутреннюю линию за нижний край длинной таблицы."""
    end = rows[-1]
    if end + 10 >= ink.shape[0]:
        return False
    return sum(ink[end + 4:end + 11, max(0, x - 4):x + 5].any(1).mean() >= 0.65
               for x in columns) >= 3


def _recover_grid(image):
    ink = np.asarray(image) < 128
    rows, columns = _table_grid(ink)
    if len(rows) >= 3 and len(columns) >= 4:
        return image, ink, rows, columns, 0
    contrast = ImageOps.autocontrast(image, cutoff=1)
    candidates = []
    for angle in (0, -0.5, 0.5, -1, 1, -1.5, 1.5, -2, 2, -2.5, 2.5, -3, 3):
        rotated = contrast.rotate(angle, Image.Resampling.BICUBIC, fillcolor=255)
        mask = np.asarray(rotated) < 128
        hlines, vlines = _table_grid(mask)
        if len(vlines) == 5 and len(hlines) >= 4 and not _grid_continues_below(mask, hlines, vlines):
            candidates.append((rotated, mask, hlines, vlines, angle))
    return max(candidates, key=lambda item: (len(item[2]), -abs(item[4]))) if candidates else (image, ink, rows, columns, 0)


def cell_ink_fraction(image, ignore_rules=False):
    pixels = np.asarray(image)
    if image.width <= 4 or image.height <= 4:
        return 0.0
    # Серый фон и тень не являются текстом. Тонкая оставшаяся сетка тоже не должна
    # превращать пустую аудиторию отменённого занятия в «непрочитанный кабинет».
    threshold = min(192, float(np.percentile(pixels, 90)) - 24)
    foreground = pixels < threshold
    if ignore_rules:
        horizontal = foreground.mean(axis=1) > 0.5
        vertical = foreground.mean(axis=0) > 0.85
        foreground[horizontal, :] = False
        foreground[:, vertical] = False
        if image.width > 8 and image.height > 8 and not foreground[3:-3, 3:-3].any():
            return 0.0
    return float(foreground.mean())


def ocr_table(path, vocab=EXTRA_SUBJECTS, rooms=None, continued=False, alternate=False):
    """Находит сетку таблицы; продолжение листа может не содержать заголовок."""
    rooms = known_rooms() if rooms is None else rooms
    with Image.open(path) as source:
        image = source.convert("L")
    spread = _side_by_side(image)
    if not spread:
        return _read_table(image, vocab, rooms, continued, alternate)

    # У каждой страницы собственная сетка и шапка. Не переносим последнюю
    # группу слева на правую страницу и не публикуем половину распоряжения.
    left, right = [_read_table(page, vocab, rooms, False, alternate) for page in spread]
    if not left["ok"] or not right["ok"]:
        return {"ok": False, "error": "не прочитана одна из двух таблиц", "rows": []}
    titles = {re.sub(r"\W", "", t["title"].lower()) for t in (left, right) if t["title"]}
    if len(titles) > 1:
        return {"ok": False, "error": "разные заголовки таблиц", "rows": []}
    a, b = left["box"], right["box"]
    box = ([a[0], min(a[1], b[1]), b[2] + spread[0].width, max(a[3], b[3]), *image.size]
           if a and b else None)
    return {**left, "rows": left["rows"] + right["rows"], "box": box,
            "compact_recovery": left.get("compact_recovery") or right.get("compact_recovery"),
            "title": left["title"] or right["title"],
            "group_doubt": left["group_doubt"] or right["group_doubt"]}


def _side_by_side(image):
    """Разворот из двух страниц, как в №97. У одиночной таблицы нет двух полных сеток."""
    w, h = image.size
    if w <= h:
        return None
    pages = image.crop((0, 0, w // 2, h)), image.crop((w // 2, 0, w, h))
    for page in pages:
        _, cols = _table_grid(np.asarray(page) < 128)
        if len(cols) != 5 or cols[-1] - cols[0] < page.width * 0.6:
            return None
    return pages


def _group_under_cursor(image, box):
    """В снимке редактора курсор может закрыть первую цифру от рамки до рамки."""
    x, y, right, bottom = box
    crop = image.crop((x + 2, y + 1, right - 2, bottom))
    ink = np.asarray(crop) < 128
    if crop.height < 10:
        return None
    lines = np.flatnonzero(ink[:2].all(0) & ink[-2:].all(0) & (ink.mean(0) > 0.9))
    if len(lines) != 1 or ink[:, :lines[0]].any():
        return None
    col = int(lines[0])
    crop.paste(255, (col, 0, col + 1, crop.height))
    reads = [_tesseract(ImageOps.expand(crop.resize((crop.width * k, crop.height * k), Image.LANCZOS),
                                        border=20, fill=255), 7) for k in (3, 5)]
    return reads[0] if reads[0] == reads[1] and reads[0] in known_groups() else None


def _small_line(image, box, scale, mode=7):
    left, top, right, bottom = box
    if right - left < 4 or bottom - top < 3:
        return ""
    band = image.crop((left + 1, top + 1, right - 1, bottom))
    large = band.resize((band.width * scale, band.height * scale), Image.LANCZOS)
    return _tesseract(ImageOps.expand(large, 12, 255), mode)


def _confirm_hall(image, box, tiny):
    """Мелкая надпись «актовый» в графе аудитории. Не используем догадки по предмету."""
    if tiny:
        left, top, right, bottom = box
        crop = image.crop((left + 1, top + 1, right, bottom))
        if all(read_binary_cell(crop, k, 210, 8).casefold() == "актовый" for k in (6, 7)):
            return True
    return all(_small_line(image, box, k).casefold() == "актовый" for k in (3, 5))


def _small_table_header(image, columns, top, bottom):
    """Мелкая шапка. Вся строка сохраняет крайние буквы и разделители ячеек."""
    if len(columns) != 5 or not 8 <= bottom - top <= 16:
        return False
    for scale in (3, 5):
        line = _small_line(image, (columns[0], top, columns[-1], bottom), scale).casefold()
        if not re.match(r"^[гт]руппа\s*\|\s*урок\s*\|", line) or line.count("|") < 3 or re.search(r"\d", line):
            return False
    return True


def _photo_table_header(image, columns, top, bottom):
    """На фото ВК граница ячейки может срезать букву в слове «группа»."""
    if len(columns) != 5 or not 17 <= bottom - top <= 42:
        return False
    box = (columns[0] + 1, top + 1, columns[-1] - 1, bottom - 2)
    for scale in (2, 3):
        text = _small_line(image, box, scale).casefold()
        if not re.fullmatch(r"\s*группа\s*\|\s*урок\s*\|\s*[а-яё ]{8,60}\|\s*аудитория\s*", text):
            return False
    return True


def _confirm_consultation(image, box, vocab, original):
    match = re.fullmatch(r"(.+?)\s*\{?\(\s*консульта[цп]ия\s*\)", original, re.I)
    if not match or match[1] == CANCEL or match[1] not in vocab or "/" in match[1]:
        return None
    expected = match[1] + " (КОНСУЛЬТАЦИЯ)"
    if all(_small_line(image, box, k, 6).casefold() == expected.casefold() for k in (3, 5)):
        return expected
    return None


def _compact_title(image, box, original):
    """При расхождении чтений проверяем всю строку дня и недели на двух масштабах."""
    titles = [_small_line(image, box, k) for k in (3, 5)]
    if (titles[0] == titles[1] and title_week(titles[0])
            and title_week(original) in (None, title_week(titles[0]))):
        return titles[0]
    left, top, right, bottom = box
    band = image.crop((left + 1, top + 1, right - 1, bottom))
    a, b = (read_binary_cell(band, k, threshold, 7) for k, threshold in ((4, 160), (6, 210)))
    if a == b and re.fullmatch(r"(?:Понедельник|Вторник|Среда|Четверг|Пятница|Суббота), [12]-я неделя", a):
        if all(title_week(t) in (None, title_week(a)) for t in [original, *titles]):
            return a
    return original


def _compact_subject(image, box, vocab, original):
    """Мелкий шрифт. Не меняем код, не склеиваем подгруппы и не угадываем отмены."""
    if not 8 <= box[3] - box[1] <= 16:
        return None
    if _looks_like_language_pair(original):
        # У мелких строк с языками граница таблицы мешает обычному чтению.
        # Порядок подгрупп связан с порядком кабинетов, поэтому проверяем оба места.
        if "/" not in original:
            return None
        first, second = (_small_line(image, box, scale, 6) for scale in (4, 5))
        if (first and first == second and _same_language_slots(original, first)
                and original.partition("(")[0].strip().casefold() == first.partition("(")[0].strip().casefold()):
            return _exact_language_pair(first, vocab)
        return None
    if "/" in original:
        return None
    choices = []
    for scale in (4, 5):
        text = _small_line(image, box, scale, 6)
        if not text or "/" in text:
            return None
        if text.casefold() == "мероприятие":
            choices.append("Мероприятие")
            continue
        name, ok = snap_subject(text, vocab)
        code = subject_code(name)
        if (not ok or name == CANCEL or name not in vocab or subject_code(text) != code or
                (subject_code(original) and subject_code(original) != code)):
            return None
        # A near match is acceptable only for a long label with the same explicit code.
        if text.casefold() != name.casefold() and not (code and len(name) > 30 and
                difflib.SequenceMatcher(None, text.casefold(), name.casefold()).ratio() >= 0.96):
            return None
        choices.append(name)
    return choices[0] if choices[0] == choices[1] else None


def _read_table(image, vocab, rooms, continued, alternate):
    im, ink, hlines, vlines, angle = _recover_grid(image)
    if im.width > im.height and len(vlines) >= 9:
        return {"ok": False, "error": "не удалось разделить таблицы", "rows": []}
    if len(hlines) < 3:
        return {"ok": False, "error": "таблица не найдена", "rows": []}
    if len(vlines) < 4:
        return {"ok": False, "error": "не найдены столбцы таблицы", "rows": []}
    row_h = np.median(np.diff(hlines))
    scale = max(3, int(round(66 / max(row_h, 1))))
    tiny = 8 <= row_h <= 11 and len(vlines) == 5 and not angle

    def cell(x0, x1, y0, y1, psm, k=None, pad=False, lang="rus", extra=()):
        # В низких строках поля по 3 пикселя срезают нижние части букв (Д -> Л).
        # У крупных строк прежние поля убирают толстые/размытые линии сетки.
        # У очень мелкой сетки высота букв всего 8–10 точек. Оставляем весь
        # просвет между линиями и добавляем белое поле уже после увеличения.
        full = tiny and in_table
        c = im.crop((x0 + 3, y0 + 2, x1 - 2, y1 - 2) if photo_header
                    else (x0 + 1, y0 + 1, x1, y1) if full
                    else (x0 + 3, y0 + 2, x1 - 3, y1 - 1) if alternate and row_h < 24
                    else (x0 + 3, y0 + 3, x1 - 3, y1 - 3) if alternate
                    else (x0 + 2, y0 + 2, x1 - 1, y1 - 1))
        # пусто ли: считаем и серые точки — мелкий размытый текст бывает совсем не чёрным,
        # и «11-В» иначе принимается за пустую ячейку (строка молча уходит предыдущей группе)
        dark = cell_ink_fraction(c, ignore_rules=(x0 == vlines[3]))
        if dark < 0.004:
            return "", dark
        if full and not k:
            k = 4 if alternate else 3
            if x0 == vlines[0]:
                k = 9 if alternate else 7
            if x0 == vlines[1]:
                k, lang = (8 if alternate else 6), "eng"
        k = k or scale
        c = c.resize((c.width * k, c.height * k), Image.LANCZOS)
        if alternate:
            c = ImageOps.autocontrast(c)
        if photo_header:
            c = ImageOps.expand(c, border=16, fill=255)
        elif full:
            c = ImageOps.expand(c, border=16 if alternate else 12, fill=255)
        elif pad or (alternate and psm == 7):  # белое поле вокруг мелких знаков
            c = ImageOps.expand(c, border=c.height // 2, fill=255)
        return _tesseract(c, psm, lang, extra), dark

    # горизонтальные линии только в столбце групп: у объединённой ячейки («11-Д» на две строки) между её строками
    # линии нет, и название стоит посередине — построчное чтение режет его пополам
    gcol = ink[hlines[0]:hlines[-1] + 1, vlines[0] + 3:vlines[1] - 2]
    glines = [hlines[0] + (s + e) // 2 for s, e in _runs(gcol.mean(1) > 0.6)] if gcol.shape[1] > 4 else []

    def group_span(y0, y1):
        a = max([y for y in glines if y <= y0 + 3], default=y0)
        b = min([y for y in glines if y >= y1 - 3], default=y1)
        return (a, b) if b - a > 1.5 * (y1 - y0) else (y0, y1)

    title, rows, in_table, group, group_doubt = "", [], continued, None, False
    compact_recovery = row_h <= 11
    photo_header = False
    group_sure = True  # группа текущего блока прочитана уверенно — следующие строки блока наследуют это
    for y0, y1 in zip(hlines, hlines[1:]):
        if y1 - y0 < 8:
            continue
        texts = [cell(x0, x1, y0, y1, 6 if i == 2 else 7) for i, (x0, x1) in enumerate(zip(vlines, vlines[1:]))]
        gy0, gy1 = group_span(y0, y1)
        if in_table and (gy0, gy1) != (y0, y1):
            # объединённая ячейка группы: читаем её целиком на первой строке, на следующих строках группа та же
            texts[0] = cell(vlines[0], vlines[1], gy0, gy1, 7) if abs(y0 - gy0) <= 4 else ("", 0)
        raw = [t for t, _ in texts]
        if in_table and not any(raw) and all(d < 0.004 for _, d in texts):
            continue  # пустая строка (хвост у обрезанного снизу снимка) — не строка таблицы
        joined = " ".join(raw).lower()
        header = "урок" in joined and ("групп" in joined or "трупп" in joined)
        if not in_table and not header:
            header = "дисциплин" in joined and "аудитор" in joined and bool(re.search(r"групп|урок", joined))
        if alternate and not in_table and "групп" in joined:
            header_crop = im.crop((vlines[1] + 2, y0 + 2, vlines[2] - 1, y1 - 1))
            header_crop = header_crop.resize((header_crop.width * scale, header_crop.height * scale), Image.LANCZOS)
            lesson_header = _tesseract(header_crop, 7).lower()
            header = header or "урок" in lesson_header
        if not in_table and not header and y0 in hlines[:6]:
            if row_h <= 16:
                header = _small_table_header(im, vlines, y0, y1)
            elif "урок" in joined and "аудитор" in joined:
                header = photo_header = _photo_table_header(im, vlines, y0, y1)
            compact_recovery |= header
        if header and not in_table and row_h <= 16:
            pos = hlines.index(y0)
            if pos and 8 <= y0 - hlines[pos - 1] <= 16:
                box = (vlines[0], hlines[pos - 1], vlines[-1], y0)
                title = _compact_title(im, box, title)
        if not in_table or header or ("недел" in joined and not re.search(r"\d", raw[1] if len(raw) > 1 else "")):
            if "недел" in joined:
                title = next(t for t in raw if "недел" in t.lower())
            if header:
                in_table = True
            continue
        g_text, g_dark = texts[0]
        g, g_ok = normalize_group(g_text)
        g_ink = g_dark >= 0.004  # в ячейке группы что-то есть (даже если прочиталась пустота)
        if g_ink:
            # ещё два чтения с белым полем; группа — за которую большинство настоящих прочтений
            group_scales = (6, 8 if alternate else 9) if tiny else (4, 5)
            reads = [g_text] + [cell(vlines[0], vlines[1], gy0, gy1, 7, k, pad=True)[0] for k in group_scales]
            g_text = " ".join(r for r in reads if r)
            known = [n for n, ok in map(normalize_group, reads) if n and ok]
            best, sure = _vote(known)
            if best:
                g, g_ok = best, sure
            for k in (3, 5, 2):  # ничего не прочиталось как группа — пробуем другой масштаб
                if g and g_ok:
                    break
                g2, ok2 = normalize_group(cell(vlines[0], vlines[1], gy0, gy1, 7, k)[0])
                if g2 and (ok2 or not g):
                    g, g_ok = g2, ok2
            if not g:
                recovered = _group_under_cursor(im, (vlines[0], gy0, vlines[1], gy1))
                if recovered:
                    g, g_ok = recovered, True
            if not g and row_h <= 16 and gy1 - gy0 <= 100:
                # У объединённой ячейки «11-Л» на малом масштабе читается как «и-Л».
                literal = [_small_line(im, (vlines[0], gy0, vlines[1], gy1), k).upper() for k in (6, 8)]
                if literal[0] == literal[1] and literal[0] in known_groups():
                    g, g_ok = literal[0], True
        if g:
            group, group_sure = g, g_ok
            group_doubt |= not g_ok  # название группы прочитано криво — строка может быть чьей угодно
        elif not g_ok or re.search(r"[0-9А-Яа-яA-Za-z]", g_text) or (g_ink and not g_text and g_dark > 0.03):
            # в ячейке группы что-то написано, но прочитать не вышло:
            # не приписываем строку предыдущей группе молча
            group, group_sure, group_doubt = "?", False, True
        if group is None:  # первая строка таблицы, а группа не прочиталась — не терять строку молча
            group, group_sure, group_doubt = "?", False, True
        review = [] if group_sure else ["OCR: группа не подтверждена"]
        # урок: обычное чтение и ещё четыре разными способами (подобраны на мелких картинках 19.10–02.11:
        # каждый способ где-то ошибается, большинство — нет); берём то, за что большинство
        lesson_reads = [raw[1] if len(raw) > 1 else ""]
        if lesson_reads[0]:
            # На малой высоте три чтения с небольшим увеличением путают 5–6 с 3–6.
            a, b = (7, 9) if tiny else (5, 3)
            lesson_reads += [cell(vlines[1], vlines[2], y0, y1, 7, k, pad=True, lang=lang, extra=extra)[0]
                             for k, lang, extra in ((a, "eng", DIGITS), (b, "eng", DIGITS), (4, "rus", DIGITS), (4, "rus", ()))]
        parsed = [(tuple(l), t) for l, t in map(parse_lessons, lesson_reads)]
        got = [p for p in parsed if p[0] or p[1]]
        best, lessons_sure = _vote(got)
        if photo_header and best and best[1] and len(set(got)) > 1:
            # На размытом фото точки и нули сливаются. Показываем кандидата,
            # но расхождение во времени всегда требует сверки с оригиналом.
            if parsed[1] == parsed[2] and parsed[1][1]:
                small = cell(vlines[1], vlines[2], y0, y1, 7, 2)[0]
                if parse_lessons(small)[1] == parsed[1][1]:
                    best = parsed[1]
            lessons_sure = False
        if len(got) < VOTE_SHARE * len(parsed):
            lessons_sure = False  # большинство чтений вообще ничего не прочитало — одно чтение не доказательство
        lessons, time = (list(best[0]), best[1]) if best else ([], None)
        if best and not lessons_sure:
            review.append("OCR: чтения номеров уроков расходятся")
        if best and len(lessons) == 1 and any(len(value[0]) > 1 for value in parsed):
            review.append("OCR: одиночный урок расходится с чтением диапазона")
        subject = raw[2] if len(raw) > 2 else ""
        room = fix_digits(raw[3]) if len(raw) > 3 else ""
        room_alts = []
        if len(raw) > 3 and re.match(r"\s*ак", raw[3], re.I):  # «АкКтТ.ЗАЛ» — актовый зал, это кабинет 1-34
            room = "1-34"
        elif len(raw) > 3 and raw[3]:
            # кабинет: несколько масштабов; «]» в конце — это 7 или 1 (на мелкой картинке не различить)
            room_reads = [raw[3]] + [cell(vlines[3], vlines[4], y0, y1, 7, k, pad=pad,
                                           lang="eng" if tiny and k != 6 else "rus")[0]
                                     for k, pad in ((3, False), (6, False), (4, True))]
            votes = Counter()
            for r in room_reads:
                r = r.replace(" ", "")
                variants = {snap_room(fix_digits(r), rooms), snap_room(fix_digits(r.replace("]", "7")), rooms)}
                votes.update(v for v in variants if is_known_room(v, rooms))
            if votes:
                room_alts = [v for i, (v, n) in enumerate(votes.most_common()) if i == 0 or n >= ROOM_ALT_MIN]
                room = room_alts[0]  # прочтения расходятся — решит сверка (check_with_schedule)
        if not re.search(r"\d-\d", room):
            m = re.search(r"\s*[|\]]?\s*(\d-\d{1,2})\s*$", subject)
            room = m.group(1) if m else ""
            if m:
                subject = subject[:m.start()]
        room = snap_room(room, rooms)
        if len(texts) > 3 and ((room and not is_known_room(room, rooms)) or (not room and texts[3][1] > 0.01)):
            confirmed_room = _reread_room(im, (vlines[3], y0, vlines[4], y1), rooms, raw[3])
            if confirmed_room:
                room, room_alts = confirmed_room, [confirmed_room]
            elif (not room and row_h <= 16 and "1-34" in rooms and not re.search(r"[/;]", raw[3])
                  and _confirm_hall(im, (vlines[3], y0, vlines[4], y1), tiny)):
                room, room_alts = "1-34", ["1-34"]
        subject = subject.strip(" |]")
        study = (not lessons and not time and not room and len(texts) == 4
                 and texts[1][1] < 0.004 and texts[3][1] < 0.004
                 and _confirm_self_study(im, (vlines[2], y0, vlines[3], y1), subject))
        subject, s_ok = (SELF_STUDY, True) if study else snap_subject(subject, vocab)
        if not s_ok and "консульт" in subject.casefold():
            confirmed = _confirm_consultation(im, (vlines[2], y0, vlines[3], y1), vocab, subject)
            if confirmed:
                subject, s_ok = confirmed, True
        elif not s_ok and "экзам" not in subject.casefold():
            confirmed = _reread_legacy_subject(im, (vlines[2], y0, vlines[3], y1), vocab, original=subject)
            if not confirmed and row_h <= 16:
                confirmed = _compact_subject(im, (vlines[2], y0, vlines[3], y1), vocab, raw[2])
            if confirmed:
                subject, s_ok = confirmed, True
        if not subject and texts[2][1] > 0.01:  # в ячейке что-то написано, а прочиталась пустота
            s_ok = False
        if not lessons and not time and not study:
            review.append("OCR: номера уроков или время не прочитались")
        if len(lessons) >= 7 and lessons[0] == 1:  # «1-8» на мелкой картинке — обычно неверно прочитанное «7-8»
            review.append("Проверка диапазона: длинный диапазон с первого урока")
        if len(lessons) > 1 and (lessons[0] % 2 == 0 or lessons[-1] % 2 == 1):
            review.append("Проверка диапазона: границы не совпадают с учебными парами")
        if not room and len(texts) > 3 and texts[3][1] > 0.01:
            review.append("OCR: кабинет не прочитался в непустой ячейке")
        elif room and not is_known_room(room, rooms):
            review.append("OCR/справочник: кабинет или часть списка кабинетов не подтверждены")
        if not s_ok:
            review.append("OCR/справочник: название дисциплины не подтверждено")
        rows.append({"group": group, "lessons": lessons, "time": time, "subject": subject,
                     "room": room, "uncertain": bool(review), "raw": raw, "review": review,
                     "room_alts": room_alts if len(room_alts) > 1 else []})
    return {"ok": in_table and bool(rows), "title": title, "rows": rows,
            "compact_recovery": bool(compact_recovery),
            # рамка таблицы на картинке: сайт показывает только её, крупно (x0, y0, x1, y1, ширина, высота)
            "box": None if angle else [int(vlines[0]), int(hlines[0]), int(vlines[-1]), int(hlines[-1]), im.width, im.height],
            "deskew_angle": angle,
            "group_doubt": group_doubt,
            "error": None if in_table else "не найдена шапка таблицы", "in_table": in_table}


def expected_week(date, anchor=None):
    """Номер недели (1/2) по расчёту от опорной даты расписания — как weekNumber в site/agenda.js."""
    if anchor is None:  # у всех групп одна нумерация недель — берём у первой в списке
        first = json.loads((DATA / "groups" / "index.json").read_text(encoding="utf-8"))["groups"][0]["file"]
        anchor = json.loads((DATA / "groups" / first).read_text(encoding="utf-8")).get("week_anchor")
    if not anchor:
        return None
    weeks = (dt.date.fromisoformat(date) - dt.date.fromisoformat(anchor["date"])).days // 7
    return anchor["week"] if weeks % 2 == 0 else 3 - anchor["week"]


def title_week(title):
    m = re.search(r"([12])\s*-?\s*я\s+недел", title or "")
    return int(m.group(1)) if m else None


def fix_week_anchor(out_dir=OUT_DIR, groups_dir=ROOT / "data" / "groups", log=print):
    """Техникум сменил нумерацию недель (например, с нового учебного года снова с 1-й) — переносим опорную неделю во все
    расписания групп, и сайт дальше считает по-новому сам. Чтобы не сработать на ошибку (в шаблоне распоряжения забыли
    поменять номер недели, неверно распознан заголовок), нужно: распоряжения из двух разных календарных недель подряд,
    номера в них чередуются (1 -> 2 или 2 -> 1), и ни одно из последних трёх не сходится с расчётом. Перенос записывается
    в data/notices.txt — ежечасная проверка открывает об этом задачу. True, если перенесли."""
    anchor_now = next((json.loads(p.read_text(encoding="utf-8")).get("week_anchor") for p in sorted(groups_dir.glob("*.json"))
                       if p.name != "index.json" and "week_anchor" in json.loads(p.read_text(encoding="utf-8"))), None)
    days = []
    for p in sorted(out_dir.glob("????-??-??.json")):
        z = json.loads(p.read_text(encoding="utf-8"))
        w = title_week(z.get("title"))
        if w:
            days.append((z["date"], w))
    last = days[-3:]
    if len(last) < 3 or any(expected_week(d, anchor_now) in (None, w) for d, w in last):
        return False
    monday = lambda d: dt.date.fromisoformat(d) - dt.timedelta(days=dt.date.fromisoformat(d).weekday())
    weeks = {}
    for d, w in last:
        weeks.setdefault(monday(d), set()).add(w)
    keys = sorted(weeks)
    if len(keys) < 2 or (keys[-1] - keys[-2]).days != 7 or any(len(v) > 1 for v in weeks.values()) or weeks[keys[-1]] == weeks[keys[-2]]:
        return False  # всё в одной неделе или номера не чередуются — похоже на забытый шаблон, а не на смену нумерации
    date, week = last[-1]
    anchor = {"date": monday(date).isoformat(), "week": week}
    for path in sorted(groups_dir.glob("*.json")):
        s = json.loads(path.read_text(encoding="utf-8"))
        if "week_anchor" in s:
            s["week_anchor"] = anchor
            write_atomic(path, json.dumps(s, ensure_ascii=False, indent=1))
    note = (f"Сменилась нумерация недель: распоряжения {', '.join(d for d, _ in last)} называют другую неделю, чем по расчёту. "
            f"Опорная неделя теперь {anchor['date']} — {anchor['week']}-я. Проверьте по распоряжениям, что это так; если нет — "
            f"верните week_anchor в data/groups/*.json.")
    add_notice(note, groups_dir.parent / "notices.txt")
    log(note)
    return True


def add_notice(text, path=ROOT / "data" / "notices.txt"):
    """Заметка человеку: ежечасная проверка (tools/sources.py) откроет по ней задачу на GitHub."""
    old = path.read_text(encoding="utf-8") if path.exists() else ""
    write_atomic(path, old + text.strip() + "\n")


POPRAVKI = ROOT / "data" / "zameny_popravki.json"


def apply_manual(meta, popravki=None, notices=ROOT / "data" / "notices.txt"):
    """Ручная поправка дня (data/zameny_popravki.json, сверено с картинкой человеком) — поверх распознавания,
    пока картинки распоряжения те же. Перезалили картинку — поправка не подходит: остаётся распознанное,
    а человеку — заметка (задача)."""
    if popravki is None:
        popravki = json.loads(POPRAVKI.read_text(encoding="utf-8")) if POPRAVKI.exists() else {}
    p = popravki.get("days", {}).get(meta["date"])
    if not p:
        return meta
    if p["images"] != [i["sha1"] for i in meta["images"]]:
        meta["manual_outdated"] = True
        add_notice(f"{meta['date']}: учебная часть перезалила распоряжение — ручная поправка замен больше не подходит, "
                   f"на сайте снова распознанное автоматически. Сверьте с картинкой и обновите data/zameny_popravki.json.", notices)
        return meta
    meta.update(all_changes=p["all_changes"], title=p.get("title") or meta.get("title", ""), ocr_ok=True, ocr_uncertain=False,
                ocr_group_doubt=False, groups_in_order=sorted(p["all_changes"]), checked_by_hand=p.get("note") or True)
    meta["week_doubt"] = week_doubt(meta["date"], meta["title"])
    meta.pop("manual_outdated", None)
    return meta


def matching_originals(out_dir, images):
    """При незавершённой загрузке картинка уже могла смениться, а JSON ещё нет."""
    for image in images:
        src = out_dir / image.get("file", "")
        if (src.parent != out_dir or not src.is_file()
                or hashlib.sha1(src.read_bytes()).hexdigest() != image.get("sha1")):
            return False
    return bool(images)


def apply_saved_reviews(out_dir=OUT_DIR, registry=POPRAVKI, log=print):
    """Учесть позднюю сверку, даже если на странице техникума уже другой день."""
    if not registry.exists():
        return
    corrections = json.loads(registry.read_text(encoding="utf-8"))
    for date, review in corrections.get("days", {}).items():
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date):
            continue
        path = out_dir / f"{date}.json"
        if not path.is_file():
            continue
        meta = json.loads(path.read_text(encoding="utf-8"))
        images = meta.get("images") or []
        if (meta.get("date") != date or meta.get("manual") or meta.get("checked_by_hand")
                or not images or [i.get("sha1") for i in images] != review["images"]):
            continue
        if matching_originals(out_dir, images):
            apply_manual(meta, corrections)
            meta.pop("retained_previous", None)
            write_atomic(path, json.dumps(meta, ensure_ascii=False, indent=1))
            log(f"{date}: применена сверка сохранённого распоряжения")


def week_doubt(date, title):
    t, e = title_week(title), expected_week(date)
    return bool(t and e and t != e)


def check_with_schedule(tables, date, title="", schedules=None, past=None):
    """Сверка распознанного с расписанием групп и прошлыми заменами (меняет строки на месте):
    - кабинет прочитался по-разному (ничья) — берём тот, что у группы по этому предмету в расписании
      или в прошлых распоряжениях; не нашёлся — строка неуверенная;
    - отменяют уроки, которых у группы в этот день по расписанию нет, — скорее всего, неверно
      прочитана группа или номера уроков: строка неуверенная."""
    if schedules is None:
        idx = json.loads((DATA / "groups" / "index.json").read_text(encoding="utf-8"))
        schedules = {g["group"]: json.loads((DATA / "groups" / g["file"]).read_text(encoding="utf-8"))
                     for g in idx["groups"]}
    if past is None:
        past = past_rooms(before=date)
    wd = dt.date.fromisoformat(date).isoweekday()
    week = expected_week(date) or title_week(title)  # заголовок распознаётся один раз — верим расчёту
    for t in tables:
        for r in t["rows"]:
            s = schedules.get(r["group"])
            alts = r.pop("room_alts", None) or []
            if not s:
                if len(alts) > 1:
                    r["uncertain"] = True
                    r.setdefault("review", []).append("Справочник: нет расписания группы для сверки кабинета")
                continue
            if len(alts) > 1:
                own = {e["room"] for d in s["days"].values() for e in d if e["subject"] == r["subject"]}
                hits = [a for a in alts if a in own] or [a for a in alts if a in past.get((r["group"], r["subject"]), ())]
                if len(hits) == 1:
                    r["room"] = hits[0]
                else:
                    r["uncertain"] = True  # прочтения расходятся, и расписание не подсказывает
                    r.setdefault("review", []).append("Справочник: расписание и архив не разрешили спор о кабинете")
            day = [e for e in s["days"].get(str(wd), []) if not (e.get("week") and week and e["week"] != week)]
            have = {n for e in day for n in e["lessons"]}
            if r["subject"] == CANCEL and r["lessons"] and not set(r["lessons"]) & have:
                r["uncertain"] = True
                r.setdefault("review", []).append("Расписание: ни один отменяемый урок не найден")
    counts = Counter(r["group"] for t in tables for r in t["rows"])
    for t in tables:
        for r in t["rows"]:
            if r["subject"] == SELF_STUDY and counts[r["group"]] > 1:
                r["uncertain"] = True
                r.setdefault("review", []).append("Самоподготовка и другие строки одной группы")
    return tables


def past_rooms(before=None, archive=None):
    """Кабинеты из прошлых распоряжений: {(группа, предмет): {кабинеты}} — чтобы решать ничью по кабинету."""
    import gzip
    archive = archive or DATA / "archive"
    out = {}
    for p in sorted(archive.glob("????-??.json.gz")):
        for date, z in json.loads(gzip.decompress(p.read_bytes()).decode("utf-8")).items():
            if before and date >= before:
                continue
            for g, rows in (z.get("all_changes") or {}).items():
                for r in rows:
                    if r.get("room") and not r.get("uncertain"):
                        out.setdefault((g, r["subject"]), set()).add(r["room"])
    return out


def ocr_uncertain(tables, all_changes):
    """Что-то в распоряжении распознано неуверенно (у любой группы) — сайт попросит сверить с картинкой."""
    return any(t.get("group_doubt") for t in tables) or any(r["uncertain"] for rows in all_changes.values() for r in rows)


def group_changes(table, group):
    return [{k: r[k] for k in ("lessons", "time", "subject", "room", "uncertain")}
            for r in table["rows"] if r["group"] == group]


def all_group_changes(tables):
    """Строки замен по всем группам: {"21-С": [...], ...}; «?» — группа не распозналась."""
    out = {}
    for t in tables:
        for r in t["rows"]:
            if r["group"]:
                out.setdefault(r["group"], []).append(
                    {k: r[k] for k in ("lessons", "time", "subject", "room", "uncertain")})
    return out


# ---------- сохранение ----------

def subject_vocab():
    names = set()
    for path in sorted((DATA / "groups").glob("*.json")):
        sched = json.loads(path.read_text(encoding="utf-8"))
        names |= {l["subject"] for day in sched.get("days", {}).values() for l in day}
    calendar_path = DATA / "calendar.json"
    if calendar_path.exists():
        calendar = json.loads(calendar_path.read_text(encoding="utf-8"))
        for group in calendar.get("groups", {}).values():
            for period in group.get("periods", []):
                name = period.get("name", "").strip()
                if period.get("type") == "praktika" and name:
                    names.add(name)
                    # В распоряжении вид практики может быть указан без специализации.
                    if re.match(r"^Учебная практика(?:$|[: (])", name):
                        names.add("Учебная практика")
    return sorted(names | set(EXTRA_SUBJECTS))


def protect_compact_order(meta, tables):
    """В мелкой сетке одна ошибка может сдвинуть все группы. Сохраняем картинку для сверки."""
    if any(t.get("compact_recovery") for t in tables) and (
            not meta.get("ocr_ok") or meta.get("ocr_uncertain") or meta.get("week_doubt") or meta.get("ocr_group_doubt")):
        meta.update(ocr_ok=False, ocr_uncertain=True, groups_in_order=[], all_changes={})


def retain_previous_on_failure(meta, old):
    """Если не прочитана хотя бы одна страница, не смешиваем неполные строки с прежним расписанием."""
    if not meta.get('images') or meta.get('ocr_ok'):
        return meta
    meta.update(ocr_uncertain=True, all_changes={}, groups_in_order=[])
    meta.pop('retained_previous', None)
    if old and old.get('all_changes') and (old.get('ocr_ok') is not False or old.get('retained_previous')):
        meta['all_changes'] = old['all_changes']
        meta['groups_in_order'] = old.get('groups_in_order') or sorted(old['all_changes'])
        meta['title'] = old.get('title') or meta.get('title', '')
        meta['retained_previous'] = True
    return meta


def ocr_retry_due(old, now):
    """Retry failed current/future orders at most hourly, without treating them as new orders."""
    if not old or not old.get("images") or old.get("ocr_ok") is not False:
        return False
    if old.get("manual") or old.get("checked_by_hand"):
        return False
    if old["date"] < now.date().isoformat():
        return False
    try:
        last = dt.datetime.fromisoformat(old.get("ocr_retry_at") or old["fetched_at"])
        return now - last >= dt.timedelta(hours=1)
    except (KeyError, TypeError, ValueError):
        return True


def process_block(block, session, vocab, out_dir=OUT_DIR, log=print):
    """Скачивает картинки дня, распознаёт, пишет <date>.json. True, если что-то изменилось."""
    date = block["date"]
    out_dir.mkdir(parents=True, exist_ok=True)
    meta_path = out_dir / f"{date}.json"
    old = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.exists() else None
    if old and old.get("manual"):
        # замена сверена человеком с распоряжения — автоматика её не трогает (и картинку тоже)
        log(f"{date}: замена сверена вручную — не перезаписываю")
        return False

    images, blobs = [], []
    for i, url in enumerate(block["images"], 1):
        r = session.get(url, timeout=60, headers=UA)
        r.raise_for_status()
        blobs.append(r.content)
        ext = ".jpg" if r.content[:2] == b"\xff\xd8" else ".png"  # бывает и JPEG — имя по содержимому
        images.append({"url": url, "file": f"{date}-{i}{ext}", "sha1": hashlib.sha1(r.content).hexdigest()})
    now = dt.datetime.now(TZ)
    same_images = bool(old and [i["sha1"] for i in old["images"]] == [i["sha1"] for i in images])
    if same_images and not ocr_retry_due(old, now):
        # После оборванной записи хеши в JSON верны, а самого скана может не быть.
        restored = False
        for i, (img, blob) in enumerate(zip(old["images"], blobs), 1):
            if img.get("file") in (f"{date}-{i}.png", f"{date}-{i}.jpg") and not matching_originals(out_dir, [img]):
                write_atomic(out_dir / img["file"], blob)
                restored = True
        log(f"{date}: восстановлены исходные картинки" if restored else f"{date}: без изменений")
        return restored
    if same_images:
        log(f"{date}: повторное распознавание после сбоя OCR")

    # Не подменяем опубликованные сканы, пока не удалось открыть все страницы.
    tables = []
    for img, blob in zip(images, blobs):
        # шапка уже нашлась на предыдущей картинке дня — эта может быть продолжением таблицы без шапки
        t = ocr_table(io.BytesIO(blob), vocab, continued=any(x.get("in_table") for x in tables),
                      alternate=same_images)
        if t.get("box"):
            img["table"] = t["box"]
        tables.append(t)
    check_with_schedule(tables, date, next((t["title"] for t in tables if t.get("title")), ""))
    all_changes = all_group_changes(tables)
    meta = {
        "date": date,
        "source": URL,
        "fetched_at": dt.datetime.now(TZ).isoformat(timespec="minutes"),
        # когда распоряжение впервые появилось на сайте техникума (по нашим проверкам; не меняется,
        # даже если потом перевыложат исправленное) — для tools/publish_times.py
        "first_seen": (old or {}).get("first_seen") or (old or {}).get("fetched_at") or dt.datetime.now(TZ).isoformat(timespec="minutes"),
        # распоряжение перевыложили (картинки другие): когда и какими были замены до исправления —
        # сайт покажет «Замены обновлены» и что именно поменялось у группы
        "updated_at": dt.datetime.now(TZ).isoformat(timespec="minutes") if old else None,
        "prev_all_changes": (old.get("all_changes") or {}) if old else None,
        "images": images,
        "title": next((t["title"] for t in tables if t.get("title")), ""),
        "po_raspisaniyu": not images,
        "ocr_ok": all(t["ok"] for t in tables),
        "ocr_uncertain": ocr_uncertain(tables, all_changes),
        "ocr_group_doubt": any(t.get("group_doubt") for t in tables),
        # номер недели в заголовке не совпал с расчётом: сайт верит расчёту и просит сверить с картинкой
        "week_doubt": week_doubt(date, next((t["title"] for t in tables if t.get("title")), "")),
        "groups_in_order": sorted({r["group"] for t in tables for r in t["rows"] if r["group"]}),
        "all_changes": all_changes,
    }
    protect_compact_order(meta, tables)
    apply_manual(meta)
    retain_previous_on_failure(meta, old)
    if same_images:
        # A re-read is not a new publication by the college.
        for key in ("fetched_at", "first_seen", "updated_at", "prev_all_changes"):
            if key in old:
                meta[key] = old[key]
        meta["ocr_retry_at"] = now.isoformat(timespec="minutes")
    payload = json.dumps(meta, ensure_ascii=False, indent=1)
    for img, blob in zip(images, blobs):
        write_atomic(out_dir / img["file"], blob)
    write_atomic(meta_path, payload)
    log(f"{date}: {len(images)} картинок, групп с заменами {len(meta['all_changes'])}, ocr_ok={meta['ocr_ok']}")
    return True


def reprocess(out_dir=OUT_DIR, vocab=None, log=print):
    """Заново распознать уже сохранённые картинки (после улучшений OCR)."""
    vocab = vocab or subject_vocab()
    for path in sorted(out_dir.glob("????-??-??.json")):
        meta = json.loads(path.read_text(encoding="utf-8"))
        if meta.get("manual") or meta.get("checked_by_hand"):
            log(f"{meta['date']}: замена сверена вручную — не трогаю")
            continue
        if not meta["images"]:
            continue
        if not matching_originals(out_dir, meta["images"]):
            log(f"{meta['date']}: исходные изображения отсутствуют или изменились — нужна повторная загрузка")
            continue
        tables = []
        for i in meta["images"]:
            tables.append(ocr_table(out_dir / i["file"], vocab, continued=any(x.get("in_table") for x in tables)))
        check_with_schedule(tables, meta["date"], next((t["title"] for t in tables if t.get("title")), ""))
        for i, t in zip(meta["images"], tables):
            if t.get("box"):
                i["table"] = t["box"]
        all_changes = all_group_changes(tables)
        old = dict(meta)
        meta.pop("group", None)
        meta.pop("changes", None)
        meta.update(title=next((t["title"] for t in tables if t.get("title")), "") or meta.get("title", ""),
                    ocr_ok=all(t["ok"] for t in tables),
                    ocr_uncertain=ocr_uncertain(tables, all_changes),
                    ocr_group_doubt=any(t.get("group_doubt") for t in tables),
                    week_doubt=week_doubt(meta["date"], next((t["title"] for t in tables if t.get("title")), "")),
                    groups_in_order=sorted({r["group"] for t in tables for r in t["rows"] if r["group"]}),
                    all_changes=all_changes)
        protect_compact_order(meta, tables)
        apply_manual(meta)
        meta.pop('retained_previous', None)
        retain_previous_on_failure(meta, old)
        write_atomic(path, json.dumps(meta, ensure_ascii=False, indent=1))
        log(f"{meta['date']}: групп с заменами {len(meta['all_changes'])}")


def write_index(out_dir=OUT_DIR, today=None):
    today = today or dt.datetime.now(TZ).date()
    for p in out_dir.glob("*-*-*.*"):
        d = p.name[:10]
        try:
            if (today - dt.date.fromisoformat(d)).days > KEEP_DAYS:
                p.unlink()
        except ValueError:
            pass
    days = sorted(json.loads(p.read_text(encoding="utf-8"))["date"] for p in out_dir.glob("????-??-??.json"))
    index = {"source": URL, "days": days}
    old = (out_dir / "index.json").read_text(encoding="utf-8") if (out_dir / "index.json").exists() else ""
    new = json.dumps(index, ensure_ascii=False, indent=1)
    if old != new:
        write_atomic(out_dir / "index.json", new)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--html", help="разобрать сохранённую страницу вместо скачивания")
    ap.add_argument("--offline", action="store_true", help="только показать найденные блоки")
    ap.add_argument("--ocr", help="распознать одну картинку и вывести таблицу")
    ap.add_argument("--reprocess", action="store_true", help="заново распознать сохранённые картинки")
    args = ap.parse_args()

    if args.reprocess:
        reprocess()
        return 0

    if args.ocr:
        t = ocr_table(args.ocr, subject_vocab())
        print(json.dumps(t, ensure_ascii=False, indent=1))
        return 0

    if not args.offline:
        apply_saved_reviews()

    # замены, присланные в беседу ВК (data/vk-incoming/) — разбираем до обращения к сайту техникума:
    # если тот лежит, распоряжение из беседы всё равно попадёт на сайт
    try:
        import vk_zamena
        vk_zamena.process_incoming()
    except Exception as e:  # noqa: BLE001
        print(f"замены из беседы ВК не разобраны: {e!r}", file=sys.stderr)

    session = requests.Session()
    if args.html:
        html = Path(args.html).read_text(encoding="utf-8")
    else:
        try:
            r = session.get(URL, timeout=60, headers=UA)
            r.raise_for_status()
        except requests.RequestException as error:
            print(f"Страница замен техникума: {utgt_net.failure_reason(error)}. Сохранённые замены остаются на сайте.",
                  file=sys.stderr)
            return 1
        r.encoding = "utf-8"
        html = r.text
    blocks = parse_page(html)
    ochnoe = [b for b in blocks if b["section"] == "ochnoe"]
    print("на странице:", ", ".join(f"{b['date']} ({b['section']}, {len(b['images'])} карт.)" for b in blocks) or "ничего")
    if not ochnoe:
        print("ВНИМАНИЕ: замены для очного отделения не найдены — возможно, поменялась вёрстка", file=sys.stderr)
    if args.offline:
        return 0
    vocab = subject_vocab()
    failed = []
    unreadable = []
    try:
        for b in ochnoe:
            try:  # одна битая картинка (например, старого дня) не мешает разобрать остальные дни
                process_block(b, session, vocab)
                # A saved document with failed OCR is also a monitoring failure,
                # even if download succeeded or the retry is throttled.
                day = b["date"]
                if day >= dt.datetime.now(TZ).date().isoformat():
                    path = OUT_DIR / f"{day}.json"
                    if path.exists():
                        meta = json.loads(path.read_text(encoding="utf-8"))
                        if meta.get("images") and meta.get("ocr_ok") is False:
                            failed.append(day)
                            unreadable.append(day)
                            print(f"ОШИБКА {day}: распоряжение требует проверки (OCR)", file=sys.stderr)
            except Exception as e:  # noqa: BLE001
                failed.append(b["date"])
                reason = ("не удалось скачать изображение: " + utgt_net.failure_reason(e)
                          if isinstance(e, requests.RequestException) else f"ошибка обработки изображения: {e!r}")
                print(f"ОШИБКА {b['date']}: {reason}", file=sys.stderr)
    finally:
        write_index()
        fix_week_anchor()
    # страница открылась, но замен не нашлось — для мониторинга это сбой (скорее всего, вёрстка);
    # ошибка — только если не удалось вообще ничего
    if not ochnoe:
        return 2
    # Не путать успешную загрузку нечитаемой таблицы со сбоем сети или смешанной ошибкой.
    if unreadable and failed == unreadable and os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
            print("ocr_dates=" + ",".join(sorted(set(unreadable))), file=output)
    # хоть один день не разобрался — сбой (tools/health.py считает подряд и после трёх откроет задачу),
    # остальные дни при этом уже сохранены
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
