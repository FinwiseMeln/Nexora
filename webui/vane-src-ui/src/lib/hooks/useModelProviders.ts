'use client';
import { useEffect, useState } from 'react';
import type { ConfigModelProvider } from '../config/types';
import type { ModelKind } from '../models/selection';
export const MODELS_CHANGED = 'nexora:models-changed';
export const MODEL_CHOICE_CHANGED = 'nexora:model-choice-changed';
export function saveModelChoice(providerId: string, kind: ModelKind, key: string) {
  localStorage.setItem(`${kind}ModelProviderId`, providerId);
  localStorage.setItem(`${kind}ModelKey`, key);
  localStorage.removeItem(`${kind}ModelSelectionRequired`);
  window.dispatchEvent(new Event(MODEL_CHOICE_CHANGED));
}
export function clearModelChoice(providerId: string, kind: ModelKind, key?: string) {
  if (localStorage.getItem(`${kind}ModelProviderId`) !== providerId || (key && localStorage.getItem(`${kind}ModelKey`) !== key)) return;
  localStorage.removeItem(`${kind}ModelProviderId`); localStorage.removeItem(`${kind}ModelKey`);
  localStorage.setItem(`${kind}ModelSelectionRequired`, '1');
}
let latestRefresh: Promise<ConfigModelProvider[]>;
export function refreshModelProviders(): Promise<ConfigModelProvider[]> {
  const pending: Promise<ConfigModelProvider[]> = fetchProviders().then(providers => {
    if (latestRefresh !== pending) return latestRefresh;
    window.dispatchEvent(new CustomEvent(MODELS_CHANGED, { detail: providers }));
    return providers;
  });
  latestRefresh = pending;
  return pending;
}
async function fetchProviders(): Promise<ConfigModelProvider[]> {
  const response = await fetch('/api/providers');
  if (!response.ok) throw new Error('Не удалось обновить список моделей');
  const { providers } = await response.json();
  return providers;
}
export function useModelProviders(initial: ConfigModelProvider[] = []) {
  const [providers, setProviders] = useState(initial);
  useEffect(() => {
    const update = (event: Event) => {
      const current = (event as CustomEvent<ConfigModelProvider[]>).detail;
      setProviders(previous => current.map(provider => ({ ...previous.find(item => item.id === provider.id), ...provider })));
    };
    window.addEventListener(MODELS_CHANGED, update);
    const refresh = () => refreshModelProviders().catch(() => {});
    window.addEventListener('focus', refresh);
    if (initial.length === 0) refresh();
    return () => { window.removeEventListener(MODELS_CHANGED, update); window.removeEventListener('focus', refresh); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return [providers, setProviders] as const;
}
