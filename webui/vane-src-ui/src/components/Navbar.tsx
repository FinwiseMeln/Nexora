'use client';

import { Clock, Share, FileText, FileDown } from 'lucide-react';
import { useEffect, useState, Fragment } from 'react';
import { formatTimeDifferenceRu } from '@/lib/utils';
import DeleteChat from './DeleteChat';
import {
  Popover,
  PopoverButton,
  PopoverPanel,
  Transition,
} from '@headlessui/react';
import jsPDF from 'jspdf';
import { useChat, Section } from '@/lib/hooks/useChat';
import { SourceBlock } from '@/lib/types';

const downloadFile = (filename: string, content: string, type: string) => {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 0);
};

const exportAsMarkdown = (sections: Section[], title: string) => {
  const date = new Date(
    sections[0].message.createdAt || Date.now(),
  ).toLocaleString('ru-RU');
  let md = `# ${title}\n\n*Экспорт: ${date}*\n\n---\n`;

  sections.forEach((section) => {
    md += `\n---\n**Пользователь**\n*${new Date(section.message.createdAt).toLocaleString('ru-RU')}*\n\n> ${section.message.query.replace(/\n/g, '\n> ')}\n`;
    if (section.message.responseBlocks.length > 0) {
      md += `\n---\n**Vane**\n\n${section.message.responseBlocks
        .filter((b) => b.type === 'text')
        .map((block) => block.data)
        .join('\n')}\n`;
    }
    const sourceResponseBlock = section.message.responseBlocks.find(
      (block) => block.type === 'source',
    ) as SourceBlock | undefined;

    if (sourceResponseBlock?.data?.length) {
      md += `\n**Источники:**\n`;
      sourceResponseBlock.data.forEach((src: any, i: number) => {
        const url = src.metadata?.url || '';
        md += `- [${i + 1}] [${url}](${url})\n`;
      });
    }
  });
  downloadFile(`${title || 'chat'}.md`, md, 'text/markdown');
};

const exportAsPDF = (sections: Section[], title: string) => {
  const doc = new jsPDF();
  const date = new Date(
    sections[0]?.message?.createdAt || Date.now(),
  ).toLocaleString();
  let y = 15;
  const pageHeight = doc.internal.pageSize.height;
  doc.setFontSize(18);
  doc.text(`Chat Export: ${title}`, 10, y);
  y += 8;
  doc.setFontSize(11);
  doc.setTextColor(100);
  doc.text(`Exported on: ${date}`, 10, y);
  y += 8;
  doc.setDrawColor(200);
  doc.line(10, y, 200, y);
  y += 6;
  doc.setTextColor(30);

  sections.forEach((section) => {
    if (y > pageHeight - 30) {
      doc.addPage();
      y = 15;
    }
    doc.setFont('helvetica', 'bold');
    doc.text('User', 10, y);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(120);
    doc.text(`${new Date(section.message.createdAt).toLocaleString()}`, 40, y);
    y += 6;
    doc.setTextColor(30);
    doc.setFontSize(12);
    const userLines = doc.splitTextToSize(section.message.query, 180);
    for (let i = 0; i < userLines.length; i++) {
      if (y > pageHeight - 20) {
        doc.addPage();
        y = 15;
      }
      doc.text(userLines[i], 12, y);
      y += 6;
    }
    y += 6;
    doc.line(10, y, 200, y);
    y += 4;
    if (section.message.responseBlocks.length > 0) {
      const assistantLines = doc.splitTextToSize(
        section.parsedTextBlocks.join('\n'),
        180,
      );
      for (let i = 0; i < assistantLines.length; i++) {
        if (y > pageHeight - 20) {
          doc.addPage();
          y = 15;
        }
        doc.text(assistantLines[i], 12, y);
        y += 6;
      }
      const sourceResponseBlock = section.message.responseBlocks.find(
        (block) => block.type === 'source',
      ) as SourceBlock | undefined;
      if (sourceResponseBlock?.data?.length) {
        y += 4;
        doc.setFontSize(11);
        doc.text('Citations:', 12, y);
        y += 5;
        sourceResponseBlock.data.forEach((src: any, i: number) => {
          const url = src.metadata?.url || '';
          if (y > pageHeight - 15) {
            doc.addPage();
            y = 15;
          }
          doc.text(`- [${i + 1}] ${url}`, 15, y);
          y += 5;
        });
      }
    }
    y += 6;
  });
  doc.save(`${title || 'chat'}.pdf`);
};

const Navbar = () => {
  const [title, setTitle] = useState<string>('');
  const [timeAgo, setTimeAgo] = useState<string>('');
  const { sections, chatId } = useChat();

  useEffect(() => {
    if (sections.length > 0 && sections[0].message) {
      const rawQuery = sections[0].message.query || 'Новый разговор';
      setTitle(
        rawQuery.length > 60 ? `${rawQuery.substring(0, 60).trim()}…` : rawQuery,
      );
      setTimeAgo(formatTimeDifferenceRu(new Date(), sections[0].message.createdAt));
    }
  }, [sections]);

  useEffect(() => {
    const intervalId = setInterval(() => {
      if (sections.length > 0 && sections[0].message) {
        setTimeAgo(
          formatTimeDifferenceRu(new Date(), sections[0].message.createdAt),
        );
      }
    }, 30000);
    return () => clearInterval(intervalId);
  }, [sections]);

  return (
    <div className="sticky top-16 z-30 -mx-4 sm:-mx-6 px-4 sm:px-6 py-2.5 bg-vane-surface/95 backdrop-blur-sm border-b border-vane-outline-variant">
      <div className="flex items-center justify-between gap-3 min-w-0">
        <div className="flex items-center gap-2 text-vane-on-surface-muted min-w-0 shrink-0">
          <Clock size={14} aria-hidden="true" className="shrink-0" />
          <span className="text-[12px] tabular-nums whitespace-nowrap">
            {timeAgo || 'только что'}
          </span>
        </div>

        <p
          className="flex-1 min-w-0 text-center text-[13px] font-medium text-vane-on-surface truncate"
          title={title}
        >
          {title || 'Новый разговор'}
        </p>

        <div className="flex items-center gap-1 shrink-0">
          <Popover className="relative">
            <PopoverButton
              type="button"
              aria-label="Экспорт чата"
              title="Экспорт чата"
              className="inline-flex items-center justify-center w-8 h-8 rounded-full text-vane-on-surface-muted hover:bg-vane-surface-container hover:text-vane-on-surface transition-colors duration-state-change"
            >
              <Share size={15} aria-hidden="true" />
            </PopoverButton>
            <Transition
              as={Fragment}
              enter="transition ease-out duration-150"
              enterFrom="opacity-0 translate-y-1"
              enterTo="opacity-100 translate-y-0"
              leave="transition ease-in duration-100"
              leaveFrom="opacity-100 translate-y-0"
              leaveTo="opacity-0 translate-y-1"
            >
              <PopoverPanel
                anchor={{ to: 'bottom end', gap: 8, padding: 12 }}
                className="z-50 w-56 rounded-2xl bg-vane-surface-container-lowest border border-vane-outline-variant shadow-omnibox dark:shadow-omnibox-dark p-2 focus:outline-none"
              >
                <p className="px-2.5 py-1 text-[11px] font-medium text-vane-on-surface-muted uppercase tracking-wider">
                  Экспорт чата
                </p>
                <button
                  type="button"
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 text-left rounded-xl hover:bg-vane-surface-container-low transition-colors duration-state-change"
                  onClick={() => exportAsMarkdown(sections, title || 'chat')}
                >
                  <FileText size={16} className="text-vane-secondary shrink-0" aria-hidden="true" />
                  <div>
                    <p className="text-[13px] font-medium text-vane-on-surface">Markdown</p>
                    <p className="text-[11px] text-vane-on-surface-muted">Формат .md</p>
                  </div>
                </button>
                <button
                  type="button"
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 text-left rounded-xl hover:bg-vane-surface-container-low transition-colors duration-state-change"
                  onClick={() => exportAsPDF(sections, title || 'chat')}
                >
                  <FileDown size={16} className="text-vane-secondary shrink-0" aria-hidden="true" />
                  <div>
                    <p className="text-[13px] font-medium text-vane-on-surface">PDF</p>
                    <p className="text-[11px] text-vane-on-surface-muted">Документ .pdf</p>
                  </div>
                </button>
              </PopoverPanel>
            </Transition>
          </Popover>

          {chatId && (
            <DeleteChat
              redirect
              chatId={chatId}
              chats={[]}
              setChats={() => {}}
            />
          )}
        </div>
      </div>
    </div>
  );
};

export default Navbar;
