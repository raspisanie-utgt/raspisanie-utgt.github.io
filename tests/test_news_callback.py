import json
import sys
from pathlib import Path
import pytest
import requests
sys.path.insert(0,str(Path(__file__).resolve().parent.parent/'tools'))
import news

FEED='https://utgt-vk-news.konstantingrumeza.workers.dev/news.json'
def response(data):
    r=requests.Response();r.status_code=200;r._content=json.dumps(data).encode();return r

def test_callback_parse_authentic_group_and_unconfigured_feed(monkeypatch):
    data={'schema':1,'group_id':214137,'initialized':False,'items':[]}
    monkeypatch.setattr(news.requests,'get',lambda *a,**k:response(data))
    assert news.vk_callback_posts(FEED) is None
    data['initialized']=True
    data['items']=[{'id':7,'owner_id':-214137,'from_id':-214137,'date':1793350800,'text':'Новость'}]
    assert news.vk_callback_posts(FEED)[0]['url']=='https://vk.com/wall-214137_7'
    data['items'][0]['owner_id']=-1
    with pytest.raises(ValueError):news.vk_callback_posts(FEED)
    with pytest.raises(ValueError):news.vk_callback_posts('https://example.com')

def test_callback_outage_retains_old_posts_and_filters_new(monkeypatch,tmp_path):
    out=tmp_path/'news.json';old={'title':'Прежняя новость','from':'vk','date':'30 октября 2026','day':'2026-10-30','url':'https://vk.com/wall-214137_1'}
    out.write_text(json.dumps({'items':[old],'cached':{'vk':[old]}}),encoding='utf-8')
    monkeypatch.setattr(news,'OUT',out);monkeypatch.setattr(sys,'argv',['news.py'])
    monkeypatch.setenv('VK_CALLBACK_FEED',FEED);monkeypatch.delenv('VK_SERVICE_TOKEN',raising=False)
    monkeypatch.setattr(news,'college_news',lambda _:[])
    monkeypatch.setattr(news,'vk_callback_posts',lambda _:None)
    assert news.main()==0
    assert json.loads(out.read_text(encoding='utf-8'))['cached']['vk']==[old]
    monkeypatch.setattr(news,'vk_callback_posts',lambda _:news.vk_parse([{'id':2,'date':1793350800,'text':'Студенческая новость'},{'id':3,'date':1793350800,'text':'БПЛА и военная служба по контракту'}]))
    assert news.main()==0
    result=json.loads(out.read_text(encoding='utf-8'));assert len(result['items'])==1
    assert result['items'][0]['url'].endswith('_2');assert 'text' not in result['items'][0]
    assert result['hidden']==['https://vk.com/wall-214137_3']


@pytest.mark.parametrize('error', [requests.Timeout, requests.HTTPError, ValueError])
@pytest.mark.parametrize('college', [None, []])
def test_callback_failure_preserves_existing_news_without_error_details(monkeypatch, tmp_path, capsys, error, college):
    out = tmp_path / 'news.json'
    old = {'title': 'Прежняя новость', 'from': 'vk', 'date': '30 октября 2026',
           'day': '2026-10-30', 'url': 'https://vk.com/wall-214137_1'}
    out.write_text(json.dumps({'items': [old], 'cached': {'vk': [old]}}), encoding='utf-8')
    before = out.read_bytes()
    monkeypatch.setattr(news, 'OUT', out)
    monkeypatch.setattr(sys, 'argv', ['news.py'])
    monkeypatch.setenv('VK_CALLBACK_FEED', FEED)
    monkeypatch.delenv('VK_SERVICE_TOKEN', raising=False)
    monkeypatch.setattr(news, 'college_news', lambda _: college)
    def fail(_):
        raise error('test-private-error-detail')
    monkeypatch.setattr(news, 'vk_callback_posts', fail)
    assert news.main() == (1 if college is None else 0)
    assert json.loads(out.read_text(encoding='utf-8'))['items'] == [old]
    if college is None:
        assert out.read_bytes() == before
    assert 'test-private-error-detail' not in capsys.readouterr().err
