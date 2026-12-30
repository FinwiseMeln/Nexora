import { ConfigModelProvider } from '../config/types';
import BaseModelProvider, { createProviderInstance } from './base/provider';
import { getConfiguredModelProviders } from '../config/serverRegistry';
import { providers } from './providers';
import { MinimalProvider, ModelList } from './types';
import configManager from '../config';
import { LOCAL_EMBEDDING_KEY, mergeModelCatalog, selectionFromModels } from './selection';
import type { ModelKind } from './selection';
import { localModelDownloadStatus } from './localStatus';

class ModelRegistry {
  activeProviders: (ConfigModelProvider & {
    provider: BaseModelProvider<any>;
  })[] = [];

  constructor() {
    this.initializeActiveProviders();
  }

  private initializeActiveProviders() {
    const configuredProviders = getConfiguredModelProviders();

    configuredProviders.forEach((p) => {
      try {
        const provider = providers[p.type];
        if (!provider) throw new Error('Invalid provider type');

        this.activeProviders.push({
          ...p,
          provider: createProviderInstance(provider, p.id, p.name, p.config),
        });
      } catch (err) {
        console.error(
          `Failed to initialize provider. Type: ${p.type}, ID: ${p.id}`,
        );
      }
    });
  }

  async getActiveProviders() {
    const providers: MinimalProvider[] = [];

    await Promise.all(
      this.activeProviders.map(async (p, index) => {
        let m: ModelList = { chat: [], embedding: [] };

        try {
          m = await p.provider.getModelList();
          configManager.initializeModelSelection(p.id, m);
        } catch (err: any) {
          console.error(
            `Failed to get model list. Type: ${p.type}, ID: ${p.id}`,
          );

          m = {
            chat: [
              {
                key: 'error',
                name: 'Не удалось получить модели. Проверьте подключение.',
              },
            ],
            embedding: [],
          };
        }

        providers[index] = {
          unavailable: m.chat.some(model=>model.key==='error'),
          id: p.id,
          name: p.name,
          type: p.type,
          chatModels: m.chat.map(model => ({ ...model, source: p.type === 'transformers' ? 'local' as const : 'api' as const })),
          embeddingModels: m.embedding.map(model => ({ ...model, source: p.type === 'transformers' ? 'local' as const : 'api' as const, ...(p.type === 'transformers' ? { downloadStatus: localModelDownloadStatus(model.key) } : {}) })),
        };
      }),
    );

    return providers;
  }

  async loadChatModel(providerId: string, modelName: string) {
    const provider = this.activeProviders.find((p) => p.id === providerId);

    if (!provider) throw new Error('Invalid provider id');

    const model = await provider.provider.loadChatModel(modelName);

    return model;
  }

  async loadEmbeddingModel(providerId: string, modelName: string) {
    const provider = this.activeProviders.find((p) => p.id === providerId);

    if (!provider) throw new Error('Invalid provider id');

    const model = await provider.provider.loadEmbeddingModel(modelName);
    model.indexIdentity = {
      providerId, providerType:provider.type, model:modelName,
      ...(provider.type === 'transformers' ? {
        pooling:'mean', normalization:'l2',
        precision:modelName === LOCAL_EMBEDDING_KEY ? 'q8' : 'fp32',
      } : {}),
    };
    return model;
  }

  async addProvider(
    type: string,
    name: string,
    config: Record<string, any>,
  ): Promise<ConfigModelProvider> {
    const provider = providers[type];
    if (!provider) throw new Error('Invalid provider type');

    const newProvider = configManager.addModelProvider(type, name, config);

    const instance = createProviderInstance(
      provider,
      newProvider.id,
      newProvider.name,
      newProvider.config,
    );

    let m: ModelList = { chat: [], embedding: [] };

    try {
      m = await instance.getModelList();
    } catch (err: any) {
      console.error(
        `Failed to get model list for newly added provider. Type: ${type}, ID: ${newProvider.id}`,
      );

      m = {
        chat: [
          {
            key: 'error',
            name: 'Не удалось получить модели. Проверьте подключение.',
          },
        ],
        embedding: [],
      };
    }

    this.activeProviders.push({
      ...newProvider,
      provider: instance,
    });

    return {
      ...newProvider,
      chatModels: m.chat || [],
      embeddingModels: m.embedding || [],
    };
  }

  async removeProvider(providerId: string): Promise<void> {
    configManager.removeModelProvider(providerId);
    this.activeProviders = this.activeProviders.filter(
      (p) => p.id !== providerId,
    );

    return;
  }

  async updateProvider(
    providerId: string,
    name: string,
    config: any,
  ): Promise<ConfigModelProvider> {
    const updated = await configManager.updateModelProvider(
      providerId,
      name,
      config,
    );
    const instance = createProviderInstance(
      providers[updated.type],
      providerId,
      name,
      config,
    );

    let m: ModelList = { chat: [], embedding: [] };

    try {
      m = await instance.getModelList();
    } catch (err: any) {
      console.error(
        `Failed to get model list for updated provider. Type: ${updated.type}, ID: ${updated.id}`,
      );

      m = {
        chat: [
          {
            key: 'error',
            name: 'Не удалось получить модели. Проверьте подключение.',
          },
        ],
        embedding: [],
      };
    }

    this.activeProviders = this.activeProviders.map(item => item.id === providerId
      ? { ...updated, provider: instance } : item);

    return {
      ...updated,
      chatModels: m.chat || [],
      embeddingModels: m.embedding || [],
    };
  }

  /* Using async here because maybe in the future we might want to add some validation?? */
  async addProviderModel(
    providerId: string,
    type: 'embedding' | 'chat',
    model: any,
  ): Promise<any> {
    const provider = this.activeProviders.find(item => item.id === providerId);
    if (!provider) throw new Error('Invalid provider id');
    const defaults = await provider.provider.getDefaultModels();
    const addedModel = configManager.addProviderModel(providerId, type, model, defaults);
    return addedModel;
  }

  async removeProviderModel(
    providerId: string,
    type: 'embedding' | 'chat',
    modelKey: string,
  ): Promise<void> {
    const provider = this.activeProviders.find(item => item.id === providerId);
    if (!provider) throw new Error('Invalid provider id');
    const defaults = await provider.provider.getDefaultModels();
    configManager.removeProviderModel(providerId, type, modelKey, defaults);
    return;
  }

  async getProviderModelCatalog(providerId: string) {
    const provider = this.activeProviders.find(item => item.id === providerId);
    const configured = getConfiguredModelProviders().find(item => item.id === providerId);
    if (!provider || !configured) throw new Error('Invalid provider id');
    const defaults = await provider.provider.getDefaultModels();
    const catalog = mergeModelCatalog(defaults, { chat: configured.chatModels, embedding: configured.embeddingModels });
    const decorate = (models: typeof catalog.chat) => models.map(model => ({ ...model, source: provider.type === 'transformers' ? 'local' as const : 'api' as const, ...(provider.type === 'transformers' ? { downloadStatus: localModelDownloadStatus(model.key) } : {}) }));
    return { providerId, name: provider.name, type: provider.type, catalog: { chat: decorate(catalog.chat), embedding: decorate(catalog.embedding) }, selection: configured.modelSelection ?? selectionFromModels(catalog) };
  }

  async setProviderModelSelection(providerId: string, type: ModelKind, keys: unknown) {
    const provider = this.activeProviders.find(item => item.id === providerId);
    if (!provider) throw new Error('Invalid provider id');
    configManager.setProviderModelSelection(providerId, type, keys, await provider.provider.getDefaultModels());
  }
}

export default ModelRegistry;
