import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react';
import { File, LoaderCircle, Paperclip, Plus, Trash } from 'lucide-react';
import { useRef, useState } from 'react';
import { useChat } from '@/lib/hooks/useChat';
import { AnimatePresence } from 'motion/react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';

const AttachSmall = () => {
  const { files, setFiles, setFileIds, fileIds } = useChat();
  const [loading, setLoading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = e.target.files;
    if (!selectedFiles?.length) return;

    setLoading(true);

    try {
      const data = new FormData();
      for (let i = 0; i < selectedFiles.length; i++) {
        data.append('files', selectedFiles[i]);
      }

      const embeddingModelProvider = localStorage.getItem(
        'embeddingModelProviderId',
      );
      const embeddingModel = localStorage.getItem('embeddingModelKey');

      if (!embeddingModelProvider || !embeddingModel) {
        throw new Error('Выберите модель эмбеддингов в настройках перед загрузкой.');
      }

      data.append('embedding_model_provider_id', embeddingModelProvider);
      data.append('embedding_model_key', embeddingModel);

      const res = await fetch('/api/uploads', {
        method: 'POST',
        body: data,
      });

      const resData = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(resData.message || 'Не удалось загрузить файл.');
      }
      if (!Array.isArray(resData.files)) {
        throw new Error('Некорректный ответ сервера при загрузке файла.');
      }

      setFiles([...files, ...resData.files]);
      setFileIds([
        ...fileIds,
        ...resData.files.map((file: any) => file.fileId),
      ]);
    } catch (err: any) {
      toast(err?.message || 'Не удалось загрузить файл.');
    } finally {
      setLoading(false);
      e.target.value = '';
    }
  };

  const hiddenInput = (
    <input
      type="file"
      onChange={handleChange}
      ref={fileInputRef}
      accept=".pdf,.docx,.txt"
      multiple
      hidden
    />
  );

  if (loading) {
    return (
      <div
        className="inline-flex items-center justify-center w-8 h-8 rounded-full text-vane-secondary shrink-0"
        aria-label="Загрузка файла"
      >
        <LoaderCircle size={17} className="animate-spin" aria-hidden="true" />
      </div>
    );
  }

  if (files.length > 0) {
    return (
      <Popover className="relative shrink-0">
        {({ open }) => (
          <>
            <PopoverButton
              type="button"
              aria-label={`Прикреплённые файлы (${files.length})`}
              className="inline-flex items-center justify-center w-8 h-8 rounded-full text-vane-secondary hover:bg-vane-surface-container transition-colors duration-state-change"
            >
              <File size={17} aria-hidden="true" />
            </PopoverButton>
            <AnimatePresence>
              {open && (
                <PopoverPanel
                  anchor={{ to: 'top start', gap: 8, padding: 12 }}
                  className="z-50 w-[min(300px,calc(100vw-24px))] focus:outline-none"
                  static
                >
                  <motion.div
                    initial={{ opacity: 0, scale: 0.96, y: 4 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.96, y: 4 }}
                    transition={{ duration: 0.14, ease: 'easeOut' }}
                    className="bg-vane-surface-container-lowest border rounded-2xl border-vane-outline-variant w-full max-h-[240px] overflow-y-auto flex flex-col shadow-omnibox dark:shadow-omnibox-dark"
                  >
                    <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-vane-outline-variant">
                      <h4 className="text-vane-on-surface font-medium text-[13px]">
                        Файлы ({files.length})
                      </h4>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="inline-flex items-center gap-1 text-vane-secondary hover:opacity-80 text-[12px] font-medium"
                        >
                          {hiddenInput}
                          <Plus size={14} aria-hidden="true" />
                          <span>Добавить</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setFiles([]);
                            setFileIds([]);
                          }}
                          className="inline-flex items-center gap-1 text-vane-on-surface-muted hover:text-vane-error text-[12px]"
                        >
                          <Trash size={13} aria-hidden="true" />
                          <span>Очистить</span>
                        </button>
                      </div>
                    </div>
                    <div className="flex flex-col p-1.5">
                      {files.map((file) => (
                        <div
                          key={file.fileId}
                          className="flex items-center gap-2.5 w-full p-2 rounded-xl min-w-0"
                        >
                          <div className="bg-vane-surface-container flex items-center justify-center w-8 h-8 rounded-lg shrink-0">
                            <File size={14} className="text-vane-secondary" aria-hidden="true" />
                          </div>
                          <span
                            className="text-vane-on-surface text-[12px] truncate flex-1 min-w-0"
                            title={file.fileName}
                          >
                            {file.fileName}
                          </span>
                        </div>
                      ))}
                    </div>
                  </motion.div>
                </PopoverPanel>
              )}
            </AnimatePresence>
          </>
        )}
      </Popover>
    );
  }

  return (
    <button
      type="button"
      aria-label="Прикрепить файл"
      title="Прикрепить файл"
      onClick={() => fileInputRef.current?.click()}
      className="inline-flex items-center justify-center w-8 h-8 rounded-full text-vane-on-surface-muted hover:bg-vane-surface-container hover:text-vane-on-surface transition-colors duration-state-change shrink-0"
    >
      {hiddenInput}
      <Paperclip size={16} aria-hidden="true" />
    </button>
  );
};

export default AttachSmall;
