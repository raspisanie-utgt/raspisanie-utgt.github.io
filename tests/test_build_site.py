import shutil

import pytest

import build_site


@pytest.fixture
def source(tmp_path, monkeypatch):
    shutil.copytree(build_site.ROOT / "site", tmp_path / "site")
    groups = tmp_path / "data/groups"
    groups.mkdir(parents=True)
    (groups / "index.json").write_bytes(b'{"groups":[]}')
    monkeypatch.setattr(build_site, "ROOT", tmp_path)
    return tmp_path


def assets(folder):
    # Время последней проверки источника зависит от минуты запуска.
    return {p.relative_to(folder).as_posix(): p.read_bytes() for p in folder.rglob("*")
            if p.is_file() and p.name != "status.json"}


def test_build_is_independent_of_checkout_line_endings(source):
    files = [source / name for name in ("site/app.js", "site/index.html", "site/snake.js",
                                       "site/robots.txt", "site/sw.js", "data/rooms.json")]
    files[-1].write_bytes(b'{}\n')
    for path in files:
        path.write_bytes(path.read_bytes().replace(b"\r\n", b"\n"))
    expected = assets(build_site.build(source / "lf"))
    for path in files:
        path.write_bytes(path.read_bytes().replace(b"\n", b"\r\n"))
    actual = assets(build_site.build(source / "crlf"))
    assert actual == expected
    assert b"\r\n" not in actual["app.js"]
    assert b"\r\n" in (source / "site/app.js").read_bytes()


def test_local_files_are_not_published_or_counted_in_offline_version(source):
    scan = source / "data/archive/img/scan.png"
    scan.parent.mkdir(parents=True)
    scan.write_bytes(b"\x89PNG\r\n\x1a\n")
    expected = assets(build_site.build(source / "clean"))
    assert expected["data/history/img/scan.png"] == scan.read_bytes()
    for name in ("site/debug.log", "site/.env.local", "site/node_modules/lib/index.js",
                 "site/app.js.bak", "data/groups/11a.json.tmp", "data/archive/img/Thumbs.db",
                 "data/vk-review/photo.png", "data/vk-results.backup.json"):
        path = source / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"local only")
    actual = assets(build_site.build(source / "with-local-files"))
    assert actual.keys() == expected.keys()
    assert actual["sw.js"] == expected["sw.js"]
