"""Browser regression test using a mocked saved chat and mocked media endpoints."""
import os
from playwright.sync_api import sync_playwright

BASE_URL = os.environ.get('VANE_URL', 'http://127.0.0.1:3030').rstrip('/')


def check_gallery(page, base_url=BASE_URL):
    all_items = [
        dict(
            title=f'pic{i}',
            url=f'https://example.org/story/{i}',
            img_src=f'https://example.org/img/{i}',
            iframe_src=f'https://example.org/embed/{i}',
        )
        for i in range(7)
    ]
    state = {'items': list(all_items)}
    calls = {'images': 0, 'videos': 0}

    def media(route):
        kind = route.request.url.rsplit('/', 1)[-1]
        calls[kind] += 1
        assert route.request.post_data_json['chatModel']['key'] == 'mock-model'
        route.fulfill(json={kind: state['items']})
    svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180">'
        '<rect width="320" height="180" fill="#4059AA"/></svg>'
    )

    def guard(route):
        url = route.request.url
        if url.startswith(base_url + '/') or url.startswith('https://example.org/'):
            route.continue_()
        else:
            route.abort()

    page.route('**/*', guard)
    page.route('**/api/providers', lambda route: route.fulfill(json={
        'providers': [{
            'id': 'mock-provider',
            'name': 'Mock Provider',
            'chatModels': [{'key': 'mock-model', 'name': 'Test Model'}],
            'embeddingModels': [{'key': 'Xenova/paraphrase-multilingual-MiniLM-L12-v2', 'name': 'MiniLM'}],
        }]
    }))
    page.route('**/api/chats', lambda route: route.fulfill(json={
        'chats': [{
            'id': 'gallery-demo',
            'title': 'Тестовый чат галереи',
            'createdAt': '2026-12-28T15:00:00.000Z',
            'sources': ['web'],
            'files': [],
        }]
    }))
    page.route('**/api/chats/gallery-demo', lambda route: route.fulfill(json={
        'chat': {
            'id': 'gallery-demo',
            'title': 'Тестовый чат галереи',
            'createdAt': '2026-12-28T15:00:00.000Z',
            'sources': ['web'],
            'files': [],
        },
        'messages': [{
            'id': 1,
            'messageId': 'gal-m1',
            'chatId': 'gallery-demo',
            'backendId': 'gal-b1',
            'query': 'Проверка изображений и видео',
            'createdAt': '2026-12-28T15:00:00.000Z',
            'status': 'completed',
            'responseBlocks': [
                {
                    'id': 'src-1',
                    'type': 'source',
                    'data': [{'content': 'Doc', 'metadata': {'title': 'Doc', 'url': 'https://example.org/doc'}}],
                },
                {'id': 'txt-1', 'type': 'text', 'data': 'Тестовый ответ для проверки медиапанели [1].'},
            ],
        }],
    }))
    page.route(
        'https://example.org/**',
        lambda route: route.fulfill(status=404)
        if route.request.url.endswith('/1')
        else (
            route.fulfill(content_type='text/html', body='<html><body>Embed</body></html>')
            if '/embed/' in route.request.url
            else route.fulfill(content_type='image/svg+xml', body=svg)
        ),
    )
    page.route('**/api/images', media)
    page.route('**/api/videos', media)

    page.goto(base_url + '/library', wait_until='networkidle')
    page.get_by_role('link', name='Тестовый чат галереи').click()
    page.wait_for_url(base_url + '/c/gallery-demo')

    img_region = page.get_by_role('region', name='Изображения')
    vid_region = page.get_by_role('region', name='Видео')
    # The last complete search must work without clicking either placeholder.
    img_region.get_by_role('button', name='pic0', exact=True).wait_for()
    vid_region.get_by_role('button', name='pic0', exact=False).wait_for()
    assert calls == {'images': 1, 'videos': 1}
    page.reload(wait_until='networkidle')
    img_region.get_by_role('button', name='pic0', exact=True).wait_for()
    vid_region.get_by_role('button', name='pic0', exact=False).wait_for()
    assert calls == {'images': 1, 'videos': 1}
    # img/1 returns 404 so valid items are [pic0, pic2, pic3, pic4, pic5, pic6]
    source_link = page.get_by_role('link', name='Открыть источник ↗')
    for expected_idx in (2, 0, 3):
        expected = all_items[expected_idx]
        img_region.get_by_role('button', name=expected['title'], exact=True).click()
        source_link.wait_for()
        assert page.locator('.yarl__slide_current img').get_attribute('src') == expected['img_src']
        assert source_link.get_attribute('href') == expected['url']
        page.keyboard.press('Escape')
        source_link.wait_for(state='hidden')

    # Overflow button "Ещё 3" opens slide index 3 (pic4), then ArrowRight -> pic5, ArrowLeft -> pic4
    img_region.get_by_role('button', name='Ещё 3', exact=True).click()
    source_link.wait_for()
    assert page.locator('.yarl__slide_current img').get_attribute('src') == all_items[4]['img_src']
    assert source_link.get_attribute('href') == all_items[4]['url']
    page.keyboard.press('ArrowRight')
    page.wait_for_timeout(300)
    assert page.locator('.yarl__slide_current img').get_attribute('src') == all_items[5]['img_src']
    assert source_link.get_attribute('href') == all_items[5]['url']
    page.keyboard.press('ArrowLeft')
    page.wait_for_timeout(300)
    assert page.locator('.yarl__slide_current img').get_attribute('src') == all_items[4]['img_src']
    page.keyboard.press('Escape')
    source_link.wait_for(state='hidden')

    # Video thumbnails: [pic0, pic2] visible + "Показать ещё 4" button (pic3..)
    yt_link = page.get_by_role('link', name='Открыть на YouTube ↗')
    vid_region.get_by_role('button', name=all_items[2]['title'], exact=False).click()
    yt_link.wait_for()
    iframe = page.locator('.yarl__slide_current iframe')
    assert iframe.get_attribute('src').startswith(all_items[2]['iframe_src'])
    assert yt_link.get_attribute('href') == all_items[2]['url']
    page.keyboard.press('ArrowRight')
    page.wait_for_timeout(300)
    assert page.locator('.yarl__slide_current iframe').get_attribute('src').startswith(all_items[3]['iframe_src'])
    assert yt_link.get_attribute('href') == all_items[3]['url']
    page.keyboard.press('Escape')
    yt_link.wait_for(state='hidden')

    vid_region.get_by_role('button', name='Показать ещё 4', exact=True).click()
    yt_link.wait_for()
    assert page.locator('.yarl__slide_current iframe').get_attribute('src').startswith(all_items[3]['iframe_src'])
    assert yt_link.get_attribute('href') == all_items[3]['url']
    page.keyboard.press('Escape')
    yt_link.wait_for(state='hidden')

    # Retry after empty/broken results for both images and videos
    page.evaluate("sessionStorage.clear(); localStorage.setItem('autoMediaSearch', 'false')")
    state['items'] = all_items[1:2]
    page.reload(wait_until='networkidle')
    assert calls == {'images': 1, 'videos': 1}
    img_region.get_by_role('button', name='Найти изображения').click()
    vid_region.get_by_role('button', name='Найти видео').click()
    img_retry = img_region.get_by_role('button', name='Повторить поиск картинок')
    vid_retry = vid_region.get_by_role('button', name='Повторить поиск видео')
    img_retry.wait_for()
    vid_retry.wait_for()

    state['items'] = list(all_items)
    img_retry.click()
    vid_retry.click()
    img_region.get_by_role('button', name='pic0', exact=True).wait_for()
    vid_region.get_by_role('button', name='pic0', exact=False).wait_for()


if __name__ == '__main__':
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        page = browser.new_page(viewport=dict(width=1600, height=920))
        page.set_default_timeout(10000)
        check_gallery(page)
        browser.close()
        print('Gallery OK')
