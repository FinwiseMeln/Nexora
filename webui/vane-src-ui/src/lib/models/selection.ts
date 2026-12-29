import type { Model, ModelList } from './types';

export const LOCAL_EMBEDDING_KEY = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';
export type ModelSelection = { chat: string[]; embedding: string[] };
export type ModelKind = keyof ModelSelection;

export function isLocalEmbeddingModel(key: unknown): boolean {
  return key === LOCAL_EMBEDDING_KEY;
}

export function sanitizeEmbeddingCatalog(
  providerType: string | undefined,
  embeddingModels: Model[],
  embeddingSelection?: string[],
) {
  if (providerType === 'transformers') {
    return { embeddingModels, embeddingSelection, changed: false };
  }
  const keptModels = embeddingModels.filter(model => !isLocalEmbeddingModel(model.key));
  const keptSelection = embeddingSelection?.filter(key => !isLocalEmbeddingModel(key));
  return {
    embeddingModels: keptModels,
    embeddingSelection: keptSelection,
    changed: keptModels.length !== embeddingModels.length || keptSelection?.length !== embeddingSelection?.length,
  };
}

export function mergeModelCatalog(defaults: ModelList, manual: ModelList): ModelList {
  const merge = (first: Model[], second: Model[]) =>
    Array.from(new Map([...first, ...second].map(model => [model.key, model])).values());
  return { chat: merge(defaults.chat, manual.chat), embedding: merge(defaults.embedding, manual.embedding) };
}

export function selectedModels(catalog: ModelList, selection?: ModelSelection): ModelList {
  if (!selection) return catalog;
  return {
    chat: catalog.chat.filter(model => selection.chat.includes(model.key)),
    embedding: catalog.embedding.filter(model => selection.embedding.includes(model.key)),
  };
}

export function selectionFromModels(models: ModelList): ModelSelection {
  return { chat: models.chat.map(model => model.key), embedding: models.embedding.map(model => model.key) };
}

export function changeModelSelection(catalog: ModelList, current: ModelSelection | undefined, kind: ModelKind, keys: unknown): ModelSelection {
  if ((kind !== 'chat' && kind !== 'embedding') || !Array.isArray(keys) ||
      keys.some(key => typeof key !== 'string' || !catalog[kind].some(model => model.key === key))) {
    throw new Error('Invalid model selection');
  }
  return { ...(current ?? selectionFromModels(catalog)), [kind]: [...new Set(keys)] };
}

export function resolveProviderModels(defaults: ModelList, provider: { chatModels: Model[]; embeddingModels: Model[]; modelSelection?: ModelSelection }): ModelList {
  return selectedModels(mergeModelCatalog(defaults, { chat: provider.chatModels, embedding: provider.embeddingModels }), provider.modelSelection);
}
