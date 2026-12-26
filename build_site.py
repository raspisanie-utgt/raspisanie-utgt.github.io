"""Собирает статический сайт в папку _site: site/* + data/* + status.json.

    python build_site.py                  # обычная сборка
    python build_site.py --scrape-failed  # отметить, что проверка замен упала
"""
import argparse
import datetime as dt
import hashlib
import json
import re
import shutil
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent
LOCAL_ONLY = ("*.tmp", "*.bak", "*.log", "*.orig", "*.rej", "*.swp", "*~", "Thumbs.db",
              "desktop.ini", ".DS_Store", ".env", ".env.*", ".dev.vars*", ".wrangler",
              ".git", ".venv", "__pycache__", "*.py[cod]", ".pytest_cache", ".coverage",
              "node_modules", "playwright-report", "test-results", "_proverka", "_preview", "_site")


def write_asset(path, text):
    # Версия ресурса зависит от его байтов. В Windows пишем те же LF, что в GitHub Actions.
    path.write_text(text, encoding="utf-8", newline="\n")


def copy_asset(src, dst):
    path = Path(src)
    if path.suffix in {".js", ".css", ".html", ".txt", ".xml", ".webmanifest"}:
        write_asset(Path(dst), path.read_text(encoding="utf-8"))
        return dst
    return shutil.copy2(src, dst)


def cache_version(site):
    """Версия исходников сайта и долгоживущих данных до упаковки. Новости и замены обновляются отдельно."""
    digest = hashlib.sha1()
    for f in sorted(site.rglob("*"), key=lambda p: p.as_posix()):
        if f.is_file() and f.name != "sw.js":
            digest.update(f.name.encode())
            digest.update(f.read_bytes())
    digest.update((site / "sw.js").read_bytes())
    for name in ("data/teachers.json", "data/rooms.json", "data/info.json"):
        p = ROOT / name
        if p.exists():
            digest.update(name.encode())
            digest.update(p.read_bytes().replace(b"\r\n", b"\n"))
    return digest.hexdigest()[:10]


def bust_cache(out):
    """app.js -> app.js?v=<хэш содержимого>: после обновления телефон не возьмёт старый скрипт из кэша."""
    def versioned(m):
        name = m.group(2)
        digest = hashlib.sha1((out / name).read_bytes()).hexdigest()[:8]
        return f'{m.group(1)}="{name}?v={digest}"'

    for page in out.glob("*.html"):
        html = page.read_text(encoding="utf-8")
        html = re.sub(r'(src|href)="([\w.-]+\.(?:js|css))"', versioned, html)
        write_asset(page, html)


def minify_json(data_dir):
    """JSON без отступов и пробелов — меньше качать и быстрее разбирать на слабом телефоне."""
    for p in data_dir.rglob("*.json"):
        p.write_text(json.dumps(json.loads(p.read_text(encoding="utf-8")), ensure_ascii=False, separators=(",", ":")),
                     encoding="utf-8")


def webp_images(zameny_dir):
    """Картинки распоряжений ещё и в WebP без потерь — в 2–2,5 раза легче PNG, качество то же."""
    from PIL import Image
    for png in sorted(zameny_dir.glob("*.png")) + sorted(zameny_dir.glob("*.jpg")):
        with Image.open(png) as im:
            im.save(png.with_suffix(".webp"), "WEBP", lossless=True, method=4)


def minify_assets(out):
    """Скрипты и стили без комментариев и пробелов — на треть меньше качать.
    Без rjsmin/rcssmin (не установлены) — остаются как есть."""
    try:
        import rcssmin
        import rjsmin
    except ImportError:
        print("rjsmin/rcssmin не установлены — скрипты и стили без сжатия")
        return
    for f in out.glob("*.js"):
        write_asset(f, rjsmin.jsmin(f.read_text(encoding="utf-8")))
    for f in out.glob("*.css"):
        write_asset(f, rcssmin.cssmin(f.read_text(encoding="utf-8")))


def bundle_winter(out):
    """Загружаем все части оформления одним запросом после показа расписания."""
    parts = ("appearance-rules", "snow", "appearance-renderer", "whiteout", "winter", "appearance")
    scripts = [out / (name + ".js") for name in parts]
    write_asset(out / "winter-effects.js", "\n;\n".join(f.read_text(encoding="utf-8") for f in scripts))
    for f in scripts:
        f.unlink()  # только копии в _site, модули в site/ остаются для тестов


def bundle_snake(out):
    """Один файл по запросу. Страница расписания не загружает стили и рисунки игры."""
    game, css, html = (out / ("snake." + ext) for ext in ("js", "css", "html"))
    script = game.read_text(encoding="utf-8")
    if script.count("SNAKE_MARKUP") != 1:
        raise ValueError("Нет однозначного места для разметки змейки")
    markup = "<style>" + css.read_text(encoding="utf-8") + "</style>"
    markup += re.sub(r">\s+<", "><", html.read_text(encoding="utf-8").strip())
    write_asset(game, script.replace("SNAKE_MARKUP", json.dumps(markup, ensure_ascii=False)))
    # Это копии внутри каталога сборки. Обе уже включены в snake.js.
    css.unlink()
    html.unlink()


def inline_preload(out):
    """В index.html — какие файлы у групп и на какие дни есть замены: страница начинает грузить их сразу."""
    group_dir = out / "data" / "groups"
    group_index = group_dir / "index.json"
    index = json.loads(group_index.read_text(encoding="utf-8"))
    groups = index["groups"]
    digest = hashlib.sha256()
    for group in groups:
        digest.update(hashlib.sha256((group_dir / group["file"]).read_bytes()).digest())
    # A room-only correction must invalidate cached schedules even if the group list is identical.
    index["schedule_revision"] = digest.hexdigest()[:16]
    group_index.write_text(json.dumps(index, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    days = json.loads((out / "data" / "zameny" / "index.json").read_text(encoding="utf-8"))["days"]
    files = {g["group"]: g["file"] for g in groups}
    page = out / "index.html"
    html = page.read_text(encoding="utf-8")
    html = html.replace("__GROUP_FILES__", json.dumps(files, ensure_ascii=False, separators=(",", ":")))
    html = html.replace("__ZAMENY_DAYS__", json.dumps(days[-14:], separators=(",", ":")))
    write_asset(page, html)


def write_history(out_dir, recent=None):
    """История замен из вечного архива (data/archive) -> data/history/all.json: все распоряжения
    по дням, от новых к старым, по всем группам; картинки — сжатые копии из архива."""
    import gzip
    days = {}
    for p in sorted((ROOT / "data" / "archive").glob("????-??.json.gz")):
        days.update(json.loads(gzip.decompress(p.read_bytes()).decode("utf-8")))
    # Сборка может идти без шага архивации. Показываем сверенную версию и её
    # оригинал вместе, не перезаписывая месячный архив или более свежие даты.
    refreshed = set()
    if recent is not None:
        from scraper import matching_originals
        from tools.archive import record
        for path in recent.glob("????-??-??.json"):
            meta = json.loads(path.read_text(encoding="utf-8"))
            if not meta.get("checked_by_hand") or meta.get("date") != path.stem:
                continue
            rec = record(meta)
            old = days.get(path.stem, {})
            changed = any(old.get(k) != v for k, v in rec.items() if k != "fetched_at")
            if changed and matching_originals(recent, meta.get("images") or []):
                days[path.stem] = rec
                refreshed.update(rec["images"])
    out_dir.mkdir(parents=True, exist_ok=True)
    hist = []
    for date in sorted(days, reverse=True):
        d = days[date]
        groups = {g: [{k: r.get(k) for k in ("lessons", "time", "subject", "room", "uncertain")} for r in rows]
                  for g, rows in (d.get("all_changes") or {}).items() if rows}
        quality = "read"
        if d.get("retained_previous") or (not d.get("po_raspisaniyu") and (not d.get("ocr_ok") or not groups)):
            # Rows retained for recovery belong to an older version of the order.
            groups, quality = {}, "failed"
        elif ("?" in groups or any(d.get(k) for k in ("ocr_uncertain", "week_doubt", "ocr_group_doubt", "manual_outdated"))
              or any(r["uncertain"] for rows in groups.values() for r in rows)):
            quality = "check"
        elif d.get("checked_by_hand"):
            quality = "reviewed"
        hist.append({"date": date, "title": d.get("title") or "", "po_raspisaniyu": bool(d.get("po_raspisaniyu")),
                     "images": d.get("images") or [], "groups": groups, "quality": quality})
    (out_dir / "all.json").write_text(json.dumps({"days": hist}, ensure_ascii=False, separators=(",", ":")),
                                      encoding="utf-8")
    img = ROOT / "data" / "archive" / "img"
    if img.exists():
        shutil.copytree(img, out_dir / "img", dirs_exist_ok=True, ignore=shutil.ignore_patterns(*LOCAL_ONLY))
    if refreshed:
        from tools.archive import compress_image
        (out_dir / "img").mkdir(exist_ok=True)
        for name in refreshed:
            compress_image(recent / name, out_dir / "img" / name)


def merge_admin_events(data_dir):
    """Накладывает подтверждённые мероприятия только на публикуемую копию расписания.
    OCR, оригиналы и постоянный архив распоряжений не изменяются.
    """
    source = data_dir / "events.json"
    if not source.exists():
        return
    registry = json.loads(source.read_text(encoding="utf-8"))
    events = registry["events"]
    group_index = json.loads((data_dir / "groups" / "index.json").read_text(encoding="utf-8"))
    groups = {g["group"] for g in group_index["groups"]}
    bells = json.loads((data_dir / "bells.json").read_text(encoding="utf-8"))
    folder = data_dir / "zameny"
    index_path = folder / "index.json"
    index = json.loads(index_path.read_text(encoding="utf-8"))
    days = set(index["days"])
    used = {}
    seen = set()

    def minutes(value):
        if not isinstance(value, str) or not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", value):
            raise ValueError("Неверное время мероприятия")
        h, m = map(int, value.split(":"))
        return h * 60 + m

    for event in events:
        try:
            day = event["date"]
            date = dt.date.fromisoformat(day)
            if date.isoformat() != day:
                raise ValueError("Неверная дата")
            eid = event["id"]
            if not isinstance(eid, str) or not re.fullmatch(r"[a-zA-Z0-9-]{1,80}", eid) or eid in seen:
                raise ValueError("Неверный или повторный ID")
            targets = event["groups"]
            if not isinstance(targets, list) or not targets or len(set(targets)) != len(targets):
                raise ValueError("Неверный список групп")
            if not set(targets).issubset(groups):
                # Сохраняем старые записи при смене учебного года, но не публикуем для чужих групп.
                raise ValueError("Группа отсутствует в текущем расписании")
            start, end = minutes(event["start"]), minutes(event["end"])
            if end <= start or event["dress"] not in ("yes", "no"):
                raise ValueError("Неверный интервал или форма")
            pair = event["replace_pair"]
            if pair is not None and (type(pair) is not int or pair not in range(1, 6)):
                raise ValueError("Неверный номер пары")
            if pair is not None:
                day_bells = bells["monday" if date.weekday() == 0 else "other_days"]["pairs"][str(pair)]
                if start < minutes(day_bells[0]) or end > minutes(day_bells[1]):
                    raise ValueError("Мероприятие выходит за границы заменяемой пары")
            for key, limit in (("name", 100), ("room", 100), ("details", 1200)):
                value = event.get(key, "")
                if not isinstance(value, str) or len(value) > limit or any(ord(c) < 32 and c != "\n" for c in value):
                    raise ValueError("Неверное текстовое поле")
            for g in targets:
                if any((start < old_end and end > old_start) or
                       (pair is not None and pair == old_pair)
                       for old_start, old_end, old_pair in used.get((day, g), [])):
                    raise ValueError("Пересечение мероприятий")
        except (ValueError, KeyError, TypeError, AttributeError) as exc:
            print("Пропущено некорректное мероприятие:", type(exc).__name__)
            continue

        order_path = folder / (day + ".json")
        if order_path.exists():
            order = json.loads(order_path.read_text(encoding="utf-8"))
        else:
            order = {"date": day, "title": "", "images": [], "po_raspisaniyu": False,
                     "ocr_ok": True, "ocr_uncertain": False, "all_changes": {}, "groups_in_order": []}
        all_changes = order.setdefault("all_changes", {})
        if not isinstance(all_changes, dict):
            # Не заменяем повреждённое распоряжение пустым.
            print("Пропущено мероприятие: неверный формат распоряжения")
            continue
        metadata = {k: event.get(k, "") for k in ("id", "name", "dress", "details", "start", "end")}
        row = {"lessons": [pair * 2 - 1, pair * 2] if pair is not None else [],
               "time": None if pair is not None else event["start"],
               "subject": "Мероприятие", "room": event.get("room", ""),
               "uncertain": False, "event": metadata}
        for g in targets:
            rows = all_changes.setdefault(g, [])
            if pair is not None:
                # Убираем только дубликат мероприятия, указанного временем в исходном распоряжении.
                rows[:] = [r for r in rows if not (
                    not r.get("lessons") and r.get("time") == event["start"] and
                    str(r.get("subject", "")).lower().startswith("мероприятие"))]
            rows.append(row.copy())
            used.setdefault((day, g), []).append((start, end, pair))
        seen.add(eid)
        order["po_raspisaniyu"] = False
        order["groups_in_order"] = list(dict.fromkeys((order.get("groups_in_order") or []) + targets))
        order_path.write_text(json.dumps(order, ensure_ascii=False), encoding="utf-8")
        days.add(day)
    # Ручные исправления базовых пар и замен передаются общей Agenda.
    # Хэш исходной картинки и точный снимок пары проверяются самой Agenda.
    for patch in registry.get("corrections", []):
        try:
            if patch.get("active") is not True:
                continue
            day = patch["date"]
            if dt.date.fromisoformat(day).isoformat() != day:
                raise ValueError("Неверная дата")
            group = patch["group"]
            if group not in groups or not re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", patch["id"]):
                raise ValueError("Неверная группа или ID")
            if patch["action"] not in ("room", "subject", "cancel", "move") or not isinstance(patch["before"], str):
                raise ValueError("Неверная правка")
            if not isinstance(patch["lessons"], list) or not patch["lessons"] or len(patch["lessons"]) > 2:
                raise ValueError("Неверные уроки")
            if not isinstance(patch["sourceImages"], list):
                raise ValueError("Нет версии источника")
            if len(json.dumps(patch, ensure_ascii=False)) > 4000:
                raise ValueError("Слишком длинная правка")
        except (ValueError, KeyError, TypeError, AttributeError) as exc:
            print("Пропущена некорректная ручная правка:", type(exc).__name__)
            continue
        order_path = folder / (day + ".json")
        if order_path.exists():
            order = json.loads(order_path.read_text(encoding="utf-8"))
        else:
            order = {"date": day, "title": "", "images": [], "po_raspisaniyu": False,
                     "ocr_ok": True, "ocr_uncertain": False, "all_changes": {}, "groups_in_order": []}
        if not isinstance(order.get("all_changes"), dict):
            print("Пропущена ручная правка: неверный формат распоряжения")
            continue
        order.setdefault("manual_corrections", {}).setdefault(group, []).append(patch)
        order_path.write_text(json.dumps(order, ensure_ascii=False), encoding="utf-8")
        days.add(day)
    index["days"] = sorted(days)
    index_path.write_text(json.dumps(index, ensure_ascii=False), encoding="utf-8")


def build(out=ROOT / "_site", scrape_ok=True):
    if out.exists():
        shutil.rmtree(out)
    shutil.copytree(ROOT / "site", out, copy_function=copy_asset, ignore=shutil.ignore_patterns(*LOCAL_ONLY))
    version = cache_version(out)
    # расписания всех групп: на сайте 11-А нужны для «где сейчас преподаватель»
    # архив замен сайту не нужен — он для запросов «что было тогда-то»
    shutil.copytree(ROOT / "data", out / "data",
                    ignore=shutil.ignore_patterns(*LOCAL_ONLY, "archive", "vk-incoming", "vk-review", "vk-results*.json"))
    zameny = out / "data" / "zameny"
    zameny.mkdir(exist_ok=True)
    if not (zameny / "index.json").exists():
        (zameny / "index.json").write_text('{"days": []}', encoding="utf-8")
    from scraper import apply_saved_reviews
    apply_saved_reviews(zameny, out / "data" / "zameny_popravki.json")
    write_history(out / "data" / "history", zameny)
    merge_admin_events(out / "data")
    minify_json(out / "data")
    webp_images(out / "data" / "zameny")
    inline_preload(out)
    minify_assets(out)
    bundle_snake(out)
    bundle_winter(out)
    # змейка грузится из app.js по требованию — версия её файла вписывается туда же (до хэша самого app.js)
    snake = hashlib.sha1((out / "snake.js").read_bytes()).hexdigest()[:8]
    app = out / "app.js"
    write_asset(app, app.read_text(encoding="utf-8").replace("SNAKE_V", '"' + snake + '"'))
    bust_cache(out)
    sw = out / "sw.js"
    write_asset(sw, sw.read_text(encoding="utf-8").replace("__BUILD__", version))
    status = {"checked_at": dt.datetime.now(ZoneInfo("Europe/Moscow")).isoformat(timespec="minutes"),
              "ok": scrape_ok}
    (out / "status.json").write_text(json.dumps(status), encoding="utf-8")
    (out / ".nojekyll").write_text("")
    return out


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--scrape-failed", action="store_true")
    args = ap.parse_args()
    print("собрано в", build(scrape_ok=not args.scrape_failed))
