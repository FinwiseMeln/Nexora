"""Run with Python and Playwright against a running local Vane (VANE_URL)."""
import json
import os
import time
from playwright.sync_api import sync_playwright

BASE_URL = os.environ.get('VANE_URL', 'http://127.0.0.1:3030').rstrip('/')


def check_cards(page, base_url=BASE_URL):
    article = 'https://example.org/story?a=1&b=2'
    title = 'LongHeadline' * 15
    feed = {'blogs': [dict(title=title, url=article, thumbnail='https://example.org/image',
                           content='Preview ' * 40)]}
    page.route('**/*', lambda route: route.continue_() if route.request.url.startswith(base_url + '/') else route.abort())
    page.route('**/api/providers', lambda route: route.fulfill(json={
        'providers': [{
            'id': 'mock-provider',
            'name': 'Mock Provider',
            'chatModels': [{'key': 'mock-model', 'name': 'Test Model'}],
            'embeddingModels': [{'key': 'Xenova/paraphrase-multilingual-MiniLM-L12-v2', 'name': 'MiniLM'}],
        }]
    }))
    page.route('**/api/chats', lambda route: route.fulfill(json={'chats': []}))
    page.route('**/api/weather', lambda route: route.fulfill(json=dict(
        temperature=-12.3, temperatureUnit='C', weatherCode=3, feelsLike=-17.1, icon='cloudy-1-day',
        humidity=100, windSpeed=12.34, windSpeedUnit='m/s')))
    preview = '**/api/discover?mode=preview'
    retry_after = {'ts': 0.0}

    def handle_preview(route):
        # Return empty on initial request window so React dev StrictMode double-mount
        # still exercises the real error state + 5s automatic retry.
        if retry_after['ts'] == 0.0:
            retry_after['ts'] = time.monotonic() + 1.0
        if time.monotonic() < retry_after['ts']:
            route.fulfill(json={'blogs': []})
        else:
            route.fulfill(json=feed)

    page.route(preview, handle_preview)
    page.goto(base_url + '/', wait_until='domcontentloaded')
    page.get_by_text('Новости недоступны', exact=True).wait_for(timeout=5000)
    link = page.get_by_title(title, exact=True)
    link.wait_for(timeout=10000)
    query = link.evaluate("a => new URL(a.href).searchParams.get('q')")
    assert 'на русском языке' in query and 'независимо от языка оригинала' in query
    assert query.endswith(article) and 'недоступен' in query
    weather = page.get_by_test_id('weather-widget')
    news = page.get_by_test_id('news-widget')
    weather_text = weather.inner_text()
    assert 'Черкассы, Украина' in weather_text
    assert 'Облачно' in weather_text
    assert 'Ощущается как -17,1°C' in weather_text
    assert 'Влажность 100%' in weather_text
    assert '12,3 м/с' in weather_text
    page.evaluate('document.fonts.ready')
    for width in (1920, 1280, 768, 640, 390, 320):
        page.set_viewport_size(dict(width=width, height=840))
        page.wait_for_timeout(120)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), width
        for card in (weather, news):
            assert card.evaluate("""el => {
                const box = el.getBoundingClientRect();
                return box.height >= 116 && box.right <= innerWidth + 1 &&
                    [...el.querySelectorAll('span, p, h3')].every(node => {
                        const rect = node.getBoundingClientRect();
                        if (rect.width === 0 || rect.height === 0) return true;
                        const style = getComputedStyle(node);
                        const clamps = style.webkitLineClamp && style.webkitLineClamp !== 'none';
                        const clips = style.overflow === 'hidden' || style.textOverflow === 'ellipsis';
                        if (clamps || clips) return rect.right <= box.right + 1;
                        return rect.bottom <= box.bottom + 1 &&
                            rect.right <= box.right + 1 &&
                            node.scrollWidth <= node.clientWidth + 1;
                    });
            }"""), (width, card.inner_text())


    # Exercise the card click, streamed answer, and both galleries without paid requests.
    calls = []
    def answer(route):
        calls.append(route.request.post_data_json['content'])
        events = [
            dict(type='block', block=dict(id='source', type='source', data=[
                dict(content='Preview', metadata=dict(url=article, title='Example'))])),
            dict(type='block', block=dict(id='text', type='text', data='Краткое изложение [1]')),
            dict(type='messageEnd'),
        ]
        route.fulfill(content_type='application/x-ndjson',
                      body=''.join(json.dumps(event) + '\n' for event in events))

    def media(route):
        kind = route.request.url.rsplit('/', 1)[-1]
        calls.append(kind)
        assert route.request.post_data_json['query'] == query
        route.fulfill(json={kind: [dict(url=article, title='Example', img_src='https://example.org/preview',
                                       iframe_src='https://example.org/video')]})

    page.route('**/api/chat', answer)
    page.route('**/api/suggestions', lambda route: route.fulfill(json={'suggestions': []}))
    page.route('**/api/images', media)
    page.route('**/api/videos', media)
    page.route('https://example.org/preview', lambda route: route.fulfill(
        content_type='image/svg+xml', body='<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"/>'))
    page.set_viewport_size(dict(width=1440, height=900))
    link.click()
    for name in ['Изображения', 'Видео']:
        page.get_by_role('region', name=name).locator('img').first.wait_for()
    assert calls[0] == query and sorted(calls[1:]) == ['images', 'videos']

if __name__ == '__main__':
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        page = browser.new_page(viewport=dict(width=1280, height=840))
        page.set_default_timeout(10000)
        check_cards(page)
        browser.close()
        print('Cards and news retry OK')
