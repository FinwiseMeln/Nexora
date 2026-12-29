'use client';

import { ChevronDown, Cpu, Loader2, Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react';
import { useEffect, useMemo, useState } from 'react';
import { MinimalProvider } from '@/lib/models/types';
import { useChat } from '@/lib/hooks/useChat';
import { AnimatePresence, motion } from 'motion/react';

const ModelSelector = ({
  variant = 'icon',
}: {
  variant?: 'pill' | 'icon';
}) => {
  const [providers, setProviders] = useState<MinimalProvider[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  const { setChatModelProvider, chatModelProvider } = useChat();

  useEffect(() => {
    const loadProviders = async () => {
      try {
        setIsLoading(true);
        const res = await fetch('/api/providers');

        if (!res.ok) {
          throw new Error('Failed to fetch providers');
        }

        const data: { providers: MinimalProvider[] } = await res.json();
        setProviders(data.providers);
      } catch (error) {
        console.error('Error loading providers:', error);
      } finally {
        setIsLoading(false);
      }
    };

    loadProviders();
  }, []);

  const orderedProviders = useMemo(() => {
    if (!chatModelProvider?.providerId) return providers;

    const currentProviderIndex = providers.findIndex(
      (p) => p.id === chatModelProvider.providerId,
    );

    if (currentProviderIndex === -1) {
      return providers;
    }

    const selectedProvider = providers[currentProviderIndex];
    const remainingProviders = providers.filter(
      (_, index) => index !== currentProviderIndex,
    );

    return [selectedProvider, ...remainingProviders];
  }, [providers, chatModelProvider]);

  const currentModelName = useMemo(() => {
    if (!chatModelProvider?.providerId || !chatModelProvider?.key) {
      return 'Выбор модели';
    }
    const provider = providers.find((p) => p.id === chatModelProvider.providerId);
    const model = provider?.chatModels.find(
      (m) => m.key === chatModelProvider.key,
    );
    return model?.name || chatModelProvider.key;
  }, [providers, chatModelProvider]);

  const handleModelSelect = (providerId: string, modelKey: string) => {
    setChatModelProvider({ providerId, key: modelKey });
    localStorage.setItem('chatModelProviderId', providerId);
    localStorage.setItem('chatModelKey', modelKey);
  };

  const filteredProviders = orderedProviders
    .map((provider) => ({
      ...provider,
      chatModels: provider.chatModels.filter(
        (model) =>
          model.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
          provider.name.toLowerCase().includes(searchQuery.toLowerCase()),
      ),
    }))
    .filter((provider) => provider.chatModels.length > 0);

  return (
    <Popover className="relative min-w-0 max-w-full">
      {({ open }) => (
        <>
          <PopoverButton
            type="button"
            aria-label={`Модель: ${currentModelName}`}
            title={currentModelName}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full transition-colors duration-state-change active:scale-95 min-w-0 max-w-full',
              variant === 'pill'
                ? 'bg-vane-surface-container-low text-vane-on-surface border border-vane-outline-variant px-2 py-1.5 hover:bg-vane-surface-container'
                : 'hover:bg-vane-surface-container p-2 text-vane-on-surface-muted hover:text-vane-on-surface',
            )}
          >
            <Cpu
              size={15}
              aria-hidden="true"
              className="text-vane-secondary shrink-0"
            />
            {variant === 'pill' && (
              <>
                <span className="text-[12px] font-medium truncate max-w-[125px] sm:max-w-[140px]">
                  {currentModelName}
                </span>
                <ChevronDown
                  size={14}
                  aria-hidden="true"
                  className={cn(
                    'text-vane-on-surface-muted transition-transform duration-state-change shrink-0',
                    open && 'rotate-180',
                  )}
                />
              </>
            )}
          </PopoverButton>
          <AnimatePresence>
            {open && (
              <PopoverPanel
                anchor={{ to: 'bottom end', gap: 8, padding: 12 }}
                className="z-50 w-[min(300px,calc(100vw-24px))] focus:outline-none"
                static
              >
                <motion.div
                  initial={{ opacity: 0, scale: 0.96, y: -4 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96, y: -4 }}
                  transition={{ duration: 0.14, ease: 'easeOut' }}
                  className="bg-vane-surface-container-lowest max-h-[320px] border rounded-2xl border-vane-outline-variant w-full flex flex-col shadow-omnibox dark:shadow-omnibox-dark overflow-hidden"
                >
                  <div className="p-2 border-b border-vane-outline-variant">
                    <div className="relative">
                      <Search
                        size={15}
                        aria-hidden="true"
                        className="absolute left-3 top-1/2 -translate-y-1/2 text-vane-on-surface-muted"
                      />
                      <input
                        type="text"
                        placeholder="Поиск модели..."
                        aria-label="Поиск модели"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="w-full pl-8 pr-3 py-2 bg-vane-surface-container-low rounded-xl text-[12px] text-vane-on-surface placeholder:text-vane-on-surface-muted border border-transparent focus:border-vane-outline transition-colors duration-state-change"
                      />
                    </div>
                  </div>

                  <div className="max-h-[260px] overflow-y-auto">
                    {isLoading ? (
                      <div className="flex items-center justify-center py-10">
                        <Loader2
                          className="animate-spin text-vane-on-surface-muted"
                          size={20}
                          aria-label="Загрузка моделей"
                        />
                      </div>
                    ) : filteredProviders.length === 0 ? (
                      <div className="text-center py-10 px-4 text-vane-on-surface-muted text-[13px]">
                        {searchQuery
                          ? 'Модели не найдены'
                          : 'Чат-модели не настроены'}
                      </div>
                    ) : (
                      <div className="flex flex-col">
                        {filteredProviders.map((provider, providerIndex) => (
                          <div key={provider.id}>
                            <div className="px-3.5 py-2 sticky top-0 bg-vane-surface-container-lowest border-b border-vane-outline-variant/60">
                              <p className="text-[11px] font-medium text-vane-on-surface-muted uppercase tracking-wider truncate">
                                {provider.name}
                              </p>
                            </div>

                            <div className="flex flex-col px-1.5 py-1.5 gap-0.5">
                              {provider.chatModels.map((model) => {
                                const selected =
                                  chatModelProvider?.providerId ===
                                    provider.id &&
                                  chatModelProvider?.key === model.key;
                                return (
                                  <PopoverButton
                                    key={model.key}
                                    type="button"
                                    onClick={() =>
                                      handleModelSelect(provider.id, model.key)
                                    }
                                    className={cn(
                                      'px-2.5 py-2 flex items-center gap-2.5 text-left transition-colors duration-state-change rounded-xl min-w-0',
                                      selected
                                        ? 'bg-vane-secondary-container/70 text-vane-on-secondary-container'
                                        : 'hover:bg-vane-surface-container-low text-vane-on-surface',
                                    )}
                                  >
                                    <Cpu
                                      size={14}
                                      aria-hidden="true"
                                      className={cn(
                                        'shrink-0',
                                        selected
                                          ? 'text-vane-secondary'
                                          : 'text-vane-on-surface-muted',
                                      )}
                                    />
                                    <span
                                      className={cn(
                                        'text-[12px] truncate flex-1 min-w-0',
                                        selected && 'font-medium',
                                      )}
                                      title={model.name}
                                    >
                                      {model.name}
                                    </span>
                                  </PopoverButton>
                                );
                              })}
                            </div>

                            {providerIndex < filteredProviders.length - 1 && (
                              <div className="h-px bg-vane-outline-variant" />
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </motion.div>
              </PopoverPanel>
            )}
          </AnimatePresence>
        </>
      )}
    </Popover>
  );
};

export default ModelSelector;
