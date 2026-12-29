'use client';

import { Check, Copy } from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import { useTheme } from 'next-themes';
import SyntaxHighlighter from 'react-syntax-highlighter';
import darkTheme from './CodeBlockDarkTheme';
import lightTheme from './CodeBlockLightTheme';

const SyntaxHighlighterComponent =
  SyntaxHighlighter as unknown as React.ComponentType<any>;

const CodeBlock = ({
  language,
  children,
}: {
  language: string;
  children: React.ReactNode;
}) => {
  const { resolvedTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const syntaxTheme = useMemo(() => {
    if (!mounted) return lightTheme;
    return resolvedTheme === 'dark' ? darkTheme : lightTheme;
  }, [mounted, resolvedTheme]);

  const codeText = String(children ?? '');

  return (
    <div className="my-4 rounded-2xl border border-vane-outline-variant bg-vane-surface-container-lowest overflow-hidden max-w-full min-w-0">
      <div className="flex items-center justify-between gap-2 px-3.5 py-2 bg-vane-surface-container-low border-b border-vane-outline-variant">
        <span className="font-mono text-[11px] font-medium text-vane-on-surface-muted uppercase tracking-wider truncate">
          {language || 'code'}
        </span>
        <button
          type="button"
          aria-label={copied ? 'Код скопирован' : 'Копировать код'}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(codeText);
              setCopied(true);
              setTimeout(() => setCopied(false), 1800);
            } catch {
              setCopied(false);
            }
          }}
          className="inline-flex items-center gap-1 rounded-full bg-vane-surface-container-lowest border border-vane-outline-variant px-2.5 py-1 text-[11px] font-medium text-vane-on-surface-muted hover:text-vane-on-surface hover:bg-vane-surface-container transition-colors duration-state-change shrink-0"
        >
          {copied ? (
            <>
              <Check size={12} className="text-vane-success" aria-hidden="true" />
              <span>Скопировано</span>
            </>
          ) : (
            <>
              <Copy size={12} aria-hidden="true" />
              <span>Копировать</span>
            </>
          )}
        </button>
      </div>
      <div className="overflow-x-auto max-w-full font-mono text-[13px]">
        <SyntaxHighlighterComponent
          language={language}
          style={syntaxTheme}
          showInlineLineNumbers
          customStyle={{
            margin: 0,
            padding: '0.875rem 1rem',
            background: 'transparent',
            fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
            fontSize: '13px',
            lineHeight: '1.55',
          }}
        >
          {codeText}
        </SyntaxHighlighterComponent>
      </div>
    </div>
  );
};

export default CodeBlock;
