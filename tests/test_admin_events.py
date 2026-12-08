import json
from pathlib import Path
from build_site import merge_admin_events

def put(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")

def read(path):
    return json.loads(path.read_text(encoding="utf-8"))

def test_admin_events_overlay(tmp_path):
    data = tmp_path / "data"
    day = "2026-12-09"
    next_day = "2026-12-10"
    put(data / "groups/index.json", {"groups": [{"group": "11-А"}, {"group": "21-А"}, {"group": "31-А"}]})
    put(data / "bells.json", {"monday": {"pairs": {"1": ["09:20", "10:50"]}},
                             "other_days": {"pairs": {"1": ["09:00", "10:30"]}}})
    put(data / "zameny/index.json", {"days": [day], "source": "official"})
    original = {"date": day, "title": "Среда, 2-я неделя", "images": [{"file": "original.png"}],
                "ocr_ok": True, "ocr_group_doubt": True, "po_raspisaniyu": False,
                "all_changes": {"11-А": [
                    {"lessons": [], "time": "09:00", "subject": "Мероприятие", "room": "", "uncertain": False},
                    {"lessons": [3, 4], "time": None, "subject": "Информатика", "room": "1-25", "uncertain": True}],
                    "31-А": [{"lessons": [1, 2], "subject": "Математика", "room": "1-8"}]}}
    put(data / ("zameny/" + day + ".json"), original)
    event = {"id": "test-1", "date": day, "groups": ["11-А", "21-А"], "start": "09:00",
             "end": "10:20", "replace_pair": 1, "dress": "yes", "room": "акт. зал",
             "name": "Встреча", "details": "Прийти заранее\n<текст>"}
    extra = {**event, "id": "test-2", "date": next_day, "groups": ["11-А"], "start": "18:00",
             "end": "18:30", "replace_pair": None, "dress": "no"}
    put(data / "events.json", {"events": [event, {**event, "id": "conflict"}, extra,
                                          {**extra, "id": "invalid", "date": "../../bad"}]})
    merge_admin_events(data)
    updated = read(data / ("zameny/" + day + ".json"))
    rows = updated["all_changes"]["11-А"]
    assert len(rows) == 2  # один официальный учебный предмет и одно мероприятие, без дубля
    assert rows[0] == original["all_changes"]["11-А"][1]
    assert rows[1]["lessons"] == [1, 2]
    assert rows[1]["event"]["details"] == event["details"]
    assert rows[1]["event"]["dress"] == "yes"
    assert updated["all_changes"]["21-А"][0] == rows[1]
    assert updated["all_changes"]["31-А"] == original["all_changes"]["31-А"]
    assert updated["images"] == original["images"] and updated["ocr_group_doubt"]
    new_order = read(data / ("zameny/" + next_day + ".json"))
    assert new_order["ocr_ok"] and new_order["images"] == []
    assert new_order["all_changes"]["11-А"][0]["lessons"] == []
    assert new_order["all_changes"]["11-А"][0]["event"]["end"] == "18:30"
    assert read(data / "zameny/index.json") == {"days": [day, next_day], "source": "official"}
    assert read(data / "events.json")["events"][0] == event
