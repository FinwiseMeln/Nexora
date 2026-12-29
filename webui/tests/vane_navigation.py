"""Browser regression test for navigation, saved chat return, and Stop + Home."""
import os
from playwright.sync_api import sync_playwright

BASE_URL = os.environ.get('VANE_URL', 'http://127.0.0.1:3030').rstrip('/')


def click_home(page, width: int) -> None:
    if width < 768:
        page.get_by_role('button', name='Открыть меню', exact=True).click()
        page.get_by_role('navigation', name='Мобильная навигация').get_by_role('link', name='Главная', exact=True).click()
    else:
        page.get_by_role('navigation', name='Основная навигация').get_by_role('link', name='Главная', exact=True).click()


def run() -> None:
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page(viewport=dict(width=1280, height=840))
        page.set_default_timeout(10000)
        page.route('**/*', lambda route: route.continue_() if route.request.url.startswith(BASE_URL + '/') else route.abort())
        page.route('**/api/providers', lambda route: route.fulfill(json={
            'providers': [{
                'id': 'mock-provider',
                'name': 'Mock Provider',
                'chatModels': [{'key': 'mock-model', 'name': 'Test Model'}],
                'embeddingModels': [{'key': 'Xenova/paraphrase-multilingual-MiniLM-L12-v2', 'name': 'MiniLM'}],
            }]
        }))
        page.route('**/api/weather', lambda route: route.fulfill(json=dict(
            temperature=-2, feelsLike=-5, weatherCode=2, humidity=70, windSpeed=4,
            icon='cloudy-1-day', temperatureUnit='C', windSpeedUnit='m/s')))
        page.route('**/api/discover**', lambda route: route.fulfill(json={'blogs': []}))
        page.route('**/api/chats', lambda route: route.fulfill(json={
            'chats': [{
                'id': 'nav-demo',
                'title': 'Сохранённый чат навигации',
                'createdAt': '2026-12-28T15:00:00.000Z',
                'sources': ['web'],
                'files': [],
            }]
        }))
        page.route('**/api/chats/nav-demo', lambda route: route.fulfill(json={
            'chat': {
                'id': 'nav-demo',
                'title': 'Сохранённый чат навигации',
                'createdAt': '2026-12-28T15:00:00.000Z',
                'sources': ['web'],
                'files': [],
            },
            'messages': [{
                'id': 1,
                'messageId': 'nav-m1',
                'chatId': 'nav-demo',
                'backendId': 'nav-b1',
                'query': 'Вопрос для проверки навигации',
                'createdAt': '2026-12-28T15:00:00.000Z',
                'status': 'completed',
                'responseBlocks': [{'id': 't1', 'type': 'text', 'data': 'Сохранённый ответ.'}],
            }],
        }))

        page.goto(BASE_URL + '/library', wait_until='networkidle')
        page.get_by_role('link', name='Сохранённый чат навигации').click()
        page.wait_for_url(BASE_URL + '/c/nav-demo')
        page.get_by_label('Уточняющий вопрос', exact=True).wait_for()
        click_home(page, 1280)
        page.wait_for_url(BASE_URL + '/')
        page.get_by_label('Поисковый запрос', exact=True).wait_for()
        print('Saved chat OK')

        for width in (1280, 390):
            page.set_viewport_size(dict(width=width, height=840))
            page.evaluate("history.pushState({}, '', '/c/test-navigation')")
            page.wait_for_timeout(200)
            with page.expect_navigation(url=BASE_URL + '/', wait_until='networkidle'):
                click_home(page, width)
            page.get_by_label('Поисковый запрос', exact=True).wait_for()
            print(width, page.url == BASE_URL + '/')

        page.set_viewport_size(dict(width=1280, height=840))
        pending = []

        def intercept(route):
            if 'x-nexora-stop' in route.request.headers:
                if pending:
                    pending.pop().fulfill(content_type='application/x-ndjson', body='{"type":"messageEnd"}\n')
                route.fulfill(json={'stopped': True})
            else:
                pending.append(route)

        page.route('**/api/chat', intercept)
        field = page.get_by_label('Поисковый запрос', exact=True)
        field.wait_for()
        field.fill('Navigation test')
        field.press('Enter')
        stop = page.get_by_role('button', name='Стоп', exact=True)
        stop.wait_for()
        stop.click()
        stop.wait_for(state='hidden')
        click_home(page, 1280)
        page.wait_for_url(BASE_URL + '/')
        page.get_by_label('Поисковый запрос', exact=True).wait_for()
        print('Stop and Home OK')
        browser.close()


if __name__ == '__main__':
    run()
