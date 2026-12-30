// Run via node stdin inside the disposable review container, with a synthetic chat ID.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const chat = process.argv[2];
const base = 'http://127.0.0.1:3000';
const excerpt = '📦 Контрольная карточка Т-17. Допустимая масса посылки составляет 10 кг.';
async function check() {
  assert.match(chat, /^[0-9a-f-]{36}$/);
  const {providers} = await (await fetch(base+'/api/providers')).json();
  assert.ok(providers.some(p=>p.id==='review-local') && providers.some(p=>p.id==='review-harbor'));
  const browser = await chromium.launch({headless:true});
  try {
    const page = await browser.newPage({permissions:['clipboard-read','clipboard-write']});
    const media = [];
    page.setDefaultTimeout(12000);
    await page.route('**/*',route=>{
      const request = route.request();
      if (/\/api\/(images|videos)$/.test(request.url())) media.push(new URL(request.url()).pathname);
      if (new URL(request.url()).origin !== base || request.method() !== 'GET') return route.abort();
      return route.continue();
    });
    await page.goto(base+'/c/'+chat);
    await page.getByText('Выберите модели для продолжения',{exact:true}).waitFor();
    await page.evaluate(()=>{
      localStorage.setItem('chatModelProviderId','review-harbor');
      localStorage.setItem('chatModelKey','deepseek-v4.1-flash:free');
    });
    await page.getByRole('button',{name:'Повторить',exact:true}).click();
    await page.getByRole('button',{name:'[1]',exact:true}).first().click();
    const dialog = page.getByRole('dialog',{name:'limits.txt'});
    await dialog.getByText(excerpt,{exact:true}).waitFor();
    await dialog.getByRole('button',{name:'Закрыть'}).click();
    await page.getByRole('button',{name:'Копировать',exact:true}).last().click();
    await page.getByRole('button',{name:'Скопировано',exact:true}).waitFor();
    const copied = await page.evaluate(()=>navigator.clipboard.readText());
    assert.ok(copied.includes('[1] limits.txt') && copied.includes(excerpt));
    assert.deepEqual(media, [], 'a file-only turn must not trigger a media search');
    console.log('PASS Chromium: saved attachment, citation dialog, clipboard');
  } finally {
    await browser.close();
  }
}
check().catch(error=>{ console.error(error.message.slice(0,400)); process.exitCode=1; });
