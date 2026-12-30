'use client';

import Navbar from './Navbar';
import Chat from './Chat';
import EmptyChat from './EmptyChat';
import NextError from 'next/error';
import { useChat } from '@/lib/hooks/useChat';
import Loader from './ui/Loader';
import SettingsButton from './Settings/SettingsButton';

export interface BaseMessage {
  chatId: string;
  messageId: string;
  createdAt: Date;
}

export interface Message extends BaseMessage {
  backendId: string;
  query: string;
  responseBlocks: Block[];
  status: 'answering' | 'completed' | 'partial' | 'stopped' | 'error';
}

import { Block } from '@/lib/types';

export interface File {
  fileName: string;
  fileExtension: string;
  fileId: string;
}

export interface Widget {
  widgetType: string;
  params: Record<string, any>;
}

const ChatWindow = () => {
  const { hasError, notFound, messages, isReady, chatModelProvider, embeddingModelProvider } = useChat();

  if (hasError) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[calc(100vh-8rem)] px-4 text-center">
        <div className="rounded-2xl bg-vane-surface-container-low border border-vane-outline-variant p-6 max-w-md">
          <p className="text-vane-on-surface text-[15px] font-medium">
            {!chatModelProvider.key || !embeddingModelProvider.key ? 'Выберите модели для продолжения' : 'Не удалось получить настройки'}
          </p>
          <p className="text-vane-on-surface-muted text-[13px] mt-1">
            Откройте настройки → Модели и выберите чат-модель и embedding-модель. Если модель удалена, укажите замену.
          </p>
          <div className="mt-4 flex justify-center gap-4">
            <SettingsButton />
            <button type="button" onClick={() => window.location.reload()}>Повторить</button>
          </div>
        </div>
      </div>
    );
  }

  return isReady ? (
    notFound ? (
      <NextError statusCode={404} />
    ) : (
      <div className="w-full min-w-0">
        {messages.length > 0 ? (
          <>
            <Navbar />
            <Chat />
          </>
        ) : (
          <EmptyChat />
        )}
      </div>
    )
  ) : (
    <div className="flex items-center justify-center min-h-[calc(100vh-8rem)] w-full">
      <Loader />
    </div>
  );
};

export default ChatWindow;
