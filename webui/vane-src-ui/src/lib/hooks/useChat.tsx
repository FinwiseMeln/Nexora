'use client';

import { Message } from '@/components/ChatWindow';
import { Block } from '@/lib/types';
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import crypto from 'crypto';
import { useParams, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { getSuggestions } from '../actions';
import { MinimalProvider } from '../models/types';
import { applyPatch } from 'rfc6902';
import { Widget } from '@/components/ChatWindow';
import { formatSpeechText } from '@/lib/formatCitations';
import { MODELS_CHANGED, MODEL_CHOICE_CHANGED } from './useModelProviders';
import { resolveModelChoice } from '../models/modelChoice';

export type Section = {
  message: Message;
  widgets: Widget[];
  parsedTextBlocks: string[];
  speechMessage: string;
  thinkingEnded: boolean;
  suggestions?: string[];
};

type ChatContext = {
  messages: Message[];
  sections: Section[];
  chatHistory: [string, string][];
  files: File[];
  fileIds: string[];
  sources: string[];
  chatId: string | undefined;
  optimizationMode: string;
  isMessagesLoaded: boolean;
  loading: boolean;
  notFound: boolean;
  messageAppeared: boolean;
  isReady: boolean;
  hasError: boolean;
  chatModelProvider: ChatModelProvider;
  embeddingModelProvider: EmbeddingModelProvider;
  researchEnded: boolean;
  setResearchEnded: (ended: boolean) => void;
  setOptimizationMode: (mode: string) => void;
  setSources: (sources: string[]) => void;
  setFiles: (files: File[]) => void;
  setFileIds: (fileIds: string[]) => void;
  sendMessage: (
    message: string,
    messageId?: string,
    rewrite?: boolean,
  ) => Promise<void>;
  stopSearch: () => Promise<void>;
  rewrite: (messageId: string) => void;
  setChatModelProvider: (provider: ChatModelProvider) => void;
  setEmbeddingModelProvider: (provider: EmbeddingModelProvider) => void;
};

export interface File {
  fileName: string;
  fileExtension: string;
  fileId: string;
}

interface ChatModelProvider {
  key: string;
  providerId: string;
}

interface EmbeddingModelProvider {
  key: string;
  providerId: string;
}

function historyBefore(messages:Message[], before?:string): [string,string][] {
  const history:[string,string][] = [];
  for (const msg of messages) {
    if (msg.messageId === before) break;
    if (msg.status !== 'completed' || msg.responseBlocks.some(b=>b.id.startsWith('stopped-'))) continue;
    const answer = msg.responseBlocks.flatMap(block=>block.type==='text' ? [block.data] : []).join('\n');
    if (answer.trim()) history.push(['human',msg.query],['assistant',answer]);
  }
  return history;
}

const checkConfig = async (
  setChatModelProvider: (provider: ChatModelProvider) => void,
  setEmbeddingModelProvider: (provider: EmbeddingModelProvider) => void,
  setIsConfigReady: (ready: boolean) => void,
  setHasError: (hasError: boolean) => void,
  isCurrent: () => boolean,
  knownProviders?: MinimalProvider[],
) => {
  try {
    const providers = knownProviders ?? await (async () => {
      const response = await fetch('/api/providers');
      if (!response.ok) throw new Error('Не удалось получить список моделей');
      return (await response.json()).providers as MinimalProvider[];
    })();
    if (!isCurrent()) return;
    const chat = resolveModelChoice(providers, 'chat', localStorage);
    const embedding = resolveModelChoice(providers, 'embedding', localStorage);
    setChatModelProvider(chat);
    setEmbeddingModelProvider(embedding);
    const ready = !!(chat.key && embedding.key);
    setIsConfigReady(ready);
    setHasError(!ready);
  } catch (err: any) {
    if (!isCurrent()) return;
    console.error('An error occurred while checking the configuration:', err);
    toast.error(err.message);
    setIsConfigReady(false);
    setHasError(true);
  }
};

const loadMessages = async (
  chatId: string,
  setMessages: (messages: Message[]) => void,
  setIsMessagesLoaded: (loaded: boolean) => void,
  chatHistory: React.MutableRefObject<[string, string][]>,
  setSources: (sources: string[]) => void,
  setNotFound: (notFound: boolean) => void,
  setFiles: (files: File[]) => void,
  setFileIds: (fileIds: string[]) => void,
  setOptimizationMode: (mode: string) => void,
) => {
  const res = await fetch(`/api/chats/${chatId}`, {
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
    },
  });

  if (res.status === 404) {
    setNotFound(true);
    setIsMessagesLoaded(true);
    return;
  }

  const data = await res.json();

  const messages = data.messages as Message[];

  setMessages(messages);

  const history = historyBefore(messages);

  console.debug(new Date(), 'app:messages_loaded');

  if (messages.length > 0) {
    document.title = messages[0].query;
  }

  const snapshot = messages.at(-1)?.responseBlocks.find(block => block.type === 'request')?.data;
  if (snapshot) setOptimizationMode(snapshot.mode);
  const files = (snapshot?.files ?? data.chat.files).map((file: any) => {
    return {
      fileName: file.name,
      fileExtension: file.name.split('.').pop(),
      fileId: file.fileId,
    };
  });

  setFiles(files);
  setFileIds(files.map((file: File) => file.fileId));

  chatHistory.current = history;
  setSources(snapshot?.sources ?? data.chat.sources);
  setIsMessagesLoaded(true);
};

export const chatContext = createContext<ChatContext>({
  chatHistory: [],
  chatId: '',
  fileIds: [],
  files: [],
  sources: [],
  hasError: false,
  isMessagesLoaded: false,
  isReady: false,
  loading: false,
  messageAppeared: false,
  messages: [],
  sections: [],
  notFound: false,
  optimizationMode: '',
  chatModelProvider: { key: '', providerId: '' },
  embeddingModelProvider: { key: '', providerId: '' },
  researchEnded: false,
  rewrite: () => {},
  sendMessage: async () => {},
  stopSearch: async () => {},
  setFileIds: () => {},
  setFiles: () => {},
  setSources: () => {},
  setOptimizationMode: () => {},
  setChatModelProvider: () => {},
  setEmbeddingModelProvider: () => {},
  setResearchEnded: () => {},
});

export const ChatProvider = ({ children }: { children: React.ReactNode }) => {
  const params: { chatId: string } = useParams();

  const searchParams = useSearchParams();
  const initialMessage = searchParams.get('q');

  const [chatId, setChatId] = useState<string | undefined>(params.chatId);
  const [newChatCreated, setNewChatCreated] = useState(false);

  const [loading, setLoading] = useState(false);
  const [messageAppeared, setMessageAppeared] = useState(false);

  const [researchEnded, setResearchEnded] = useState(false);

  const chatHistory = useRef<[string, string][]>([]);
  const [messages, setMessages] = useState<Message[]>([]);

  const [files, setFiles] = useState<File[]>([]);
  const [fileIds, setFileIds] = useState<string[]>([]);

  const [sources, setSources] = useState<string[]>(['web']);
  const [optimizationMode, setOptimizationMode] = useState('speed');

  const [isMessagesLoaded, setIsMessagesLoaded] = useState(false);

  const [notFound, setNotFound] = useState(false);

  const [chatModelProvider, setChatModelProvider] = useState<ChatModelProvider>(
    {
      key: '',
      providerId: '',
    },
  );

  const [embeddingModelProvider, setEmbeddingModelProvider] =
    useState<EmbeddingModelProvider>({
      key: '',
      providerId: '',
    });

  const [isConfigReady, setIsConfigReady] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [isReady, setIsReady] = useState(false);

  const messagesRef = useRef<Message[]>([]);

  const sections = useMemo<Section[]>(() => {
    return messages.map((msg) => {
      const textBlocks: string[] = [];
      const speechBlocks: string[] = [];
      let thinkingEnded = false;
      let suggestions: string[] = [];

      const sourceBlocks = msg.responseBlocks.filter(
        (block): block is Block & { type: 'source' } => block.type === 'source',
      );
      const sources = sourceBlocks.flatMap((block) => block.data);

      const widgetBlocks = msg.responseBlocks
        .filter((b) => b.type === 'widget')
        .map((b) => b.data) as Widget[];

      msg.responseBlocks.forEach((block) => {
        if (block.type === 'text') {
          let processedText = block.data;

          if (processedText.includes('<think>')) {
            const openThinkTag = processedText.match(/<think>/g)?.length || 0;
            const closeThinkTag =
              processedText.match(/<\/think>/g)?.length || 0;

            if (openThinkTag && !closeThinkTag) {
              processedText += '</think> <a> </a>';
            }
          }

          if (block.data.includes('</think>')) {
            thinkingEnded = true;
          }

          const speechPart = formatSpeechText(block.data);
          if (speechPart) {
            speechBlocks.push(speechPart);
          }

          textBlocks.push(processedText);
        } else if (block.type === 'suggestion') {
          suggestions = block.data;
        }
      });

      return {
        message: msg,
        parsedTextBlocks: textBlocks,
        speechMessage: speechBlocks.join('\n\n'),
        thinkingEnded,
        suggestions,
        widgets: widgetBlocks,
      };
    });
  }, [messages]);

  const isReconnectingRef = useRef(false);
  const handledMessageEndRef = useRef<Set<string>>(new Set());

  const readVaneStream = async (
    request: Promise<Response>,
    handle: (data: any) => void,
  ) => {
    let pending = '';
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      const response = await request;
      if (!response.ok || !response.body) {
        throw new Error('Stream unavailable');
      }
      reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      for (;;) {
        const { value, done } = await reader.read();
        pending += decoder.decode(value, { stream: !done });
        const lines = pending.split('\n');
        pending = done ? '' : (lines.pop() ?? '');
        for (const line of lines) {
          if (!line.trim()) continue;
          const event = JSON.parse(line);
          handle(event);
          if (event.type === 'messageEnd' || event.type === 'error') {
            return;
          }
        }
        if (done) break;
      }
    } catch {
      // Fall through to unified error notification below.
    } finally {
      reader?.releaseLock();
    }
    handle({
      type: 'error',
      data: 'Vane прервал ответ. Обновите страницу. Если ответа нет, повторите вопрос.',
    });
  };

  const checkReconnect = async () => {
    if (isReconnectingRef.current) return;

    setIsReady(true);
    console.debug(new Date(), 'app:ready');

    if (messages.length > 0) {
      const lastMsg = messages[messages.length - 1];

      if (lastMsg.status === 'answering') {
        setLoading(true);
        setResearchEnded(false);
        setMessageAppeared(false);

        isReconnectingRef.current = true;

        try {
          await readVaneStream(
            fetch(`/api/reconnect/${lastMsg.backendId}`, {
              method: 'POST',
            }),
            getMessageHandler(lastMsg),
          );
        } finally {
          isReconnectingRef.current = false;
        }
      }
    }
  };

  useEffect(() => {
    let revision = 0;
    const update = (event?: Event) => {
      const current = ++revision;
      checkConfig(setChatModelProvider, setEmbeddingModelProvider, setIsConfigReady, setHasError,
        () => current === revision,
        event?.type === MODELS_CHANGED ? (event as CustomEvent<MinimalProvider[]>).detail : undefined);
    };
    update();
    window.addEventListener(MODELS_CHANGED, update);
    window.addEventListener(MODEL_CHOICE_CHANGED, update);
    window.addEventListener('storage', update);
    return () => {
      revision++;
      window.removeEventListener(MODELS_CHANGED, update);
      window.removeEventListener(MODEL_CHOICE_CHANGED, update);
      window.removeEventListener('storage', update);
    };
  }, []);

  useEffect(() => {
    const ready = !!(chatModelProvider.key && embeddingModelProvider.key);
    setIsConfigReady(ready);
    setHasError(!ready);
  }, [chatModelProvider, embeddingModelProvider]);

  useEffect(() => {
    if (params.chatId && params.chatId !== chatId) {
      setChatId(params.chatId);
      setMessages([]);
      chatHistory.current = [];
      setFiles([]);
      setFileIds([]);
      setIsMessagesLoaded(false);
      setNotFound(false);
      setNewChatCreated(false);
    }
  }, [params.chatId, chatId]);

  useEffect(() => {
    if (
      chatId &&
      !newChatCreated &&
      !isMessagesLoaded &&
      messages.length === 0
    ) {
      loadMessages(
        chatId,
        setMessages,
        setIsMessagesLoaded,
        chatHistory,
        setSources,
        setNotFound,
        setFiles,
        setFileIds,
        setOptimizationMode,
      );
    } else if (!chatId) {
      setNewChatCreated(true);
      setIsMessagesLoaded(true);
      setChatId(crypto.randomBytes(20).toString('hex'));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId, isMessagesLoaded, newChatCreated, messages.length]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    if (isMessagesLoaded && isConfigReady && newChatCreated) {
      setIsReady(true);
      console.debug(new Date(), 'app:ready');
    } else if (isMessagesLoaded && isConfigReady && !newChatCreated) {
      checkReconnect();
    } else {
      setIsReady(false);
    }
  }, [isMessagesLoaded, isConfigReady, newChatCreated]);

  const rewrite = (messageId: string) => {
    const index = messages.findIndex((msg) => msg.messageId === messageId);

    if (index === -1) return;

    const messageToRewrite = messages[index];
    sendMessage(messageToRewrite.query, messageToRewrite.messageId, true);
  };

  useEffect(() => {
    if (isReady && initialMessage && isConfigReady) {
      if (!isConfigReady) {
        toast.error('Cannot send message before the configuration is ready');
        return;
      }
      sendMessage(initialMessage);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isConfigReady, isReady, initialMessage]);

  const getMessageHandler = (message: Message) => {
    const messageId = message.messageId;

    return async (data: any) => {
      if (data.type === 'error') {
        toast.error(data.data);
        setLoading(false);
        setMessages((prev) =>
          prev.map((msg) =>
            msg.messageId === messageId
              ? { ...msg, status: 'error' as const }
              : msg,
          ),
        );
        return;
      }

      if (data.type === 'researchComplete') {
        setResearchEnded(true);
        if (
          message.responseBlocks.find(
            (b) => b.type === 'source' && b.data.length > 0,
          )
        ) {
          setMessageAppeared(true);
        }
      }

      if (data.type === 'block') {
        setMessages((prev) =>
          prev.map((msg) => {
            if (msg.messageId === messageId) {
              const exists = msg.responseBlocks.findIndex(
                (b) => b.id === data.block.id,
              );

              if (exists !== -1) {
                const existingBlocks = [...msg.responseBlocks];
                existingBlocks[exists] = data.block;

                return {
                  ...msg,
                  responseBlocks: existingBlocks,
                };
              }

              return {
                ...msg,
                responseBlocks: [...msg.responseBlocks, data.block],
              };
            }
            return msg;
          }),
        );

        if (
          (data.block.type === 'source' && data.block.data.length > 0) ||
          data.block.type === 'text'
        ) {
          setMessageAppeared(true);
        }
      }

      if (data.type === 'updateBlock') {
        setMessages((prev) =>
          prev.map((msg) => {
            if (msg.messageId === messageId) {
              const updatedBlocks = msg.responseBlocks.map((block) => {
                if (block.id === data.blockId) {
                  const updatedBlock = { ...block };
                  applyPatch(updatedBlock, data.patch);
                  return updatedBlock;
                }
                return block;
              });
              return { ...msg, responseBlocks: updatedBlocks };
            }
            return msg;
          }),
        );
      }

      if (data.type === 'messageEnd') {
        if (handledMessageEndRef.current.has(messageId)) {
          return;
        }

        handledMessageEndRef.current.add(messageId);

        const currentMsg = messagesRef.current.find(
          (msg) => msg.messageId === messageId,
        );

        const status:Message['status'] = data.status === 'stopped' || data.status === 'partial'
          ? data.status : 'completed';
        const newHistory = historyBefore(messagesRef.current,messageId);
        const answer = data.message ?? currentMsg?.responseBlocks.find(b=>b.type==='text')?.data;
        if (status === 'completed' && answer) newHistory.push(['human',message.query],['assistant',answer]);
        chatHistory.current = newHistory;

        setMessages((prev) =>
          prev.map((msg) =>
            msg.messageId === messageId
              ? { ...msg, status }
              : msg,
          ),
        );

        setLoading(false);

        if (status !== 'completed' || currentMsg?.responseBlocks.some((b) => b.id.startsWith('stopped-'))) {
          return;
        }

        // Check if there are sources and no suggestions

        const hasSourceBlocks = currentMsg?.responseBlocks.some(
          (block) => block.type === 'source' && block.data.length > 0,
        );
        const hasSuggestions = currentMsg?.responseBlocks.some(
          (block) => block.type === 'suggestion',
        );

        if (hasSourceBlocks && !hasSuggestions) {
          const suggestions = await getSuggestions(newHistory);
          const suggestionBlock: Block = {
            id: crypto.randomBytes(7).toString('hex'),
            type: 'suggestion',
            data: suggestions,
          };

          setMessages((prev) =>
            prev.map((msg) => {
              if (msg.messageId === messageId) {
                return {
                  ...msg,
                  responseBlocks: [...msg.responseBlocks, suggestionBlock],
                };
              }
              return msg;
            }),
          );
        }
      }
    };
  };

  const stopSearch = async () => {
    const msg = messages.at(-1);
    if (!msg || msg.status !== 'answering') return;
    try {
      for (let attempt = 0; attempt < 12; attempt++) {
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-nexora-stop': '1',
          },
          body: JSON.stringify({ chatId, messageId: msg.messageId }),
        });
        if (res.ok) return;
        if (res.status !== 404) break;
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
    } catch {
      // Surface failure below if message is still answering.
    }
    if (messagesRef.current.at(-1)?.status === 'answering') {
      toast.error('Не удалось остановить запрос. Повторите попытку.');
    }
  };

  const sendMessage: ChatContext['sendMessage'] = async (
    message,
    messageId,
    rewrite = false,
  ) => {
    if (loading || !message) return;
    if (!isConfigReady || !chatModelProvider.key || !embeddingModelProvider.key ||
        localStorage.getItem('chatModelSelectionRequired') || localStorage.getItem('embeddingModelSelectionRequired')) {
      toast.error('Выберите чат-модель и embedding-модель в настройках. Удалённой модели нужна замена.');
      return;
    }
    if (['vane-token-harbor', 'router'].includes(embeddingModelProvider.providerId)) {
      toast.error(
        'В этом подключении нет embeddings. Выберите Settings → Models → Select Embedding Model → Transformers. Без этого смысловой отбор может не работать.',
      );
    }
    const turn = rewrite ? messages.find(msg=>msg.messageId === messageId) : undefined;
    const snapshot = turn?.responseBlocks.find(block=>block.type==='request')?.data;
    const selectedIds = snapshot ? snapshot.files.map(file=>file.fileId) : fileIds;
    if (turn) {
      chatHistory.current = historyBefore(messages,turn.messageId);
      setMessages(messages.slice(0,messages.indexOf(turn)));
      if (snapshot) {
        setSources(snapshot.sources);
        setOptimizationMode(snapshot.mode);
        setFileIds(selectedIds);
        setFiles(snapshot.files.map(({fileId,name})=>({
          fileId,fileName:name,fileExtension:name.split('.').pop() || '',
        })));
      }
    }
    setLoading(true);
    setResearchEnded(false);
    setMessageAppeared(false);

    if (messages.length <= 1) {
      window.history.replaceState(null, '', `/c/${chatId}`);
    }

    messageId = messageId ?? String(crypto.randomBytes(7).toString('hex'));
    handledMessageEndRef.current.delete(messageId);
    const backendId = crypto.randomBytes(20).toString('hex');

    const newMessage: Message = {
      messageId,
      chatId: chatId!,
      backendId,
      query: message,
      responseBlocks: [],
      status: 'answering',
      createdAt: new Date(),
    };

    setMessages((prevMessages) => [...prevMessages, newMessage]);


    const request = fetch('/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        content: message,
        message: {
          messageId: messageId,
          chatId: chatId!,
          content: message,
        },
        chatId: chatId!,
        files: selectedIds,
        sources: snapshot?.sources ?? sources,
        optimizationMode: snapshot?.mode ?? optimizationMode,
        history: chatHistory.current,
        chatModel: {
          key: chatModelProvider.key,
          providerId: chatModelProvider.providerId,
        },
        embeddingModel: {
          key: embeddingModelProvider.key,
          providerId: embeddingModelProvider.providerId,
        },
        systemInstructions: localStorage.getItem('systemInstructions'),
      }),
    });

    await readVaneStream(request, getMessageHandler(newMessage));
  };

  return (
    <chatContext.Provider
      value={{
        messages,
        sections,
        chatHistory: chatHistory.current,
        files,
        fileIds,
        sources,
        chatId,
        hasError,
        isMessagesLoaded,
        isReady,
        loading,
        messageAppeared,
        notFound,
        optimizationMode,
        setFileIds,
        setFiles,
        setSources,
        setOptimizationMode,
        rewrite,
        sendMessage,
        stopSearch,
        setChatModelProvider,
        chatModelProvider,
        embeddingModelProvider,
        setEmbeddingModelProvider,
        researchEnded,
        setResearchEnded,
      }}
    >
      {children}
    </chatContext.Provider>
  );
};

export const useChat = () => {
  const ctx = useContext(chatContext);
  return ctx;
};
