import { refreshModelProviders } from '@/lib/hooks/useModelProviders';
import ModelDialog, { fieldClass, secondaryButton, selectClass } from './ModelDialog';
import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  ConfigModelProvider,
  ModelProviderUISection,
  StringUIConfigField,
  UIConfigField,
} from '@/lib/config/types';
import Select from '@/components/ui/Select';
import { toast } from 'sonner';

const AddProvider = ({
  modelProviders,
  setProviders,
}: {
  modelProviders: ModelProviderUISection[];
  setProviders: React.Dispatch<React.SetStateAction<ConfigModelProvider[]>>;
}) => {
  const [open, setOpen] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState<null | string>(
    modelProviders[0]?.key || null,
  );
  const [config, setConfig] = useState<Record<string, any>>({});
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);

  const providerConfigMap = useMemo(() => {
    const map: Record<string, { name: string; fields: UIConfigField[] }> = {};

    modelProviders.forEach((p) => {
      map[p.key] = {
        name: p.name,
        fields: p.fields,
      };
    });

    return map;
  }, [modelProviders]);

  const selectedProviderFields = useMemo(() => {
    if (!selectedProvider) return [];
    const providerFields = providerConfigMap[selectedProvider]?.fields || [];
    const config: Record<string, any> = {};

    providerFields.forEach((field) => {
      config[field.key] = field.default || '';
    });

    setConfig(config);

    return providerFields;
  }, [selectedProvider, providerConfigMap]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await fetch('/api/providers', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          type: selectedProvider,
          name: name,
          config: config,
        }),
      });

      if (!res.ok) {
        throw new Error('Failed to add provider');
      }

      const data: ConfigModelProvider = (await res.json()).provider;

      setProviders((prev) => [...prev, data]);

      await refreshModelProviders();
      toast.success('Подключение добавлено. Теперь выберите модели из каталога.');
    } catch (error) {
      console.error('Error adding provider:', error);
      toast.error('Не удалось добавить подключение.');
    } finally {
      setLoading(false);
      setOpen(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={secondaryButton}
      >
        <Plus size={16} aria-hidden="true" />Добавить подключение
      </button>
      <ModelDialog
        open={open}
        title="Добавить подключение"
        busy={loading}
        onClose={() => setOpen(false)}
        onSubmit={handleSubmit}
        submitLabel={loading ? 'Сохранение…' : 'Добавить подключение'}
      >
        <label className="block space-y-1.5">
          <span>Тип подключения</span>
          <Select
            className={selectClass}
            value={selectedProvider ?? ''}
            onChange={event => setSelectedProvider(event.target.value)}
            options={Object.entries(providerConfigMap).map(([key, provider]) => ({
              label: key === 'openai' ? 'OpenAI / совместимый API (кастомный)' : provider.name,
              value: key,
            }))}
          />
        </label>
        <label className="block space-y-1.5">
          <span>Название подключения*</span>
          <input
            value={name}
            onChange={event => setName(event.target.value)}
            className={fieldClass}
            placeholder="Например, мой провайдер"
            required
          />
        </label>
        {selectedProviderFields.map((field: UIConfigField) => (
          <label key={field.key} className="block space-y-1.5">
            <span>{field.name}{field.required && '*'}</span>
            <input
              value={config[field.key] ?? field.default ?? ''}
              onChange={event => setConfig(prev => ({ ...prev, [field.key]: event.target.value }))}
              className={fieldClass}
              placeholder={(field as StringUIConfigField).placeholder}
              type={field.type === 'password' ? 'password' : 'text'}
              required={field.required}
            />
          </label>
        ))}
      </ModelDialog>
    </>
  );
};

export default AddProvider;
