// Run only in the isolated UI container seeded with fake Google, local MiniLM and setupComplete=false.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const fs = require('node:fs');
const mini = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';
async function main() {
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const cache = '/home/vane/node_modules/@huggingface/transformers/.cache';
  const before = fs.readdirSync(cache, { recursive: true }).sort();
  const settings = async () => {
    await page.getByRole('button', { name: 'Настройки приложения', exact: true }).first().click();
    await page.getByRole('button', { name: 'Модели', exact: true }).click();
    await page.getByRole('combobox', { name: 'Чат-модель', exact: true }).waitFor();
  };
  const closeSettings = async () => {
    await page.getByRole('button', { name: 'Закрыть настройки', exact: true }).filter({ visible: true }).click();
  };
  const chat = () => page.getByRole('combobox', { name: 'Чат-модель', exact: true });
  const embedding = () => page.getByRole('combobox', { name: 'Embedding-модель', exact: true });
  const google = () => page.getByRole('group', { name: 'Подключение Test Google', exact: true });
  try {
    await page.goto('http://127.0.0.1:3000', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Далее', exact: true }).click({ timeout: 20000 });
    await embedding().waitFor();
    assert.equal(await embedding().inputValue(), 'local-test/' + mini);
    await page.getByRole('button', { name: 'Проверить модель', exact: true }).click();
    await page.getByText('Проверена: тестовый embedding получен.', { exact: true }).waitFor({ timeout: 90000 });
    await page.screenshot({ path: '/checks/models-setup.png', fullPage: true });
    await page.getByRole('button', { name: 'Готово', exact: true }).click();
    await page.getByRole('button', { name: 'Настройки приложения', exact: true }).first().waitFor();
    await settings();
    assert.equal(await chat().locator('option').count(), 3, 'only selected A/B plus placeholder, excluding newly discovered model');
    await google().getByRole('button', { name: 'Убрать Chat B', exact: true }).click();
    await page.waitForFunction(() => !Array.from(document.querySelector('select[aria-label="Чат-модель"]').options).some(option => option.value.endsWith('/models/chat-b')));
    await closeSettings();
    const popup = page.getByRole('button', { name: /^Модель:/ }).first();
    await popup.click();
    assert.equal(await page.getByRole('button', { name: 'Chat B', exact: true }).count(), 0);
    await page.keyboard.press('Escape');
    await page.reload({ waitUntil: 'networkidle' });
    await settings();
    assert.ok(!(await chat().locator('option').allTextContents()).some(text => text.includes('Chat B')));
    await google().getByRole('button', { name: 'Выбрать из каталога', exact: true }).first().click();
    await page.getByRole('checkbox', { name: /Chat B/ }).check();
    await page.getByRole('button', { name: 'Сохранить каталог', exact: true }).click();
    await chat().selectOption('google-test/models/chat-b');
    await google().getByRole('button', { name: 'Убрать Chat B', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('select[aria-label="Чат-модель"]').value === '');
    assert.equal(await page.evaluate(() => localStorage.getItem('chatModelSelectionRequired')), '1');
    await closeSettings();
    await page.getByText('Выберите модели для продолжения', { exact: true }).waitFor();
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByText('Выберите модели для продолжения', { exact: true }).waitFor();
    await settings();
    assert.equal(await chat().inputValue(), '');
    await chat().selectOption('google-test/models/chat-a');
    await google().getByRole('button', { name: 'Выбрать из каталога', exact: true }).nth(1).click();
    const dropdown = page.getByRole('combobox', { name: 'Добавить embedding-модель из каталога', exact: true });
    await dropdown.selectOption('models/embed-b');
    await page.getByRole('button', { name: 'Сохранить каталог', exact: true }).click();
    await page.waitForFunction(() => Array.from(document.querySelector('select[aria-label="Embedding-модель"]').options).some(option => option.value.endsWith('/models/embed-b')));
    assert.equal(await embedding().inputValue(), 'local-test/' + mini, 'catalog changes must preserve the active local model');
    await page.screenshot({ path: '/checks/models-settings.png', fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: '/checks/models-mobile.png', fullPage: true });
    assert.deepEqual(errors, [], 'no uncaught browser errors');
    assert.deepEqual(fs.readdirSync(cache, { recursive: true }).sort(), before, 'browsing catalogs must not download unused models');
    console.log('Models UI: setup, real cached MiniLM verification, live removal, reload persistence, restore, replacement requirement, embedding catalog, mobile rendering, and no extra downloads passed');
  } finally { await browser.close(); }
}
main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
