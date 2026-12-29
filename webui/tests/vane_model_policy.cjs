const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { stripTypeScriptTypes } = require('node:module');
const root = path.resolve(__dirname, '../vane-src-ui/src/lib/models');
async function source(name) {
  const code = stripTypeScriptTypes(fs.readFileSync(path.join(root, name + '.ts'), 'utf8'))
    .replaceAll("'./selection'", JSON.stringify(pathToFileURL(path.join(root, 'selection.ts')).href));
  return import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
}
function storage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}
const catalog = { chat: [{ key: 'a', name: 'A' }, { key: 'b', name: 'B' }], embedding: [{ key: 'e', name: 'E' }] };

test('catalog selection freezes legacy models, supports empty lists and isolates model kinds', async () => {
  const { selectedModels, selectionFromModels, changeModelSelection, mergeModelCatalog } = await source('selection');
  const frozen = selectionFromModels(catalog);
  const refreshed = mergeModelCatalog(catalog, { chat: [{ key: 'new', name: 'New' }], embedding: [] });
  assert.deepEqual(selectedModels(refreshed, frozen), catalog);
  const empty = changeModelSelection(catalog, frozen, 'chat', []);
  assert.deepEqual(selectedModels(catalog, empty), { chat: [], embedding: catalog.embedding });
  assert.deepEqual(changeModelSelection(catalog, empty, 'chat', ['b', 'b']).chat, ['b']);
  assert.throws(() => changeModelSelection(catalog, frozen, 'invalid', ['a']));
  assert.throws(() => changeModelSelection(catalog, frozen, 'chat', ['missing']));
  assert.deepEqual(frozen.chat, ['a', 'b']);
});

test('MiniLM defaults by provider type and key; deletion requires explicit replacement after reload', async () => {
  const { resolveModelChoice } = await source('modelChoice');
  const { LOCAL_EMBEDDING_KEY, isLocalEmbeddingModel, sanitizeEmbeddingCatalog } = await source('selection');
  const providers = [{ id: 'cloud', type: 'gemini', chatModels: catalog.chat, embeddingModels: catalog.embedding },
    { id: 'local-uuid', type: 'transformers', chatModels: [], embeddingModels: [{ key: LOCAL_EMBEDDING_KEY, name: 'MiniLM' }] }];
  const fresh = storage();
  assert.deepEqual(resolveModelChoice(providers, 'embedding', fresh), { providerId: 'local-uuid', key: LOCAL_EMBEDDING_KEY });
  const removed = storage({ chatModelProviderId: 'cloud', chatModelKey: 'removed' });
  assert.deepEqual(resolveModelChoice(providers, 'chat', removed), { providerId: '', key: '' });
  assert.equal(removed.getItem('chatModelSelectionRequired'), '1');
  assert.deepEqual(resolveModelChoice(providers, 'chat', removed), { providerId: '', key: '' });
  const explicitCloud = storage({ embeddingModelProviderId: 'cloud', embeddingModelKey: 'e' });
  assert.deepEqual(resolveModelChoice(providers, 'embedding', explicitCloud), { providerId: 'cloud', key: 'e' });
  const movedLocal = storage({ embeddingModelProviderId: 'cloud', embeddingModelKey: LOCAL_EMBEDDING_KEY });
  assert.deepEqual(resolveModelChoice(providers, 'embedding', movedLocal), { providerId: 'local-uuid', key: LOCAL_EMBEDDING_KEY });
  assert.equal(movedLocal.getItem('embeddingModelSelectionRequired'), null);
  assert.deepEqual(resolveModelChoice([providers[0]], 'embedding', storage()), { providerId: '', key: '' });
  assert.equal(isLocalEmbeddingModel(LOCAL_EMBEDDING_KEY), true);
  assert.equal(isLocalEmbeddingModel('models/embed-a'), false);
  assert.deepEqual(sanitizeEmbeddingCatalog('gemini', [
    { key: LOCAL_EMBEDDING_KEY, name: 'MiniLM' }, { key: 'models/embed-a', name: 'Embed A' },
  ], [LOCAL_EMBEDDING_KEY, 'models/embed-a']), {
    embeddingModels: [{ key: 'models/embed-a', name: 'Embed A' }],
    embeddingSelection: ['models/embed-a'],
    changed: true,
  });
  assert.equal(sanitizeEmbeddingCatalog('transformers', [{ key: LOCAL_EMBEDDING_KEY, name: 'MiniLM' }], [LOCAL_EMBEDDING_KEY]).changed, false);
});

test('local catalog status only reads files and rejects incomplete downloads and traversal', async () => {
  const { localModelDownloadStatus } = await source('localStatus');
  const { LOCAL_EMBEDDING_KEY } = await source('selection');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-model-status-'));
  try {
    assert.equal(localModelDownloadStatus(LOCAL_EMBEDDING_KEY, directory), 'required');
    assert.deepEqual(fs.readdirSync(directory), []);
    const model = path.join(directory, LOCAL_EMBEDDING_KEY);
    fs.mkdirSync(path.join(model, 'onnx'), { recursive: true });
    for (const file of ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/model_quantized.onnx']) fs.writeFileSync(path.join(model, file), 'test');
    assert.equal(localModelDownloadStatus(LOCAL_EMBEDDING_KEY, directory), 'downloaded');
    fs.truncateSync(path.join(model, 'onnx/model_quantized.onnx'));
    assert.equal(localModelDownloadStatus(LOCAL_EMBEDDING_KEY, directory), 'required');
    assert.equal(localModelDownloadStatus('../private', directory), 'required');
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
