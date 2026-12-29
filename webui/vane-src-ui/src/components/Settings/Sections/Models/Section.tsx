import { Plug2 } from 'lucide-react';
import AddProvider from './AddProviderDialog';
import {
  ConfigModelProvider,
  ModelProviderUISection,
  UIConfigField,
} from '@/lib/config/types';
import ModelProvider from './ModelProvider';
import ModelSelect from './ModelSelect';
import { useModelProviders } from '@/lib/hooks/useModelProviders';

const Models = ({
  fields,
  values,
}: {
  fields: ModelProviderUISection[];
  values: ConfigModelProvider[];
}) => {
  const [providers, setProviders] = useModelProviders(values);

  return (
    <div className="flex-1 space-y-6 overflow-y-auto py-6">
      <div className="flex flex-col px-4 sm:px-6 gap-y-4">
        <h3 className="text-[13px] font-medium text-vane-on-surface-muted">
          Выбор моделей
        </h3>
        <ModelSelect
          providers={providers.filter((p) =>
            p.chatModels.some((m) => m.key != 'error'),
          )}
          type="chat"
        />
        <ModelSelect
          providers={providers.filter((p) =>
            p.embeddingModels.some((m) => m.key != 'error'),
          )}
          type="embedding"
        />
      </div>
      <div className="border-t border-vane-outline-variant" />
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6">
        <p className="text-[13px] font-medium text-vane-on-surface-muted">
          Подключения и каталоги моделей
        </p>
        <AddProvider modelProviders={fields} setProviders={setProviders} />
      </div>
      <div className="flex flex-col px-4 sm:px-6 gap-y-4">
        {providers.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-2xl bg-vane-surface-container-low px-4 py-8 text-center text-[13px] text-vane-on-surface-muted">
            <Plug2 className="text-vane-primary" aria-hidden="true" />
            Добавьте подключение, чтобы выбрать модели.
          </div>
        ) : (
          providers.map((provider) => (
            <ModelProvider
              key={`provider-${provider.id}`}
              fields={
                (fields.find((f) => f.key === provider.type)?.fields ??
                  []) as UIConfigField[]
              }
              modelProvider={provider}
              setProviders={setProviders}
            />
          ))
        )}
      </div>
    </div>
  );
};

export default Models;
