import { clearModelChoice, refreshModelProviders } from '@/lib/hooks/useModelProviders';
import ModelDialog from './ModelDialog';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { ConfigModelProvider } from '@/lib/config/types';
import { toast } from 'sonner';

const DeleteProvider = ({
  modelProvider,
  setProviders,
}: {
  modelProvider: ConfigModelProvider;
  setProviders: React.Dispatch<React.SetStateAction<ConfigModelProvider[]>>;
}) => {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await fetch(`/api/providers/${modelProvider.id}`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      if (!res.ok) {
        throw new Error('Failed to delete provider');
      }

      setProviders((prev) => {
        return prev.filter((p) => p.id !== modelProvider.id);
      });

      clearModelChoice(modelProvider.id, 'chat');
      clearModelChoice(modelProvider.id, 'embedding');
      await refreshModelProviders();
      toast.success('Подключение удалено.');
    } catch (error) {
      console.error('Error deleting provider:', error);
      toast.error('Не удалось удалить подключение.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Удалить подключение"
        className="inline-flex h-8 w-8 items-center justify-center rounded-full text-vane-on-surface-muted transition-colors duration-state-change hover:bg-vane-surface-container hover:text-vane-error"
      >
        <Trash2 size={16} aria-hidden="true" />
      </button>
      <ModelDialog
        open={open}
        title="Удалить подключение"
        busy={loading}
        onClose={() => setOpen(false)}
        onSubmit={handleDelete}
        submitLabel={loading ? 'Удаление…' : 'Удалить'}
      >
        <p className="break-words text-vane-on-surface-muted">
          Удалить подключение «{modelProvider.name}» и все связанные с ним модели?
          Отменить это действие нельзя.
        </p>
      </ModelDialog>
    </>
  );
};

export default DeleteProvider;
