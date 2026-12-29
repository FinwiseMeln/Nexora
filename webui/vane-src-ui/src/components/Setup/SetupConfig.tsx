import {
  ConfigModelProvider,
  UIConfigField,
  UIConfigSections,
} from '@/lib/config/types';
import { motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import AddProvider from '../Settings/Sections/Models/AddProviderDialog';
import ModelProvider from '../Settings/Sections/Models/ModelProvider';
import { primaryButton } from '@/components/Settings/Sections/Models/ModelDialog';
import ModelSelect from '@/components/Settings/Sections/Models/ModelSelect';
import { useModelProviders } from '@/lib/hooks/useModelProviders';

const SetupConfig = ({
  configSections,
  setupState,
  setSetupState,
}: {
  configSections: UIConfigSections;
  setupState: number;
  setSetupState: (state: number) => void;
}) => {
  const [providers, setProviders] = useModelProviders();
  const [isLoading, setIsLoading] = useState(true);
  const [isFinishing, setIsFinishing] = useState(false);

  useEffect(() => {
    const fetchProviders = async () => {
      try {
        setIsLoading(true);
        const res = await fetch('/api/config');
        if (!res.ok) throw new Error('Failed to fetch providers');

        const data = await res.json();
        setProviders(data.values.modelProviders || []);
      } catch (error) {
        console.error('Error fetching providers:', error);
        toast.error('Failed to load providers');
      } finally {
        setIsLoading(false);
      }
    };

    if (setupState === 2) {
      fetchProviders();
    }
  }, [setupState]);

  const handleFinish = async () => {
    if (!['chat', 'embedding'].every(kind => providers.some(provider =>
      provider.id === localStorage.getItem(`${kind}ModelProviderId`) &&
      (kind === 'chat' ? provider.chatModels : provider.embeddingModels).some(model => model.key === localStorage.getItem(`${kind}ModelKey`))))) {
      toast.error('Сначала выберите чат-модель и embedding-модель.');
      return;
    }
    try {
      setIsFinishing(true);
      const res = await fetch('/api/config/setup-complete', {
        method: 'POST',
      });

      if (!res.ok) throw new Error('Failed to complete setup');

      window.location.reload();
    } catch (error) {
      console.error('Error completing setup:', error);
      toast.error('Failed to complete setup');
      setIsFinishing(false);
    }
  };

  const visibleProviders = providers.filter(
    (p) => p.type !== 'transformers',
  );
  const hasProviders =
    visibleProviders.some((p) => p.chatModels.some(model => model.key !== 'error'));

  return (
    <div className="w-[95vw] md:w-[80vw] lg:w-[65vw] mx-auto px-2 sm:px-4 md:px-6 flex flex-col space-y-6">
      {setupState === 2 && (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{
            opacity: 1,
            y: 0,
            transition: { duration: 0.5, delay: 0.1 },
          }}
          className="w-full h-[calc(95vh-80px)] rounded-[24px] border border-vane-outline-variant bg-vane-surface-container-lowest shadow-omnibox dark:shadow-omnibox-dark flex flex-col overflow-hidden"
        >
          <div className="flex-1 overflow-y-auto px-3 sm:px-4 md:px-6 py-4 md:py-6">
            <div className="flex flex-row justify-between items-center mb-4 md:mb-6 pb-3 md:pb-4 border-b border-light-200 dark:border-dark-200">
              <div>
                <p className="text-xs sm:text-sm font-medium text-vane-on-surface">
                  Подключение моделей
                </p>
                <p className="text-[10px] sm:text-xs text-vane-on-surface-muted mt-0.5">
                  Добавьте подключение и выберите чат-модели из каталога. Для кастомного API выберите OpenAI / совместимый API, задайте своё название и Base URL.
                </p>
              </div>
              <AddProvider
                modelProviders={configSections.modelProviders}
                setProviders={setProviders}
              />
            </div>

            <div className="space-y-3 md:space-y-4">
              {isLoading ? (
                <div className="flex items-center justify-center py-8 md:py-12">
                  <p className="text-xs sm:text-sm text-vane-on-surface-muted">
                    Получаем подключения…
                  </p>
                </div>
              ) : visibleProviders.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-8 md:py-12 text-center">
                  <p className="text-xs sm:text-sm font-medium text-black/70 dark:text-white/70">
                    Подключений пока нет
                  </p>
                  <p className="text-[10px] sm:text-xs text-vane-on-surface-muted mt-1">
                    Нажмите «Добавить подключение». Для локальной чат-модели выберите Ollama или LM Studio.
                  </p>
                </div>
              ) : (
                visibleProviders.map((provider) => (
                  <ModelProvider
                    key={`provider-${provider.id}`}
                    fields={
                      (configSections.modelProviders.find(
                        (f) => f.key === provider.type,
                      )?.fields ?? []) as UIConfigField[]
                    }
                    modelProvider={provider}
                    setProviders={setProviders}
                  />
                ))
              )}
            </div>
          </div>
        </motion.div>
      )}

      {setupState === 3 && (
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{
            opacity: 1,
            y: 0,
            transition: { duration: 0.5, delay: 0.1 },
          }}
          className="w-full h-[calc(95vh-80px)] rounded-[24px] border border-vane-outline-variant bg-vane-surface-container-lowest shadow-omnibox dark:shadow-omnibox-dark flex flex-col overflow-hidden"
        >
          <div className="flex-1 overflow-y-auto px-3 sm:px-4 md:px-6 py-4 md:py-6">
            <div className="flex flex-row justify-between items-center mb-4 md:mb-6 pb-3 md:pb-4 border-b border-light-200 dark:border-dark-200">
              <div>
                <p className="text-xs sm:text-sm font-medium text-vane-on-surface">
                  Выбор моделей
                </p>
                <p className="text-[10px] sm:text-xs text-vane-on-surface-muted mt-0.5">
                  Чат-модель отвечает на вопросы, embedding-модель помогает находить подходящие фрагменты текста. MiniLM L12 Q8 уже предусмотрена для локальной работы.
                </p>
              </div>
            </div>

            <div className="space-y-3 md:space-y-4">
              <ModelSelect providers={providers} type="chat" />
              <ModelSelect providers={providers} type="embedding" />
            </div>
          </div>
        </motion.div>
      )}

      <div className="flex items-center justify-between gap-3 pt-2">
        {setupState === 3 ? <button onClick={() => setSetupState(2)} className="flex items-center gap-2 text-sm"><ArrowLeft size={16} />К подключениям</button> : <p className="max-w-lg text-xs text-vane-on-surface-muted">Для поиска по смыслу предусмотрена локальная MiniLM L12 Q8. Выберите её в блоке «Модель для поиска по смыслу».</p>}
        {setupState === 2 && (
          <motion.button
            initial={{ opacity: 0, x: 10 }}
            animate={{
              opacity: 1,
              x: 0,
              transition: { duration: 0.5 },
            }}
            onClick={() => {
              setSetupState(3);
            }}
            disabled={!hasProviders || isLoading}
            className={primaryButton}
          >
            <span>Далее</span>
            <ArrowRight className="w-4 h-4 md:w-[18px] md:h-[18px]" />
          </motion.button>
        )}
        {setupState === 3 && (
          <motion.button
            initial={{ opacity: 0, x: 10 }}
            animate={{
              opacity: 1,
              x: 0,
              transition: { duration: 0.5 },
            }}
            onClick={handleFinish}
            disabled={!hasProviders || isLoading || isFinishing}
            className={primaryButton}
          >
            <span>{isFinishing ? 'Сохранение…' : 'Готово'}</span>
            <Check className="w-4 h-4 md:w-[18px] md:h-[18px]" />
          </motion.button>
        )}
      </div>
    </div>
  );
};

export default SetupConfig;
