"""Связь с сайтом техникума: если защищённое подключение (https) к utgt-pgups.ru не работает — тот же адрес по
обычному (http). 02.11.2026 у них перестал работать https (браузер пишет «сайт не поддерживает защищённое
подключение»), и обновление целый день не могло забрать замены. Пользователь разрешил запасной путь по http
(страница замен общедоступная, риск подмены по дороге — маленький).

Подключить: `import utgt_net` после `import requests` — меняет поведение запросов requests только к этому сайту;
к остальным (GitHub, ВК, Гугл) — как было. Только для чтения. После двух сетевых ошибок
даём обоим способам вторую попытку. Следующий файл начинаем с последнего рабочего способа.
"""
import time

import requests

HOST = "utgt-pgups.ru"
CONNECT = 12  # 4 подключения и пауза укладываются в прежние 60 секунд ожидания HTTP
_orig = requests.Session.request
_https_dead = False


def failure_reason(error):
    if isinstance(error, requests.HTTPError) and error.response is not None:
        code = error.response.status_code
        detail = {403: "доступ запрещён", 404: "страница не найдена"}.get(code)
        return f"HTTP {code}" + (f" ({detail})" if detail else "")
    if isinstance(error, requests.Timeout):
        return "истекло время ожидания ответа"
    if isinstance(error, requests.exceptions.SSLError):
        return "не удалось проверить HTTPS-сертификат или установить защищённое соединение"
    if isinstance(error, requests.ConnectionError):
        return "не удалось установить соединение"
    return type(error).__name__


def ours(url):
    return isinstance(url, str) and url.startswith("https://") and url[8:].split("/")[0].split(":")[0] in (HOST, "www." + HOST)


def _request(self, method, url, *args, **kwargs):
    global _https_dead
    if not ours(url) or method.upper() not in ("GET", "HEAD"):
        return _orig(self, method, url, *args, **kwargs)
    plain = "http://" + url[8:]
    t = kwargs.get("timeout")
    connect, read = t if isinstance(t, tuple) else (t, t or 60)
    quick = dict(kwargs, timeout=(min(connect or CONNECT, CONNECT), read))
    routes = ((plain, url) if _https_dead else (url, plain)) * 2
    for i, target in enumerate(routes):
        if i == 2:
            time.sleep(2)  # при мгновенном обрыве не повторять запросы подряд
        try:
            response = _orig(self, method, target, *args, **quick)
        except (requests.ConnectionError, requests.Timeout) as error:
            if i == len(routes) - 1:
                _https_dead = False
                raise
            current, following = ("HTTPS", "HTTP") if target == url else ("HTTP", "HTTPS")
            print(f"{current} к {HOST}: {failure_reason(error)} — пробую {following}")
        else:
            _https_dead = target == plain
            return response


requests.Session.request = _request
