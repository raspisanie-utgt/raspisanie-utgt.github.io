import copy
import json

import scraper
from tools import archive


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


def test_failed_second_page_never_publishes_half_an_order():
    pages = [{'sha1': 'first'}, {'sha1': 'second'}]
    partial = {'images': pages, 'ocr_ok': False, 'groups_in_order': ['11-А'],
               'all_changes': {'11-А': [{'subject': 'Отменить'}]}}
    old = {'all_changes': {'11-А': [{'subject': 'Физика'}], '21-Д': [{'subject': 'История'}]},
           'title': 'Четверг', 'groups_in_order': ['11-А', '21-Д']}
    restored = scraper.retain_previous_on_failure(dict(partial), old)
    assert restored['all_changes'] == old['all_changes']
    assert restored['groups_in_order'] == old['groups_in_order']
    assert restored['images'] == pages and restored['retained_previous'] and restored['ocr_uncertain']
    repeated = scraper.retain_previous_on_failure(dict(partial), restored)
    assert repeated['retained_previous'] and repeated['all_changes'] == old['all_changes']
    first = scraper.retain_previous_on_failure(dict(partial), None)
    assert first['ocr_uncertain'] and not first.get('retained_previous')
    assert first['images'] == pages and not first['all_changes'] and not first['groups_in_order']


def test_failed_first_document_is_marked_uncertain():
    meta = {'images': [{}], 'ocr_ok': False, 'all_changes': {}}
    scraper.retain_previous_on_failure(meta, None)
    assert meta['ocr_uncertain']


def reviewed_changes(date):
    # Текущие файлы автоматически удаляются по сроку. Архив и сверка остаются.
    data = scraper.ROOT / 'data'
    review = json.loads((data / 'zameny_popravki.json').read_text(encoding='utf-8'))['days'][date]
    saved = archive.read_month(data / 'archive' / f'{date[:7]}.json.gz')[date]
    assert review['note'] and review['images']
    assert saved['ocr_ok'] and not saved['ocr_uncertain']
    assert saved['all_changes'] == review['all_changes']
    current = data / 'zameny' / f'{date}.json'
    index = json.loads((data / 'zameny/index.json').read_text(encoding='utf-8'))
    if date in index['days'] or current.exists():
        meta = json.loads(current.read_text(encoding='utf-8'))
        assert meta['ocr_ok'] and meta['checked_by_hand']
        assert review['images'] == [i['sha1'] for i in meta['images']]
        assert meta['all_changes'] == saved['all_changes']
    return saved['all_changes']


def test_order82_verified_reference_and_correction():
    changes = reviewed_changes('2026-11-26')
    assert len(changes) == 16 and sum(map(len, changes.values())) == 27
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
    changes = reviewed_changes("2026-12-10")
    assert len(changes) == 19 and sum(map(len, changes.values())) == 42
    assert changes["11-А"] == [{"lessons": [7, 8], "time": None,
        "subject": "Иностранный язык (немецкий)", "room": "1-14", "uncertain": False}]
    assert changes["21-Л"][0]["time"] == "11:25"
    assert changes["11-П"][0]["room"] == "1-8 / 1-14"
    assert changes["31-Д"][0]["subject"] == "Отменить"
    assert changes["31-Д"][-1]["lessons"] == [7]  # В оригинале одиночная семёрка.


def test_order103_preserves_the_exception_to_morning_cancellations():
    changes = reviewed_changes('2026-12-21')
    assert len(changes) == 19 and sum(map(len, changes.values())) == 56
    morning = {g for g, rows in changes.items() for r in rows
               if r['lessons'] == [0] and r['time'] == '08:30' and r['subject'] == 'Отменить'}
    assert morning == set(changes) - {'21-П'}
    assert [r['lessons'] for r in changes['21-П']] == [[3, 4], [5, 6]]
    assert [(r['lessons'], r['subject'], r['room']) for r in changes['11-А'][1:]] == [
        ([3, 4], 'История', '2-10'), ([5, 6], 'Математика', '1-8')]
    assert changes['31-Д'][1]['room'] == '1-27'
