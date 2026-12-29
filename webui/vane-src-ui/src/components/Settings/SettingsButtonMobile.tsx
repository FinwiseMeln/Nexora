import { Settings } from 'lucide-react';
import { useState } from 'react';
import SettingsDialogue from './SettingsDialogue';
import { AnimatePresence } from 'framer-motion';

const SettingsButtonMobile = () => {
  const [isOpen, setIsOpen] = useState<boolean>(false);

  return (
    <>
      <button
        type="button"
        aria-label="Настройки приложения"
        className="sm:hidden inline-flex items-center justify-center w-9 h-9 rounded-full bg-vane-surface-container-low text-vane-on-surface-muted border border-vane-outline-variant hover:bg-vane-surface-container hover:text-vane-on-surface transition-colors duration-state-change"
        onClick={() => setIsOpen(true)}
      >
        <Settings size={16} aria-hidden="true" />
      </button>
      <AnimatePresence>
        {isOpen && <SettingsDialogue isOpen={isOpen} setIsOpen={setIsOpen} />}
      </AnimatePresence>
    </>
  );
};

export default SettingsButtonMobile;
