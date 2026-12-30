import { Check, Copy as CopyIcon } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Section } from '@/lib/hooks/useChat';
import { citationHref, normalizeCitationsForCopy, usedReferences } from '@/lib/formatCitations';
import { SourceBlock, TextBlock } from '@/lib/types';

const Copy = ({
  section,
  initialMessage,
}: {
  section: Section;
  initialMessage: string;
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const rawTextBlocks = section.message.responseBlocks
      .filter((b): b is TextBlock => b.type === 'text')
      .map((b) => b.data);
    const baseMessage =
      rawTextBlocks.length > 0 ? rawTextBlocks.join('\n\n') : initialMessage;
    const bodyText = normalizeCitationsForCopy(baseMessage);

    const sources = section.message.responseBlocks
      .filter((b): b is SourceBlock => b.type === 'source' && b.data.length > 0)
      .flatMap((b) => b.data);

    const used = usedReferences(bodyText);
    const citations = sources.flatMap((s,i)=>{
      if (!used.has(i+1)) return [];
      const {fileName,page,excerpt} = s.metadata;
      const label = fileName ? fileName + (page ? ' · с. '+page : '') : citationHref(s);
      return ['['+(i+1)+'] '+label+(fileName && excerpt ? '\n'+excerpt : '')];
    });
    const contentToCopy = bodyText + (citations.length ? '\n\nИсточники\n'+citations.join('\n') : '');

    try {
      await navigator.clipboard.writeText(contentToCopy);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error('Не удалось скопировать ответ в буфер обмена');
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={copied ? 'Скопировано' : 'Копировать'}
      className="inline-flex items-center gap-1.5 rounded-full bg-vane-surface-container-low border border-vane-outline-variant hover:bg-vane-surface-container px-3 py-1.5 text-[12px] font-medium text-vane-on-surface-muted hover:text-vane-on-surface transition-colors duration-state-change"
    >
      {copied ? (
        <>
          <Check size={14} className="text-vane-success shrink-0" aria-hidden="true" />
          <span>Скопировано</span>
        </>
      ) : (
        <>
          <CopyIcon size={14} className="shrink-0" aria-hidden="true" />
          <span>Копировать</span>
        </>
      )}
    </button>
  );
};

export default Copy;
