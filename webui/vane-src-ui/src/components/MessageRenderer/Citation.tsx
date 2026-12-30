import { useState } from 'react';
import { Dialog, DialogPanel, DialogTitle } from '@headlessui/react';
import type { Chunk } from '@/lib/types';

const Citation = ({
  href,
  children,
  source,
}: {
  source?: Chunk;
  href: string;
  children: React.ReactNode;
}) => {
  const [open, setOpen] = useState(false);
  if (source && href?.startsWith('file_id://')) {
    const {fileName,page,excerpt} = source.metadata;
    return (
      <>
        <button type="button" className="ml-1 text-xs text-vane-secondary underline" onClick={()=>setOpen(true)}>
          [{children}]{page ? ' · с. '+page : ''}
        </button>
        <Dialog open={open} onClose={setOpen} className="relative z-50">
          <div className="fixed inset-0 flex items-center justify-center bg-black/40 p-4">
            <DialogPanel className="max-h-[80vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-vane-surface-container-lowest p-5">
              <DialogTitle className="font-semibold">{fileName || 'Файл'}{page ? ' · с. '+page : ''}</DialogTitle>
              <p className="my-4 whitespace-pre-wrap break-words">{excerpt || source.content}</p>
              <button type="button" className="text-vane-secondary" onClick={()=>setOpen(false)}>Закрыть</button>
            </DialogPanel>
          </div>
        </Dialog>
      </>
    );
  }
  const isSafe =
    typeof href === 'string' &&
    (/^(https?:\/\/|file_id:\/\/|\/)/i.test(href.trim()) || href.startsWith('#'));

  if (!isSafe) {
    return (
      <span className="inline-flex items-center font-mono text-[11px] leading-none bg-vane-surface-container text-vane-on-surface-muted px-1.5 py-0.5 rounded-md ml-1 align-middle">
        {children}
      </span>
    );
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center font-mono text-[11px] font-medium leading-none bg-vane-secondary-container text-vane-on-secondary-container hover:bg-vane-secondary hover:text-vane-on-secondary px-1.5 py-0.5 rounded-md ml-1 no-underline align-middle transition-colors duration-state-change"
    >
      {children}
    </a>
  );
};

export default Citation;
