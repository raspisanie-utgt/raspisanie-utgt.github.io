import json
import sys
from pathlib import Path
from PIL import Image
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"tools"))
import archive

def test_missing_image_recovered_without_changing_text(tmp_path):
    live=tmp_path/"zameny"; live.mkdir()
    target=tmp_path/"archive"
    day="2026-11-07"; image="2026-11-07-1.png"
    (live/(day+".json")).write_text(json.dumps({"date":day,"title":"Saturday","images":[{"file":image}],"all_changes":{}}))
    archive.update(live,target)
    before=(target/"2026-11.json.gz").read_bytes()
    assert not (target/"img"/image).exists()
    Image.new("RGB",(30,40),"white").save(live/image)
    archive.update(live,target)
    assert (target/"img"/image).is_file()
    assert (target/"2026-11.json.gz").read_bytes()==before
    with Image.open(target/"img"/image) as result:
        assert result.size==(30,40)
    img_before=(target/"img"/image).read_bytes()
    archive.update(live,target)
    assert (target/"img"/image).read_bytes()==img_before
