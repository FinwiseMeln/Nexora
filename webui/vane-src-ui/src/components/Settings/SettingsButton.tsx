import { Settings } from 'lucide-react';
import { useState } from 'react';
import SettingsDialogue from './SettingsDialogue';
import { AnimatePresence } from 'framer-motion';

const SettingsButton = () => {
  const [isOpen, setIsOpen] = useState<boolean>(false);

  return (
    <>
      <button
        type="button"
        aria-label="Настройки приложения"
        onClick={() => setIsOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-full bg-vane-surface-container-low text-vane-on-surface-muted border border-vane-outline-variant px-3.5 py-1.5 text-[12px] font-medium hover:bg-vane-surface-container hover:text-vane-on-surface active:scale-95 transition-colors duration-state-change shrink-0"
      >
        <Settings size={15} aria-hidden="true" />
        <span className="hidden lg:inline">Настройки</span>
      </button>
      <AnimatePresence>
        {isOpen && <SettingsDialogue isOpen={isOpen} setIsOpen={setIsOpen} />}
      </AnimatePresence>
    </>
  );
};

export default SettingsButton;
