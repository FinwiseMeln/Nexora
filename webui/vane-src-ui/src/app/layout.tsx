export const dynamic = 'force-dynamic';

import type { Metadata } from 'next';
import './globals.css';
import { cn } from '@/lib/utils';
import Sidebar from '@/components/Sidebar';
import { Toaster } from 'sonner';
import ThemeProvider from '@/components/theme/Provider';
import configManager from '@/lib/config';
import SetupWizard from '@/components/Setup/SetupWizard';
import { ChatProvider } from '@/lib/hooks/useChat';

export const metadata: Metadata = {
  title: 'Vane — Поиск и исследования',
  description:
    'Интеллектуальная поисковая система Vane с проверкой источников.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const setupComplete = configManager.isSetupComplete();
  const configSections = configManager.getUIConfigSections();

  return (
    <html className="h-full" lang="ru" suppressHydrationWarning>
      <body
        className={cn(
          'h-full font-body antialiased bg-vane-surface text-vane-on-surface',
        )}
      >
        <ThemeProvider>
          {setupComplete ? (
            <ChatProvider>
              <Sidebar>{children}</Sidebar>
              <Toaster
                toastOptions={{
                  unstyled: true,
                  classNames: {
                    toast:
                      'bg-vane-surface-container-lowest text-vane-on-surface border border-vane-outline-variant shadow-omnibox dark:shadow-omnibox-dark rounded-xl px-4 py-3 text-sm flex flex-row items-center space-x-2',
                  },
                }}
              />
            </ChatProvider>
          ) : (
            <SetupWizard configSections={configSections} />
          )}
        </ThemeProvider>
      </body>
    </html>
  );
}
