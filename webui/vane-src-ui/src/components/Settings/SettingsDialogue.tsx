import { Dialog, DialogPanel } from '@headlessui/react';
import {
  ArrowLeft,
  BrainCog,
  ChevronLeft,
  ExternalLink,
  Search,
  Sliders,
  ToggleRight,
} from 'lucide-react';
import Preferences from './Sections/Preferences';
import { motion } from 'framer-motion';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import Loader from '../ui/Loader';
import { cn } from '@/lib/utils';
import Models from './Sections/Models/Section';
import SearchSection from './Sections/Search';
import Select from '@/components/ui/Select';
import Personalization from './Sections/Personalization';

const sections = [
  {
    key: 'preferences',
    name: 'Общие',
    description: 'Настройка темы, единиц измерения и виджетов.',
    icon: Sliders,
    component: Preferences,
    dataAdd: 'preferences',
  },
  {
    key: 'personalization',
    name: 'Персонализация',
    description: 'Стиль и системные инструкции для модели.',
    icon: ToggleRight,
    component: Personalization,
    dataAdd: 'personalization',
  },
  {
    key: 'models',
    name: 'Модели',
    description: 'Подключение провайдеров и выбор моделей.',
    icon: BrainCog,
    component: Models,
    dataAdd: 'modelProviders',
  },
  {
    key: 'search',
    name: 'Поиск',
    description: 'Параметры поисковых движков.',
    icon: Search,
    component: SearchSection,
    dataAdd: 'search',
  },
];

const SettingsDialogue = ({
  isOpen,
  setIsOpen,
}: {
  isOpen: boolean;
  setIsOpen: (active: boolean) => void;
}) => {
  const [isLoading, setIsLoading] = useState(true);
  const [config, setConfig] = useState<any>(null);
  const [activeSection, setActiveSection] = useState<string>(sections[0].key);
  const [selectedSection, setSelectedSection] = useState(sections[0]);

  useEffect(() => {
    setSelectedSection(sections.find((s) => s.key === activeSection)!);
  }, [activeSection]);

  useEffect(() => {
    if (isOpen) {
      const fetchConfig = async () => {
        try {
          const res = await fetch('/api/config', {
            method: 'GET',
            headers: {
              'Content-Type': 'application/json',
            },
          });

          const data = await res.json();
          setConfig(data);
        } catch (error) {
          console.error('Error fetching config:', error);
          toast.error('Не удалось загрузить настройки.');
        } finally {
          setIsLoading(false);
        }
      };

      fetchConfig();
    }
  }, [isOpen]);

  return (
    <Dialog
      open={isOpen}
      onClose={() => setIsOpen(false)}
      className="relative z-50"
    >
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.12 }}
        className="fixed inset-0 flex w-screen items-center justify-center p-3 sm:p-4 bg-black/35 backdrop-blur-sm h-screen"
      >
        <DialogPanel className="border border-vane-outline-variant bg-vane-surface-container-lowest rounded-[24px] shadow-omnibox dark:shadow-omnibox-dark h-[calc(100vh-1.5rem)] w-full md:h-[calc(100vh-3.5rem)] md:w-[calc(100vw-3.5rem)] lg:h-[calc(100vh-6rem)] lg:w-[min(980px,calc(100vw-6rem))] overflow-hidden flex flex-col">
          {isLoading ? (
            <div className="flex items-center justify-center h-full w-full">
              <Loader />
            </div>
          ) : (
            <div className="flex flex-1 inset-0 h-full overflow-hidden">
              <div className="hidden lg:flex flex-col justify-between w-[240px] border-r border-vane-outline-variant bg-vane-surface-container-low h-full px-3 pt-4 overflow-y-auto shrink-0">
                <div className="flex flex-col">
                  <button
                    type="button"
                    aria-label="Закрыть настройки"
                    onClick={() => setIsOpen(false)}
                    className="group flex flex-row items-center gap-1.5 hover:bg-vane-surface-container p-2 rounded-xl text-vane-on-surface-muted hover:text-vane-on-surface transition-colors duration-state-change"
                  >
                    <ChevronLeft size={18} aria-hidden="true" />
                    <span className="text-[13px] font-medium">Назад</span>
                  </button>

                  <div className="flex flex-col items-start gap-1 mt-6">
                    {sections.map((section) => {
                      const active = activeSection === section.key;
                      return (
                        <button
                          key={section.dataAdd}
                          type="button"
                          onClick={() => setActiveSection(section.key)}
                          className={cn(
                            'flex flex-row items-center gap-2.5 px-3 py-2 rounded-xl w-full text-[13px] font-medium transition-colors duration-state-change text-left',
                            active
                              ? 'bg-vane-primary-tint text-vane-on-primary-tint'
                              : 'text-vane-on-surface-muted hover:bg-vane-surface-container hover:text-vane-on-surface',
                          )}
                        >
                          <section.icon
                            size={16}
                            aria-hidden="true"
                            className={cn(active && 'text-vane-primary')}
                          />
                          <span>{section.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="flex flex-col gap-1 py-4 px-3 text-[12px] text-vane-on-surface-muted">
                  <p className="tabular-nums">
                    Версия: {process.env.NEXT_PUBLIC_VERSION}
                  </p>
                  <a
                    href="https://github.com/FinwiseMeln/Nexora"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 hover:text-vane-on-surface transition-colors duration-state-change"
                  >
                    <span>GitHub</span>
                    <ExternalLink size={12} aria-hidden="true" />
                  </a>
                </div>
              </div>
              <div className="w-full flex flex-col overflow-hidden min-w-0">
                <div className="flex flex-row lg:hidden w-full items-center gap-3 px-4 py-3 border-b border-vane-outline-variant bg-vane-surface-container-low flex-shrink-0">
                  <button
                    type="button"
                    aria-label="Закрыть настройки"
                    onClick={() => setIsOpen(false)}
                    className="inline-flex items-center justify-center w-9 h-9 rounded-full hover:bg-vane-surface-container text-vane-on-surface shrink-0"
                  >
                    <ArrowLeft size={18} aria-hidden="true" />
                  </button>
                  <div className="flex-1 min-w-0">
                    <Select
                      aria-label="Раздел настроек"
                      options={sections.map((section) => ({
                        value: section.key,
                        label: section.name,
                      }))}
                      value={activeSection}
                      onChange={(e) => setActiveSection(e.target.value)}
                      className="!text-xs"
                    />
                  </div>
                </div>
                {selectedSection.component && config?.fields && (
                  <div className="flex flex-1 flex-col overflow-hidden min-w-0">
                    <div className="border-b border-vane-outline-variant px-6 py-5 flex-shrink-0">
                      <h4 className="font-headline font-semibold text-vane-on-surface text-[18px] leading-6">
                        {selectedSection.name}
                      </h4>
                      <p className="text-[13px] text-vane-on-surface-muted mt-0.5">
                        {selectedSection.description}
                      </p>
                    </div>
                    <div className="flex-1 overflow-y-auto">
                      <selectedSection.component
                        fields={config.fields[selectedSection.dataAdd]}
                        values={config.values[selectedSection.dataAdd]}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </DialogPanel>
      </motion.div>
    </Dialog>
  );
};

export default SettingsDialogue;
