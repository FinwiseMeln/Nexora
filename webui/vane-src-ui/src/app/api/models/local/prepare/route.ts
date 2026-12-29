import ModelRegistry from '@/lib/models/registry';
import { getConfiguredModelProviderById } from '@/lib/config/serverRegistry';

export const POST = async (request: Request) => {
  try {
    const { providerId, key } = await request.json();
    if (typeof providerId !== 'string' || typeof key !== 'string' || getConfiguredModelProviderById(providerId)?.type !== 'transformers') {
      return Response.json({ message: 'Можно проверить только выбранную локальную модель.' }, { status: 400 });
    }
    const embedding = await new ModelRegistry().loadEmbeddingModel(providerId, key);
    const vectors = await embedding.embedText(['Проверка локальной модели']);
    if (!vectors[0]?.length || !vectors[0].every(Number.isFinite)) throw new Error('Invalid embedding');
    return Response.json({ checked: true, downloadStatus: 'downloaded' });
  } catch { return Response.json({ message: 'Не удалось загрузить или проверить модель. Проверьте интернет и свободное место.' }, { status: 502 }); }
};
