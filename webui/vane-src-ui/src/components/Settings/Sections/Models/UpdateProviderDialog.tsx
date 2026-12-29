import { refreshModelProviders } from '@/lib/hooks/useModelProviders';
import ModelDialog, { fieldClass } from './ModelDialog';
import { Pencil } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  ConfigModelProvider,
  StringUIConfigField,
  UIConfigField,
} from '@/lib/config/types';
import { toast } from 'sonner';

const UpdateProvider = ({
  modelProvider,
  fields,
  setProviders,
}: {
  fields: UIConfigField[];
  modelProvider: ConfigModelProvider;
  setProviders: React.Dispatch<React.SetStateAction<ConfigModelProvider[]>>;
}) => {
  const [open, setOpen] = useState(false);
  const [config, setConfig] = useState<Record<string, any>>({});
  const [name, setName] = useState(modelProvider.name);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const config: Record<string, any> = {
      name: modelProvider.name,
    };

    fields.forEach((field) => {
      config[field.key] =
        modelProvider.config?.[field.key] ?? field.default ?? '';
    });

    setConfig(config);
  }, [fields]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await fetch(`/api/providers/${modelProvider.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: name,
          config: config,
        }),
      });

      if (!res.ok) {
        throw new Error('Failed to update provider');
      }

      const data: ConfigModelProvider = (await res.json()).provider;

      setProviders((prev) => {
        return prev.map((p) => {
          if (p.id === modelProvider.id) {
            return data;
          }

          return p;
        });
      });

      await refreshModelProviders();
      toast.success('Подключение обновлено.');
    } catch (error) {
      console.error('Error updating provider:', error);
      toast.error('Не удалось обновить подключение.');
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
        aria-label="Изменить подключение"
        className="inline-flex h-8 w-8 items-center justify-center rounded-full text-vane-on-surface-muted transition-colors duration-state-change hover:bg-vane-surface-container hover:text-vane-on-surface"
      >
        <Pencil size={16} aria-hidden="true" />
      </button>
      <ModelDialog
        open={open}
        title="Изменить подключение"
        busy={loading}
        onClose={() => setOpen(false)}
        onSubmit={handleSubmit}
        submitLabel={loading ? 'Сохранение…' : 'Сохранить'}
      >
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
        {fields.map((field: UIConfigField) => (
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

export default UpdateProvider;
