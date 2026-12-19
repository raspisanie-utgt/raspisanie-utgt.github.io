import copy
import scraper


def test_failed_empty_ocr_retains_previous_rows_with_warning():
    old = {'all_changes': {'21-С': [{'lessons': [5, 6], 'subject': 'Физика'}]}, 'title': 'Четверг', 'groups_in_order': ['21-С']}
    meta = {'images': [{'sha1': 'new'}], 'ocr_ok': False, 'all_changes': {}, 'title': '', 'groups_in_order': []}
    scraper.retain_previous_on_failure(meta, old)
    assert meta['all_changes'] == old['all_changes']
    assert meta['ocr_uncertain'] and not meta['ocr_ok'] and meta['retained_previous']
    assert meta['images'][0]['sha1'] == 'new'


def test_no_retention_for_deliberate_no_images_or_successful_result():
    old = {'all_changes': {'21-С': [{'subject': 'Физика'}]}}
    for meta in [{'images': [], 'ocr_ok': True, 'all_changes': {}},
                 {'images': [{}], 'ocr_ok': True, 'all_changes': {'21-С': [{'subject': 'Химия'}]}}]:
        before = copy.deepcopy(meta)
        scraper.retain_previous_on_failure(meta, old)
        assert meta == before


def test_ambiguous_compact_table_does_not_replace_an_existing_day():
    old = {"all_changes": {"11-А": [{"subject": "Химия"}]}}
    new = {"images": [{"sha1": "new"}], "date": "2026-12-09", "ocr_ok": True,
           "all_changes": {"11-А": [{"subject": "ошибка"}]}, "ocr_uncertain": True}
    scraper.protect_compact_order(new, [{"compact_recovery": True}])
    assert not new["ocr_ok"] and not new["all_changes"]
    scraper.retain_previous_on_failure(new, old)
    assert new["retained_previous"] and new["all_changes"] == old["all_changes"]
    assert new["images"][0]["sha1"] == "new"


def test_failed_first_document_is_marked_uncertain():
    meta = {'images': [{}], 'ocr_ok': False, 'all_changes': {}}
    scraper.retain_previous_on_failure(meta, None)
    assert meta['ocr_uncertain']


def test_order82_verified_reference_and_correction():
    import json
    from pathlib import Path
    meta = json.loads((Path(scraper.ROOT) / 'data/zameny/2026-11-26.json').read_text(encoding='utf-8'))
    changes = meta['all_changes']
    assert len(changes) == 16 and sum(map(len, changes.values())) == 27
    assert meta['ocr_ok'] and meta['checked_by_hand']
    assert changes['21-С'][1]['subject'] == 'МДК.01.01'
    assert changes['21-С'][1]['room'] == '1-32'
    assert changes['11-П'][0]['room'] == '1-28 / 1-24'
    assert changes['11-А'][0]['room'] == '1-25 / 1-24'
    assert changes['11-Л'][0]['room'] == '2-10 / 1-24'


def test_failed_ocr_retry_is_hourly_and_only_for_current_orders():
    import datetime as dt
    now = dt.datetime.fromisoformat("2026-12-10T09:30:00+03:00")
    failed = {"date": "2026-12-10", "images": [{"sha1": "same"}],
              "ocr_ok": False, "fetched_at": "2026-12-09T16:15:00+03:00"}
    assert scraper.ocr_retry_due(failed, now)
    assert not scraper.ocr_retry_due(dict(failed, ocr_retry_at="2026-12-10T09:00:00+03:00"), now)
    assert scraper.ocr_retry_due(dict(failed, ocr_retry_at="2026-12-10T08:30:00+03:00"), now)
    assert not scraper.ocr_retry_due(dict(failed, date="2026-12-09"), now)
    assert not scraper.ocr_retry_due(dict(failed, ocr_ok=True), now)
    assert not scraper.ocr_retry_due(dict(failed, manual=True), now)
    assert not scraper.ocr_retry_due(dict(failed, checked_by_hand=True), now)
    assert not scraper.ocr_retry_due(dict(failed, images=[]), now)


def test_order94_visual_transcription_and_source_binding():
    import json
    from pathlib import Path
    root = Path(scraper.ROOT)
    meta = json.loads((root / "data/zameny/2026-12-10.json").read_text(encoding="utf-8"))
    override = json.loads((root / "data/zameny_popravki.json").read_text(encoding="utf-8"))["days"]["2026-12-10"]
    assert override["images"] == [i["sha1"] for i in meta["images"]]
    assert override["all_changes"] == meta["all_changes"]
    changes = meta["all_changes"]
    assert len(changes) == 19 and sum(map(len, changes.values())) == 42
    assert changes["11-А"] == [{"lessons": [7, 8], "time": None,
        "subject": "Иностранный язык (немецкий)", "room": "1-14", "uncertain": False}]
    assert changes["21-Л"][0]["time"] == "11:25"
    assert changes["11-П"][0]["room"] == "1-8 / 1-14"
    assert changes["31-Д"][0]["subject"] == "Отменить"
    assert changes["31-Д"][-1]["lessons"] == [7]  # В оригинале одиночная семёрка.
