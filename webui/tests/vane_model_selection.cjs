// Run from /home/vane in the application image. Uses isolated data and a fake catalog.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const tmp = fs.mkdtempSync('/tmp/nexora-model-selection-');
process.env.DATA_DIR = tmp;
fs.mkdirSync(tmp + '/data');
fs.writeFileSync(tmp + '/data/config.json', JSON.stringify({
  version: 1, setupComplete: true, preferences: {}, personalization: {}, search: {},
  modelProviders: [{ id: 'google-test', type: 'gemini', name: 'Test Google',
    config: { apiKey: 'test-key' }, chatModels: [], embeddingModels: [], hash: 'test' }],
}));
let extraModel = false;
global.fetch = async url => {
  assert.ok(String(url).startsWith('https://generativelanguage.googleapis.com/v1beta/models?'));
  return Response.json({ models: [
    { name: 'models/chat-a', displayName: 'Chat A', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/chat-b', displayName: 'Chat B', supportedGenerationMethods: ['generateContent'] },
    { name: 'models/embed-a', displayName: 'Embed A', supportedGenerationMethods: ['embedContent'] },
    ...(extraModel ? [{ name: 'models/chat-new', displayName: 'New model', supportedGenerationMethods: ['generateContent'] }] : []),
  ] });
};
const route = file => require('./.next/server/app/api/' + file + '/route.js').routeModule.userland;
const request = (method, body) => new Request('http://localhost/api/providers/google-test/models', { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const params = { params: Promise.resolve({ id: 'google-test' }) };
async function models() {
  const result = await route('providers').GET(new Request('http://localhost/api/providers'));
  assert.equal(result.status, 200);
  return (await result.json()).providers.find(provider => provider.id === 'google-test');
}
async function main() {
  assert.deepEqual((await models()).chatModels.map(model => model.key), ['models/chat-a', 'models/chat-b']);
  const removed = await route('providers/[id]/models').DELETE(request('DELETE', { key: 'models/chat-b', type: 'chat' }), params);
  assert.equal(removed.status, 200);
  assert.deepEqual((await models()).chatModels.map(model => model.key), ['models/chat-a'], 'a removed discovered model must stay removed on a new API request');
  extraModel = true;
  assert.deepEqual((await models()).chatModels.map(model => model.key), ['models/chat-a'], 'new catalog entries must not become selected automatically');
  const catalogResponse = await route('providers/[id]/models').GET(new Request('http://localhost/api/providers/google-test/models'), params);
  assert.equal(catalogResponse.status, 200);
  const catalog = await catalogResponse.json();
  assert.ok(catalog.catalog.chat.some(model => model.key === 'models/chat-b'));
  const restored = await route('providers/[id]/models').PUT(request('PUT', { type: 'chat', keys: ['models/chat-b'] }), params);
  assert.equal(restored.status, 200);
  assert.deepEqual((await models()).chatModels.map(model => model.key), ['models/chat-b']);
  const invalid = await route('providers/[id]/models').PUT(request('PUT', { type: 'chat', keys: ['not-in-catalog'] }), params);
  assert.equal(invalid.status, 400);
  assert.deepEqual((await models()).chatModels.map(model => model.key), ['models/chat-b'], 'invalid selection must not erase the saved selection');
  assert.ok(!JSON.stringify(catalog).includes('test-key'), 'catalog responses must not expose credentials');
  const saved = JSON.parse(fs.readFileSync(tmp + '/data/config.json', 'utf8')).modelProviders.find(provider => provider.id === 'google-test');
  assert.deepEqual(saved.modelSelection.chat, ['models/chat-b']);
  const child = require('node:child_process').spawnSync(process.execPath, ['-e', `
    const assert = require('node:assert/strict');
    let extraModel = true;
    global.fetch = ${global.fetch.toString()};
    require('./.next/server/app/api/providers/route.js').routeModule.userland.GET(new Request('http://localhost/api/providers')).then(async response => {
      assert.deepEqual((await response.json()).providers.find(p => p.id === 'google-test').chatModels.map(m => m.key), ['models/chat-b']);
      process.exit(0);
    }).catch(() => process.exit(1));
  `], { env: { ...process.env, DATA_DIR: tmp }, timeout: 30000 });
  assert.equal(child.status, 0, 'selection must survive a fresh server process');
  assert.equal((await route('providers/[id]/models').PUT(request('PUT', { type: 'chat', keys: [] }), params)).status, 200);
  assert.deepEqual((await models()).chatModels, [], 'an empty selection must stay empty');
  assert.deepEqual((await models()).embeddingModels.map(m => m.key), ['models/embed-a'], 'chat selection must not change embeddings');
  assert.equal((await route('providers/[id]/models').POST(request('POST', { type: 'chat', key: 'custom-a', name: 'Custom A' }), params)).status, 200);
  assert.deepEqual((await models()).chatModels.map(m => m.key), ['custom-a']);
  await route('providers/[id]/models').DELETE(request('DELETE', { type: 'chat', key: 'custom-a' }), params);
  assert.deepEqual((await models()).chatModels, []);
  const manualCatalog = await (await route('providers/[id]/models').GET(new Request('http://localhost'), params)).json();
  assert.ok(manualCatalog.catalog.chat.some(m => m.key === 'custom-a'), 'manual models remain restorable');
  const rejected = await route('models/local/prepare').POST(new Request('http://localhost/api/models/local/prepare', { method: 'POST', body: JSON.stringify({ providerId: 'google-test', key: 'models/embed-a' }) }));
  assert.equal(rejected.status, 400, 'local preparation must never invoke a cloud embedding');
  console.log('Model selection: deletion, catalog refresh, restore, invalid and empty selection, manual models, process restart, credential isolation, and local-only preparation passed');
}
main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
