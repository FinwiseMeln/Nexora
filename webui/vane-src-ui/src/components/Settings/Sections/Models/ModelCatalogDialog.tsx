'use client';

import { HardDrive, Loader2, Plus, Search } from 'lucide-react';
import Select from '@/components/ui/Select';
import ModelDialog, { fieldClass, selectClass, textButton } from './ModelDialog';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import type { MinimalProvider, Model } from '@/lib/models/types';
import { clearModelChoice, MODELS_CHANGED, refreshModelProviders, saveModelChoice } from '@/lib/hooks/useModelProviders';
import { LOCAL_EMBEDDING_KEY } from '@/lib/models/selection';
import { useChat } from '@/lib/hooks/useChat';
import ModelSelect from './ModelSelect';

export default function ModelCatalogDialog({ providerId, type }: {
  providerId: string;
  type: 'chat' | 'embedding';
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [models, setModels] = useState<Model[]>([]);
  const [keys, setKeys] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [manual, setManual] = useState(false);
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const [providerName, setProviderName] = useState('');
  const [availableProviders, setAvailableProviders] = useState<MinimalProvider[]>([]);
  const [choicesLoading, setChoicesLoading] = useState(false);
  const [choicesError, setChoicesError] = useState('');
  const [choosingLocal, setChoosingLocal] = useState(false);
  const { setEmbeddingModelProvider } = useChat();
  const busy = saving || choosingLocal;
  const endpoint = '/api/providers/' + providerId + '/models';

  useEffect(() => {
    if (!open || type !== 'embedding') return;
    const update = (event: Event) => setAvailableProviders((event as CustomEvent<MinimalProvider[]>).detail);
    window.addEventListener(MODELS_CHANGED, update);
    return () => window.removeEventListener(MODELS_CHANGED, update);
  }, [open, type]);

  async function show() {
    setOpen(true); setLoading(true); setError(''); setManual(false); setQuery('');
    setKeys([]); setName(''); setKey(''); setProviderName(''); setModels([]);
    setChoicesLoading(type === 'embedding'); setChoicesError(''); setAvailableProviders([]);
    // The application choice remains available even if this provider's catalog fails.
    await Promise.all([
      (async () => {
        try {
          const response = await fetch(endpoint);
          if (!response.ok) throw new Error('Каталог недоступен. Проверьте подключение и повторите.');
          const data = await response.json();
          setModels(data.catalog[type]); setKeys(data.selection[type]); setProviderName(data.name);
        } catch (error) { setError((error as Error).message); }
        finally { setLoading(false); }
      })(),
      (async () => {
        if (type !== 'embedding') return;
        try { setAvailableProviders(await refreshModelProviders()); }
        catch { setChoicesError('Не удалось получить модели приложения. Закройте каталог и откройте снова.'); }
        finally { setChoicesLoading(false); }
      })(),
    ]);
  }

  async function chooseLocal() {
    setChoosingLocal(true);
    try {
      const local = availableProviders.find(provider => provider.type === 'transformers');
      if (!local) throw new Error('Локальное подключение недоступно. Проверьте подключение Transformers в настройках.');
      if (!local.embeddingModels.some(model => model.key === LOCAL_EMBEDDING_KEY)) {
        const localEndpoint = '/api/providers/' + local.id + '/models';
        const response = await fetch(localEndpoint);
        if (!response.ok) throw new Error('Не удалось открыть каталог локальных моделей');
        const data = await response.json();
        const localKeys = [...new Set([...(data.selection.embedding as string[]), LOCAL_EMBEDDING_KEY])];
        const saved = await fetch(localEndpoint, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'embedding', keys: localKeys }) });
        if (!saved.ok) throw new Error('Не удалось включить локальную MiniLM');
      }
      const updated = await refreshModelProviders();
      if (!updated.some(provider => provider.id === local.id &&
        provider.embeddingModels.some(model => model.key === LOCAL_EMBEDDING_KEY))) {
        throw new Error('MiniLM недоступна. Проверьте подключение Transformers.');
      }
      if (providerId === local.id) {
        setKeys(current => [...new Set([...current, LOCAL_EMBEDDING_KEY])]);
      }
      saveModelChoice(local.id, 'embedding', LOCAL_EMBEDDING_KEY);
      setEmbeddingModelProvider({ providerId: local.id, key: LOCAL_EMBEDDING_KEY });
      toast.success('Выбрана локальная MiniLM L12 Q8.');
    } catch (error) { toast.error((error as Error).message); }
    finally { setChoosingLocal(false); }
  }

  async function save(selected = keys) {
    const response = await fetch(endpoint, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, keys: selected }) });
    if (!response.ok) throw new Error('Не удалось сохранить выбор моделей');
    const chosen = localStorage.getItem(type + 'ModelKey');
    if (chosen && !selected.includes(chosen)) clearModelChoice(providerId, type);
    await refreshModelProviders(); toast.success('Выбор моделей сохранён'); setOpen(false);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault(); setSaving(true);
    try {
      if (manual) {
        const response = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, name: name.trim(), key: key.trim() }) });
        if (!response.ok) throw new Error('Не удалось добавить модель');
        await save([...new Set([...keys, key.trim()])]);
      } else await save();
    } catch (error) { toast.error((error as Error).message); }
    finally { setSaving(false); }
  }

  const filtered = models.filter(model => (model.name + ' ' + model.key).toLowerCase().includes(query.toLowerCase()));
  const toggle = (modelKey: string) => setKeys(current => current.includes(modelKey) ? current.filter(item => item !== modelKey) : [...current, modelKey]);
  const embedding = type === 'embedding';
  const localAvailable = availableProviders.some(provider => provider.type === 'transformers');
  const listed = embedding ? models.filter(model => keys.includes(model.key)) : filtered;
  const canSave = !loading && (manual || (!error && models.length > 0));

  return (
    <>
      <button type="button" onClick={show} className={textButton}>
        <Plus size={14} aria-hidden="true" />Выбрать из каталога
      </button>
      <ModelDialog
        open={open}
        onClose={() => setOpen(false)}
        title={embedding ? 'Embedding-модели' : 'Выбор чат-моделей'}
        closeLabel="Закрыть каталог"
        busy={busy}
        onSubmit={submit}
        submitLabel={canSave ? (saving ? 'Сохранение…' : manual ? 'Добавить и сохранить' : 'Сохранить каталог') : undefined}
      >
        {embedding && (
          <div className="space-y-3 border-b border-vane-outline-variant pb-5">
            <div>
              <h3 className="text-sm font-medium">Модель приложения</h3>
              <p className="mt-1 text-vane-on-surface-muted">
                Этот выбор задаёт embedding-модель для поиска во всём приложении. Он не добавляет её в каталог текущего подключения.
              </p>
            </div>
            {choicesLoading ? (
              <p role="status">Получаем доступные модели приложения…</p>
            ) : choicesError ? (
              <p role="alert" className="text-vane-error">{choicesError}</p>
            ) : (
              <>
                <ModelSelect providers={availableProviders} type="embedding" inCatalog />
                {localAvailable ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-vane-surface-container-low px-3 py-2.5">
                    <div className="flex items-center gap-2 text-xs text-vane-on-surface-muted">
                      <HardDrive size={16} aria-hidden="true" />Локально через Transformers
                    </div>
                    <button type="button" onClick={chooseLocal} disabled={busy} className={textButton}>
                      {choosingLocal ? 'Выбираем MiniLM…' : 'Использовать MiniLM L12 Q8'}
                    </button>
                  </div>
                ) : (
                  <p className="text-vane-on-surface-muted">Для MiniLM нужно подключение Transformers.</p>
                )}
              </>
            )}
          </div>
        )}
        <section className="space-y-3">
          <div>
            <h3 className="break-words text-sm font-medium">
              Каталог подключения{providerName && ' «' + providerName + '»'}
            </h3>
            {!manual && !error && !loading && (
              <p className="mt-1 text-vane-on-surface-muted">
                {models.length > 0
                  ? 'Здесь выбираются только модели, которые предоставляет это подключение. После сохранения в списке останутся отмеченные модели.'
                  : embedding
                    ? 'У этого подключения нет embedding-моделей в каталоге. Если API их поддерживает, укажите идентификатор вручную.'
                    : 'Провайдер не предоставил каталог. Модель можно указать вручную.'}
              </p>
            )}
          </div>
          {loading ? (
            <p role="status" className="flex items-center gap-2 text-vane-on-surface-muted">
              <Loader2 size={16} className="animate-spin" />Получаем каталог…
            </p>
          ) : (
            <>
              {error && <p role="alert" className="text-vane-error">{error}</p>}
              {!manual && !error && models.length > 0 && (
                <>
                  <div className="relative">
                    <Search size={16} className="pointer-events-none absolute left-3 top-3 text-vane-on-surface-muted" aria-hidden="true" />
                    <input
                      className={fieldClass + ' pl-9'}
                      aria-label="Поиск по каталогу"
                      placeholder="Название или идентификатор модели"
                      value={query}
                      onChange={event => setQuery(event.target.value)}
                    />
                  </div>
                  {filtered.length === 0 ? (
                    <p role="status" className="text-vane-on-surface-muted">Модели не найдены</p>
                  ) : embedding && (
                    <Select
                      className={selectClass}
                      aria-label="Добавить embedding-модель из каталога"
                      value=""
                      onChange={event => {
                        const selectedKey = event.target.value;
                        if (selectedKey) setKeys(current => [...new Set([...current, selectedKey])]);
                      }}
                      options={[
                        { value: '', label: 'Выберите embedding-модель…', disabled: true },
                        ...filtered.map(model => ({
                          value: model.key,
                          label: model.name + (keys.includes(model.key) ? ' — выбрана' : ''),
                          disabled: keys.includes(model.key),
                        })),
                      ]}
                    />
                  )}
                  {listed.length > 0 && (
                    <div className="max-h-72 space-y-1 overflow-y-auto">
                      {listed.map(model => (
                        <label key={model.key} className="flex cursor-pointer items-start gap-3 rounded-xl p-3 transition-colors duration-state-change hover:bg-vane-surface-container-low has-[:checked]:bg-vane-primary-tint has-[:checked]:text-vane-on-primary-tint">
                          <input type="checkbox" checked={keys.includes(model.key)} onChange={() => toggle(model.key)} className="mt-0.5 h-4 w-4 shrink-0 accent-vane-primary" />
                          <span className="min-w-0 break-words">
                            <span className="block font-medium">{model.name}</span>
                            <span className="block break-all text-xs text-vane-on-surface-muted">{model.key}</span>
                          </span>
                        </label>
                      ))}
                    </div>
                  )}
                </>
              )}
              <button type="button" onClick={() => setManual(value => !value)} className={textButton}>
                {!manual && <Plus size={14} aria-hidden="true" />}
                {manual ? 'Вернуться к каталогу' : 'Указать вручную'}
              </button>
              {manual && (
                <div className="space-y-3">
                  <label className="block space-y-1.5">
                    <span>Название модели</span>
                    <input className={fieldClass} required value={name} onChange={event => setName(event.target.value)} placeholder={embedding ? 'Моя embedding-модель' : 'Моя чат-модель'} />
                  </label>
                  <label className="block space-y-1.5">
                    <span>Идентификатор у провайдера</span>
                    <input className={fieldClass} required value={key} onChange={event => setKey(event.target.value)} placeholder="model-id" />
                  </label>
                </div>
              )}
            </>
          )}
        </section>
      </ModelDialog>
    </>
  );
}
