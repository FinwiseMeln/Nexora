import { useCallback, useEffect, useRef, useState } from 'react';
import { getAutoMediaSearch } from '@/lib/config/clientRegistry';
import { MediaPreviewItem, usableMedia } from './mediaUtils';

export type MediaSearchProps = {
  query: string;
  chatHistory: [string, string][];
  messageId: string;
  auto: boolean;
};

type Kind = 'images' | 'videos';
const pending = new Map<string, Promise<MediaPreviewItem[]>>();

export function useMediaSearch<T extends MediaPreviewItem>(
  kind: Kind,
  { query, chatHistory, messageId, auto }: MediaSearchProps,
) {
  const key = 'vane:media:' + messageId + ':' + kind;
  const [items, setItems] = useState<T[] | null>(null);
  const [loading, setLoading] = useState(auto);
  const started = useRef(false);

  const runSearch = useCallback(async () => {
    setLoading(true);
    let task = pending.get(key);
    if (!task) {
      task = fetch('/api/' + kind, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(60000),
        body: JSON.stringify({
          query,
          chatHistory,
          chatModel: {
            providerId: localStorage.getItem('chatModelProviderId'),
            key: localStorage.getItem('chatModelKey'),
          },
        }),
      })
        .then((res) => usableMedia<T>(res.ok ? res : null, kind))
        .catch(() => [])
        .finally(() => pending.delete(key));
      pending.set(key, task);
    }
    const result = (await task) as T[];
    setItems(result);
    setLoading(false);
    try {
      sessionStorage.setItem(key, JSON.stringify(result));
    } catch {
      // The gallery still works if storage is full or disabled.
    }
  }, [key, query, chatHistory, kind]);

  useEffect(() => {
    if (started.current) return;
    try {
      const saved = sessionStorage.getItem(key);
      if (saved) {
        const cached = JSON.parse(saved);
        if (Array.isArray(cached)) {
          started.current = true;
          setItems(cached);
          setLoading(false);
          return;
        }
      }
    } catch {
      // Ignore unavailable or corrupt session storage.
    }
    if (auto && getAutoMediaSearch()) {
      started.current = true;
      void runSearch();
    } else {
      setLoading(false);
    }
  }, [auto, key, runSearch]);

  return { items, loading, runSearch };
}
