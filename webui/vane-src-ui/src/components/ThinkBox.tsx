'use client';

import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, BrainCircuit } from 'lucide-react';

interface ThinkBoxProps {
  content: string;
  thinkingEnded: boolean;
}

const ThinkBox = ({ content, thinkingEnded }: ThinkBoxProps) => {
  const [isExpanded, setIsExpanded] = useState(!thinkingEnded);

  useEffect(() => {
    setIsExpanded(!thinkingEnded);
  }, [thinkingEnded]);

  return (
    <div className="my-4 bg-vane-surface-container-low rounded-2xl border border-vane-outline-variant overflow-hidden">
      <button
        type="button"
        aria-expanded={isExpanded}
        onClick={() => setIsExpanded((v) => !v)}
        className="w-full flex items-center justify-between px-4 py-2.5 text-vane-on-surface hover:bg-vane-surface-container transition-colors duration-state-change"
      >
        <div className="flex items-center gap-2">
          <BrainCircuit
            size={17}
            className="text-vane-secondary shrink-0"
            aria-hidden="true"
          />
          <span className="font-medium text-[13px]">Ход рассуждений</span>
        </div>
        {isExpanded ? (
          <ChevronUp size={16} className="text-vane-on-surface-muted" aria-hidden="true" />
        ) : (
          <ChevronDown size={16} className="text-vane-on-surface-muted" aria-hidden="true" />
        )}
      </button>

      {isExpanded && (
        <div className="px-4 py-3 text-vane-on-surface-muted text-[13px] leading-relaxed border-t border-vane-outline-variant bg-vane-surface-container-lowest whitespace-pre-wrap break-words">
          {content}
        </div>
      )}
    </div>
  );
};

export default ThinkBox;
