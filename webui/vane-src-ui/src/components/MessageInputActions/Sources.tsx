import { useChat } from '@/lib/hooks/useChat';
import { cn } from '@/lib/utils';
import {
  Popover,
  PopoverButton,
  PopoverPanel,
  Switch,
} from '@headlessui/react';
import {
  GlobeIcon,
  GraduationCapIcon,
  NetworkIcon,
} from '@phosphor-icons/react';
import { AnimatePresence, motion } from 'motion/react';

const sourcesList = [
  {
    name: 'Веб',
    key: 'web',
    icon: <GlobeIcon className="h-[15px] w-[15px] shrink-0" aria-hidden="true" />,
  },
  {
    name: 'Наука',
    key: 'academic',
    icon: (
      <GraduationCapIcon
        className="h-[15px] w-[15px] shrink-0"
        aria-hidden="true"
      />
    ),
  },
  {
    name: 'Соцсети',
    key: 'discussions',
    icon: (
      <NetworkIcon className="h-[15px] w-[15px] shrink-0" aria-hidden="true" />
    ),
  },
];

const Sources = ({
  variant = 'popover',
}: {
  variant?: 'chips' | 'popover';
}) => {
  const { sources, setSources } = useChat();

  const toggleSource = (key: string) => {
    if (!sources.includes(key)) {
      setSources([...sources, key]);
    } else {
      setSources(sources.filter((s) => s !== key));
    }
  };

  if (variant === 'chips') {
    return (
      <div
        className="flex flex-wrap items-center gap-1"
        role="group"
        aria-label="Источники поиска"
      >
        {sourcesList.map((source) => {
          const active = sources.includes(source.key);
          return (
            <button
              key={source.key}
              type="button"
              aria-pressed={active}
              onClick={() => toggleSource(source.key)}
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2 py-1.5 text-[12px] font-medium border transition-colors duration-state-change whitespace-nowrap',
                active
                  ? 'bg-vane-secondary-container text-vane-on-secondary-container border-vane-secondary'
                  : 'bg-vane-surface-container-low text-vane-on-surface-muted border-vane-outline-variant hover:bg-vane-surface-container hover:text-vane-on-surface',
              )}
            >
              {source.icon}
              <span>{source.name}</span>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <Popover className="relative">
      {({ open }) => (
        <>
          <PopoverButton
            type="button"
            aria-label="Источники поиска"
            className="flex items-center justify-center hover:bg-vane-surface-container p-2 rounded-full text-vane-on-surface-muted active:scale-95 transition-colors duration-state-change hover:text-vane-on-surface"
          >
            <GlobeIcon className="h-[18px] w-auto" aria-hidden="true" />
          </PopoverButton>
          <AnimatePresence>
            {open && (
              <PopoverPanel
                static
                className="absolute z-30 mt-2 w-56 max-w-[calc(100vw-2rem)] right-0"
              >
                <motion.div
                  initial={{ opacity: 0, scale: 0.96, y: -4 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96, y: -4 }}
                  transition={{ duration: 0.14, ease: 'easeOut' }}
                  className="origin-top-right flex flex-col bg-vane-surface-container-lowest border rounded-2xl border-vane-outline-variant w-full p-1.5 shadow-omnibox dark:shadow-omnibox-dark"
                >
                  {sourcesList.map((source) => {
                    const active = sources.includes(source.key);
                    return (
                      <button
                        type="button"
                        key={source.key}
                        aria-pressed={active}
                        onClick={() => toggleSource(source.key)}
                        className="flex flex-row items-center justify-between hover:bg-vane-surface-container-low rounded-xl py-2.5 px-2.5 transition-colors duration-state-change text-left"
                      >
                        <div className="flex flex-row items-center gap-2 text-vane-on-surface">
                          {source.icon}
                          <span className="text-[12px] font-medium">
                            {source.name}
                          </span>
                        </div>
                        <Switch
                          as="span"
                          checked={active}
                          className="group relative flex h-4 w-7 shrink-0 rounded-full bg-vane-outline-variant p-0.5 duration-200 ease-in-out transition-colors data-[checked]:bg-vane-secondary"
                        >
                          <span
                            aria-hidden="true"
                            className="pointer-events-none inline-block size-3 translate-x-[1px] group-data-[checked]:translate-x-3 rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out"
                          />
                        </Switch>
                      </button>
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

export default Sources;
