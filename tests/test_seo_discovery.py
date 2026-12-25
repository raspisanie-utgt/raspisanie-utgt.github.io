from pathlib import Path
from html.parser import HTMLParser
from xml.etree import ElementTree as ET

ROOT=Path(__file__).resolve().parents[1]
BASE='https://raspisanie-utgt.github.io/'

class Head(HTMLParser):
    def __init__(self): super().__init__(); self.canonicals=[]; self.robots=[]
    def handle_starttag(self, name, attrs):
        a=dict(attrs)
        if name=='link' and a.get('rel')=='canonical': self.canonicals.append(a.get('href'))
        if name=='meta' and a.get('name','').lower()=='robots': self.robots.append(a.get('content','').lower())

def test_index_declares_one_public_canonical():
    h=Head();h.feed((ROOT/'site/index.html').read_text(encoding='utf-8'))
    assert h.canonicals==[BASE]
    assert not any('noindex' in x for x in h.robots)

def test_robots_and_sitemap_discovery_are_consistent():
    robots=(ROOT/'site/robots.txt').read_text(encoding='utf-8').lower()
    assert 'user-agent: *' in robots
    assert 'sitemap: '+BASE+'sitemap.xml' in robots
    assert 'disallow: /' not in robots
    xml=ET.parse(ROOT/'site/sitemap.xml').getroot()
    assert xml.tag=='{http://www.sitemaps.org/schemas/sitemap/0.9}urlset'
    assert [x.text for x in xml.findall('.//{http://www.sitemaps.org/schemas/sitemap/0.9}loc')]==[BASE]
