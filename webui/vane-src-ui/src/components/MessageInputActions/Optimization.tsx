import { ChevronDown, Sliders, Sparkles, Zap } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react';
import { useChat } from '@/lib/hooks/useChat';
import { AnimatePresence, motion } from 'motion/react';

const OptimizationModes = [
  {
    key: 'speed',
    title: 'Скорость',
    description: 'Быстрый ответ по первым проверенным источникам.',
    icon: (
      <Zap
        size={15}
        className="text-vane-warning shrink-0"
        aria-hidden="true"
      />
    ),
  },
  {
    key: 'balanced',
    title: 'Баланс',
    description: 'Оптимальное сочетание скорости и глубины.',
    icon: (
      <Sliders
        size={15}
        className="text-vane-success shrink-0"
        aria-hidden="true"
      />
    ),
  },
  {
    key: 'quality',
    title: 'Качество',
    description: 'Глубокий многошаговый анализ и сверка деталей.',
    icon: (
      <Sparkles
        size={15}
        className="text-vane-secondary shrink-0"
        aria-hidden="true"
      />
    ),
  },
];

const Optimization = ({
  variant = 'pill',
}: {
  variant?: 'pill' | 'compact';
}) => {
  const { optimizationMode, setOptimizationMode } = useChat();
  const currentMode =
    OptimizationModes.find((mode) => mode.key === optimizationMode) ??
    OptimizationModes[1];

  return (
    <Popover className="relative shrink-0">
      {({ open }) => (
        <>
          <PopoverButton
            type="button"
            aria-label={`Режим поиска: ${currentMode.title}`}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full bg-vane-surface-container-low text-vane-on-surface border border-vane-outline-variant hover:bg-vane-surface-container active:scale-95 transition-colors duration-state-change focus-visible:outline focus-visible:outline-2 focus-visible:outline-vane-primary',
              variant === 'pill' ? 'px-2 py-1.5' : 'p-2',
            )}
          >
            {currentMode.icon}
            {variant === 'pill' && (
              <span className="text-[12px] font-medium whitespace-nowrap">
                {currentMode.title}
              </span>
            )}
            <ChevronDown
              size={14}
              aria-hidden="true"
              className={cn(
                'text-vane-on-surface-muted transition-transform duration-state-change shrink-0',
                open && 'rotate-180',
              )}
            />
          </PopoverButton>
          <AnimatePresence>
            {open && (
              <PopoverPanel
                className="absolute z-30 mt-2 w-64 max-w-[calc(100vw-2rem)] left-0"
                static
              >
                <motion.div
                  initial={{ opacity: 0, scale: 0.96, y: -4 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96, y: -4 }}
                  transition={{ duration: 0.14, ease: 'easeOut' }}
                  className="origin-top-left flex flex-col gap-1 bg-vane-surface-container-lowest border rounded-2xl border-vane-outline-variant shadow-omnibox dark:shadow-omnibox-dark p-2"
                >
                  {OptimizationModes.map((mode) => {
                    const active = optimizationMode === mode.key;
                    return (
                      <PopoverButton
                        key={mode.key}
                        type="button"
                        onClick={() => setOptimizationMode(mode.key)}
                        className={cn(
                          'p-2.5 rounded-xl flex items-start gap-2.5 text-left transition-colors duration-state-change',
                          active
                            ? 'bg-vane-surface-container text-vane-on-surface'
                            : 'hover:bg-vane-surface-container-low text-vane-on-surface',
                        )}
                      >
                        <div className="mt-0.5 shrink-0">{mode.icon}</div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[12px] font-medium text-vane-on-surface">
                              {mode.title}
                            </span>
                            {mode.key === 'quality' && (
                              <span className="bg-vane-secondary-container text-vane-on-secondary-container px-1.5 py-0.2 rounded-full text-[10px] font-medium">
                                Beta
                              </span>
                            )}
                          </div>
                          <p className="text-[12px] leading-4 text-vane-on-surface-muted mt-0.5">
                            {mode.description}
                          </p>
                        </div>
                      </PopoverButton>
                    );
                  })}
                </motion.div>
              </PopoverPanel>
            )}
          </AnimatePresence>
        </>
      )}
    </Popover>
  );
};

export default Optimization;
