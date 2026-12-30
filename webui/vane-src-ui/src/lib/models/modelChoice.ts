import type { MinimalProvider } from './types';
import type { ModelKind } from './selection';
import { LOCAL_EMBEDDING_KEY } from './selection';

export type ModelChoice = { providerId: string; key: string };
type ChoiceStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function resolveModelChoice(providers: MinimalProvider[], kind: ModelKind, storage: ChoiceStorage): ModelChoice {
  const providerId = storage.getItem(`${kind}ModelProviderId`);
  const key = storage.getItem(`${kind}ModelKey`);
  const field = kind === 'chat' ? 'chatModels' : 'embeddingModels';
  if (providerId && providers.some(p=>p.id===providerId && p.unavailable)) {
    return {providerId:'', key:''};
  }
  const exists = providers.some(provider => provider.id === providerId && provider[field].some(model => model.key === key && key !== 'error'));
  if (exists) return { providerId: providerId!, key: key! };
  if (kind === 'embedding' && key === LOCAL_EMBEDDING_KEY) {
    const local = providers.find(provider => provider.type === 'transformers' &&
      provider.embeddingModels.some(model => model.key === LOCAL_EMBEDDING_KEY));
    if (local) {
      storage.setItem('embeddingModelProviderId', local.id);
      storage.setItem('embeddingModelKey', LOCAL_EMBEDDING_KEY);
      storage.removeItem('embeddingModelSelectionRequired');
      return { providerId: local.id, key: LOCAL_EMBEDDING_KEY };
    }
  }
  if (providerId || key) {
    storage.removeItem(`${kind}ModelProviderId`);
    storage.removeItem(`${kind}ModelKey`);
    storage.setItem(`${kind}ModelSelectionRequired`, '1');
  }
  if (storage.getItem(`${kind}ModelSelectionRequired`)) return { providerId: '', key: '' };
  if (kind === 'chat' && (providers.some(item => item.unavailable) ||
      providers.reduce((count, item) => count + item.chatModels.filter(model => model.key !== 'error').length, 0) !== 1)) {
    return { providerId: '', key: '' };
  }
  const provider = providers.find(item => kind === 'embedding'
    ? item.type === 'transformers' && item.embeddingModels.some(model => model.key === LOCAL_EMBEDDING_KEY)
    : item.chatModels.some(model => model.key !== 'error'));
  const defaultKey = kind === 'embedding' ? LOCAL_EMBEDDING_KEY : provider?.chatModels.find(model => model.key !== 'error')?.key;
  if (!provider || !defaultKey) return { providerId: '', key: '' };
  storage.setItem(`${kind}ModelProviderId`, provider.id);
  storage.setItem(`${kind}ModelKey`, defaultKey);
  return { providerId: provider.id, key: defaultKey };
}
