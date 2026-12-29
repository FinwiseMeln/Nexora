import { clearModelChoice, refreshModelProviders } from '@/lib/hooks/useModelProviders';
import { UIConfigField, ConfigModelProvider } from '@/lib/config/types';
import { AlertCircle, Plug2, X } from 'lucide-react';
import { toast } from 'sonner';
import AddModel from './AddModelDialog';
import UpdateProvider from './UpdateProviderDialog';
import DeleteProvider from './DeleteProviderDialog';

const ModelProvider = ({
  modelProvider,
  setProviders,
  fields,
}: {
  modelProvider: ConfigModelProvider;
  fields: UIConfigField[];
  setProviders: React.Dispatch<React.SetStateAction<ConfigModelProvider[]>>;
}) => {
  const handleModelDelete = async (
    type: 'chat' | 'embedding',
    modelKey: string,
  ) => {
    try {
      const res = await fetch(`/api/providers/${modelProvider.id}/models`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ key: modelKey, type: type }),
      });

      if (!res.ok) {
        throw new Error('Failed to delete model: ' + (await res.text()));
      }

      clearModelChoice(modelProvider.id, type, modelKey);
      await refreshModelProviders();

      toast.success('Модель убрана из выбора. Вернуть её можно через каталог.');
    } catch (err) {
      console.error('Failed to delete model', err);
      toast.error('Не удалось убрать модель.');
    }
  };

  const modelCount =
    modelProvider.chatModels.filter((m) => m.key !== 'error').length +
    modelProvider.embeddingModels.filter((m) => m.key !== 'error').length;
  return (
    <div
      role="group"
      aria-label={`Подключение ${modelProvider.name}`}
      className="overflow-hidden rounded-2xl border border-vane-outline-variant text-vane-on-surface"
    >
      <div className="flex items-center justify-between gap-2 border-b border-vane-outline-variant bg-vane-surface-container-low px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="rounded-xl bg-vane-primary-tint p-2 text-vane-primary">
            <Plug2 size={16} aria-hidden="true" />
          </span>
          <div className="min-w-0 break-words">
            <p className="text-sm font-medium">{modelProvider.name}</p>
            <p className="text-xs text-vane-on-surface-muted">Выбрано моделей: {modelCount}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center">
          <UpdateProvider fields={fields} modelProvider={modelProvider} setProviders={setProviders} />
          <DeleteProvider modelProvider={modelProvider} setProviders={setProviders} />
        </div>
      </div>
      <div className="divide-y divide-vane-outline-variant px-4">
        {(['chat', 'embedding'] as const).map(type => {
          const models = type === 'chat' ? modelProvider.chatModels : modelProvider.embeddingModels;
          const error = models.find(model => model.key === 'error');
          return (
            <div key={type} className="py-3">
              <div className="flex flex-wrap items-center justify-between gap-x-2">
                <h4 className="text-[13px] font-medium">
                  {type === 'chat' ? 'Чат-модели' : 'Embedding-модели'}
                </h4>
                {(!error || type === 'embedding') && (
                  <AddModel providerId={modelProvider.id} type={type} />
                )}
              </div>
              {error ? (
                <p className="flex items-center gap-2 py-2 text-xs text-vane-error">
                  <AlertCircle size={16} className="shrink-0" />{error.name}
                </p>
              ) : models.length === 0 ? (
                <p className="text-xs text-vane-on-surface-muted">Модели не выбраны</p>
              ) : (
                <div className="flex flex-wrap gap-2 pt-1">
                  {models.map(model => (
                    <span
                      key={model.key}
                      className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-xl bg-vane-surface-container-low py-1 pl-3 pr-1.5 text-xs"
                    >
                      <span className="min-w-0 break-words">{model.name}</span>
                      <button
                        type="button"
                        aria-label={`Убрать ${model.name}`}
                        onClick={() => handleModelDelete(type, model.key)}
                        className="shrink-0 rounded-full p-1 text-vane-on-surface-muted hover:bg-vane-surface-container hover:text-vane-error"
                      >
                        <X size={13} aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default ModelProvider;
