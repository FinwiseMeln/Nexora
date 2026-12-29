// Exercise an empty custom-provider catalog against the real built UI. All API calls are isolated.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const mini = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';
async function checkTheme(page, dialog, theme, width) {
  await page.setViewportSize({ width, height: width < 400 ? 730 : 900 });
  await page.evaluate(theme => document.documentElement.classList.toggle('dark', theme === 'dark'), theme);
  const panel = dialog.locator('[id^="headlessui-dialog-panel"]').first();
  await panel.waitFor({ state: 'visible' });
  await page.mouse.move(0, 0);
  // Wait for theme transitions before comparing computed colors.
  await panel.evaluate(async node => {
    await new Promise(requestAnimationFrame);
    await Promise.allSettled(node.getAnimations({ subtree: true })
      .filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished));
  });
  const actual = await panel.evaluate(node => {
    const box = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    const title = getComputedStyle(node.querySelector('header h2'));
    const close = getComputedStyle(node.querySelector('footer button:last-child'));
    const selector = getComputedStyle(node.querySelector('select'));
    const quick = getComputedStyle(node.querySelector('section + div button'));
    const token = name => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--vane-' + name + ')';
      node.appendChild(probe);
      const value = getComputedStyle(probe).color;
      probe.remove();
      return value;
    };
    return {
      fits: box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight &&
        box.top >= 0 && [...node.querySelectorAll('form > div, header, footer')].every(el => el.scrollWidth <= el.clientWidth + 1),
      shape: style.borderRadius === '24px' && selector.borderRadius === '12px' && close.borderRadius === '12px',
      title: title.fontFamily.includes('Onest') && title.fontSize === '18px',
      surface: style.backgroundColor === token('surface-container-lowest') && style.borderTopColor === token('outline-variant'),
      accent: quick.color === token('primary') && close.backgroundColor === token('primary') && close.color === token('on-primary'),
      field: selector.backgroundColor === token('surface-container-low') && selector.color === token('on-surface'),
    };
  });
  if (process.env.NEXORA_CAPTURE_DIR) {
    await page.screenshot({ path: process.env.NEXORA_CAPTURE_DIR + '/embedding-' + theme + '-' + width + '.png' });
  }
  assert.deepEqual(actual, { fits: true, shape: true, title: true, surface: true, accent: true, field: true }, theme + ' at ' + width);
}
async function main() {
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  try {
    for (const { selected, catalogFailure, alternative } of [{ selected: true }, { selected: false }, { selected: false, alternative: true }, { selected: true, catalogFailure: true }]) {
      const context = await browser.newContext({ viewport: { width: 1100, height: 900 } });
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const localModel = { key: mini, name: 'MiniLM L12 Q8', source: 'local', downloadStatus: 'downloaded' };
      const local = { id: 'local-test', name: 'Transformers', type: 'transformers', config: {}, chatModels: [], embeddingModels: selected ? [localModel] : [] };
      const other = { key: 'other-local', name: 'Other', source: 'local' };
      if (alternative) local.embeddingModels.push(other);
      if (!selected) await page.addInitScript(() => {
        if (!localStorage.getItem('embeddingModelKey')) localStorage.setItem('embeddingModelSelectionRequired', '1');
      });
      const custom = { id: 'custom-test', name: 'Custom API', type: 'openai', config: { baseURL: 'http://stub.invalid/v1' }, chatModels: [{ key: 'chat', name: 'Chat' }], embeddingModels: [] };
      const providers = [local, custom];
      const writes = [];
      await page.route('**/api/**', async route => {
        const request = route.request();
        const path = new URL(request.url()).pathname;
        const method = request.method();
        if (catalogFailure && path === '/api/providers/custom-test/models') return route.fulfill({ status: 502, contentType: 'application/json', body: '{}' });
        // The home screen also POSTs to /api/weather. Count only model operations.
        if (method !== 'GET' && /^\/api\/(providers|models|config)(\/|$)/.test(path)) writes.push({ path, method });
        let data = {};
        if (path === '/api/providers') data = { providers };
        else if (path === '/api/config') data = { values: { modelProviders: providers, preferences: {}, personalization: {}, search: {} }, fields: { modelProviders: [{ key: 'openai', name: 'OpenAI', fields: [] }, { key: 'transformers', name: 'Transformers', fields: [] }], preferences: [], personalization: [], search: [] } };
        else if (path === '/api/providers/custom-test/models') data = { providerId: custom.id, name: custom.name, type: custom.type, catalog: { chat: custom.chatModels, embedding: [] }, selection: { chat: ['chat'], embedding: [] } };
        else if (path === '/api/providers/local-test/models') {
          if (method === 'PUT') {
            assert.deepEqual(request.postDataJSON(), { type: 'embedding', keys: alternative ? [other.key, mini] : [mini] });
            local.embeddingModels.push(localModel);
          }
          data = { providerId: local.id, name: local.name, type: local.type, catalog: { chat: [], embedding: [localModel, other] }, selection: { chat: [], embedding: local.embeddingModels.map(model => model.key) } };
        } else if (path === '/api/chats') data = { chats: [] };
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
      });
      await page.goto('http://127.0.0.1:3000', { waitUntil: 'networkidle' });
      await page.getByRole('button', { name: 'Настройки приложения', exact: true }).first().click();
      await page.getByRole('button', { name: 'Модели', exact: true }).click();
      await page.getByRole('group', { name: 'Подключение Custom API', exact: true }).getByRole('button', { name: 'Выбрать из каталога', exact: true }).nth(1).click();
      const dialog = page.getByRole('dialog', { name: 'Embedding-модели', exact: true });
      await dialog.getByRole('heading', { name: 'Embedding-модели', exact: true }).waitFor();
      await dialog.getByText('Получаем каталог…', { exact: true }).waitFor({ state: 'hidden' });
      await dialog.getByText('Получаем доступные модели приложения…', { exact: true }).waitFor({ state: 'hidden' });
      const chooser = dialog.getByRole('combobox', { name: 'Embedding-модель', exact: true });
      assert.equal(await chooser.count(), selected || alternative ? 1 : 0, 'show the application selector whenever there are options, never an empty dropdown');
      assert.equal(await dialog.getByRole('button', { name: 'Сохранить каталог' }).count(), 0);
      assert.ok(!(await dialog.innerText()).includes('на шаге выбора моделей'), 'no instructions leading to an inaccessible setup step');
      assert.equal(await dialog.getByRole('combobox', { name: 'Добавить embedding-модель из каталога', exact: true }).count(), 0, 'an empty provider catalog must not display an empty dropdown');
      if (selected) {
        const options = await dialog.getByRole('combobox', { name: 'Embedding-модель', exact: true }).locator('option').allTextContents();
        assert.ok(options.some(text => text.includes('MiniLM L12 Q8')));
        await dialog.getByRole('combobox', { name: 'Embedding-модель', exact: true }).selectOption('local-test/' + mini);
      } else {
        await dialog.getByRole('button', { name: 'Использовать MiniLM L12 Q8', exact: true }).click();
      }
      await page.waitForFunction(() => localStorage.getItem('embeddingModelProviderId') === 'local-test', null, { timeout: 5000 });
      assert.equal(await page.evaluate(() => localStorage.getItem('embeddingModelKey')), mini);
      assert.deepEqual(writes, selected ? [] : [{ path: '/api/providers/local-test/models', method: 'PUT' }], 'only re-enabling a disabled local model may change the catalog');
      await chooser.waitFor();
      assert.equal(await chooser.inputValue(), 'local-test/' + mini);
      if (selected && !catalogFailure) {
        for (const width of [1100, 390, 320]) {
          for (const theme of ['light', 'dark']) await checkTheme(page, dialog, theme, width);
        }
        await dialog.getByRole('button', { name: 'Указать вручную' }).click();
        await dialog.getByLabel('Идентификатор у провайдера').fill('example');
        await dialog.getByRole('button', { name: 'Вернуться к каталогу' }).click();
        await page.setViewportSize({ width: 1100, height: 900 });
      }
      await dialog.getByRole('button', { name: 'Закрыть каталог', exact: true }).click();
      await dialog.waitFor({ state: 'detached' });
      assert.equal(await page.getByRole('combobox', { name: 'Embedding-модель', exact: true }).inputValue(), 'local-test/' + mini);
      await page.reload({ waitUntil: 'networkidle' });
      assert.equal(await page.evaluate(() => localStorage.getItem('embeddingModelKey')), mini);
      assert.equal(await page.evaluate(() => localStorage.getItem('embeddingModelSelectionRequired')), null);
      assert.deepEqual(errors, []);
      await context.close();
    }
    console.log('Empty embedding dialog: in-place model choice, disabled-local recovery, failed-catalog recovery, no setup dead end, no empty dropdown, no custom-provider writes or downloads passed');
  } finally { await browser.close(); }
}
main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
