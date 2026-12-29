import { RefreshCw } from 'lucide-react';

const Rewrite = ({
  rewrite,
  messageId,
}: {
  rewrite: (messageId: string) => void;
  messageId: string;
}) => {
  return (
    <button
      type="button"
      aria-label="Перегенерировать"
      onClick={() => rewrite(messageId)}
      className="inline-flex items-center gap-1.5 rounded-full bg-vane-surface-container-low border border-vane-outline-variant hover:bg-vane-surface-container px-3 py-1.5 text-[12px] font-medium text-vane-on-surface-muted hover:text-vane-on-surface transition-colors duration-state-change"
    >
      <RefreshCw size={14} className="shrink-0" aria-hidden="true" />
      <span>Перегенерировать</span>
    </button>
  );
};

export default Rewrite;
