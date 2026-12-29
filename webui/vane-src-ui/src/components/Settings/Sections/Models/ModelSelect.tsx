'use client';

import type { MinimalProvider } from '@/lib/models/types';
import { useChat } from '@/lib/hooks/useChat';
import { MODEL_CHOICE_CHANGED, refreshModelProviders, saveModelChoice } from '@/lib/hooks/useModelProviders';
import { resolveModelChoice } from '@/lib/models/modelChoice';
import { LOCAL_EMBEDDING_KEY } from '@/lib/models/selection';
import { useEffect, useState } from 'react';
import Select from '@/components/ui/Select';
import { selectClass, secondaryButton } from './ModelDialog';
import { toast } from 'sonner';

export default function ModelSelect({ providers, type, inCatalog = false }: {
  providers: MinimalProvider[];
  type: 'chat' | 'embedding';
  inCatalog?: boolean;
}) {
  const [value, setValue] = useState('');
  const [checking, setChecking] = useState(false);
  const [checkedValue, setCheckedValue] = useState('');
  const { setChatModelProvider, setEmbeddingModelProvider } = useChat();
  const field = type === 'chat' ? 'chatModels' : 'embeddingModels';
  const options = providers.flatMap(provider => provider[field].filter(model => model.key !== 'error').map(model => ({ provider, model, value: `${provider.id}/${model.key}` })));
  const selected = options.find(option => option.value === value);
  const local = selected?.provider.type === 'transformers';

  useEffect(() => {
    const choice = resolveModelChoice(providers, type, localStorage);
    setValue(choice.key ? `${choice.providerId}/${choice.key}` : '');

    // A choice event can precede the render with the updated catalog. Reading
    // the new key here must never remove it using the previous provider list.
    const sync = () => {
      const id = localStorage.getItem(type + 'ModelProviderId');
      const key = localStorage.getItem(type + 'ModelKey');
      setValue(id && key ? `${id}/${key}` : '');
    };
    window.addEventListener(MODEL_CHOICE_CHANGED, sync);
    window.addEventListener('storage', sync);
    return () => { window.removeEventListener(MODEL_CHOICE_CHANGED, sync); window.removeEventListener('storage', sync); };
  }, [providers, type]);

  const choose = (newValue: string) => {
    const option = options.find(item => item.value === newValue);
    if (!option) return;
    setValue(newValue);
    const choice = { providerId: option.provider.id, key: option.model.key };
    saveModelChoice(choice.providerId, type, choice.key);
    (type === 'chat' ? setChatModelProvider : setEmbeddingModelProvider)(choice);
  };

  const prepare = async () => {
    if (!selected || checking) return;
    const requestedValue = selected.value;
    setCheckedValue('');
    setChecking(true);
    try {
      const response = await fetch('/api/models/local/prepare', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ providerId: selected.provider.id, key: selected.model.key }) });
      if (!response.ok) throw new Error('Не удалось загрузить или проверить модель. Проверьте интернет и свободное место.');
      setCheckedValue(requestedValue);
      await refreshModelProviders();
      toast.success('Локальная модель проверена');
    } catch (error) { toast.error((error as Error).message); }
    finally { setChecking(false); }
  };

  const label = type === 'chat' ? 'Чат-модель' : 'Embedding-модель';
  const placeholder = 'Выберите модель…';

  return (
    <section className={inCatalog ? 'space-y-2' : 'space-y-2 rounded-2xl border border-vane-outline-variant p-4'}>
      <div>
        <h3 className="text-sm font-medium text-vane-on-surface">
          {inCatalog ? 'Модель для поиска по смыслу' : label}
        </h3>
        <p className="mt-1 text-[13px] leading-5 text-vane-on-surface-muted">
          {inCatalog ? 'Выбор сразу применяется во всём приложении.'
            : type === 'chat' ? 'Эта модель составляет ответы на ваши вопросы.'
            : 'Для поиска по смыслу рекомендуем локальную MiniLM L12 Q8. Ключ API не нужен.'}
        </p>
        {inCatalog && (
          <p className="mt-1 text-xs text-vane-on-surface-muted">
            Каталог подключения ниже от этого выбора не меняется.
          </p>
        )}
      </div>
      {options.length > 0 ? (
        <Select
          aria-label={label}
          value={value}
          onChange={event => choose(event.target.value)}
          disabled={checking}
          className={selectClass}
          options={[
            { value: '', label: placeholder, disabled: true },
            ...options.map(({ provider, model, value }) => ({
              value,
              label: provider.type === 'transformers' && model.key === LOCAL_EMBEDDING_KEY
                ? 'MiniLM L12 Q8 · локальная'
                : `${provider.name} — ${model.name}`,
            })),
          ]}
        />
      ) : !inCatalog && (
        <p className="text-[13px] text-vane-on-surface-muted">
          Выберите модели в каталоге подключения.
        </p>
      )}
      {!value && options.length > 0 && (
        <p role="status" className="text-xs text-vane-warning">
          Выберите модель, чтобы продолжить.
        </p>
      )}
      {type === 'embedding' && local && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <p role="status" className="min-w-[9rem] flex-1 text-xs leading-5 text-vane-on-surface-muted">
            {checking ? 'Загрузка и проверка…'
              : checkedValue === value ? 'Проверена: тестовый embedding получен.'
              : selected?.model.downloadStatus === 'downloaded' ? 'Файлы модели загружены.'
              : 'Модель загрузится при проверке или первом поиске.'}
          </p>
          <button type="button" onClick={prepare} disabled={checking} className={secondaryButton}>
            {checking ? 'Проверяем…' : selected?.model.downloadStatus === 'downloaded' ? 'Проверить модель' : 'Загрузить и проверить'}
          </button>
        </div>
      )}
      {type === 'embedding' && selected && !local && (
        <p className="text-xs leading-5 text-vane-on-surface-muted">
          Текст будет отправлен в {selected.provider.name} через API. Стоимость зависит от вашего тарифа.
        </p>
      )}
    </section>
  );
}
