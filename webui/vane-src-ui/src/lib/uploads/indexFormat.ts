import type { EmbeddingIdentity } from '../models/base/embedding';

export type IndexManifest = {
  profile: ReturnType<typeof profile>;
  dimensions: number;
  version: string;
  count: number;
};

export type IndexedChunk = {
  content: string;
  page?: number;
  start: number;
  end: number;
  embedding: number[];
  manifest?: IndexManifest;
};

export function profile(model: EmbeddingIdentity) {
  return {
    providerId:model.providerId, providerType:model.providerType, model:model.model,
    revision:model.revision ?? null, tokenizer:model.tokenizer ?? null,
    pooling:model.pooling ?? 'provider', normalization:model.normalization ?? 'provider',
    precision:model.precision ?? 'provider', roles:'symmetric-embedText-v1',
    splitter:'cl100k_base-512-128-v2', extractor:'page-text-v1',
  };
}

export function validVector(value: unknown, dimensions:number): value is number[] {
  return Array.isArray(value) && dimensions > 0 && value.length === dimensions &&
    value.every(Number.isFinite) && value.some(n=>n!==0);
}

export function validIndex(chunks:IndexedChunk[], manifest?:IndexManifest): manifest is IndexManifest {
  if (!manifest?.profile || !manifest.version || !chunks.length ||
      chunks.length !== manifest.count || !Number.isInteger(manifest.dimensions)) return false;
  const positions = new Set<string>();
  return chunks.every(chunk=>{
    const id = [chunk.page,chunk.start].join(':');
    if (positions.has(id)) return false;
    positions.add(id);
    return (chunk.page === undefined || (Number.isInteger(chunk.page) && chunk.page > 0)) &&
      Number.isSafeInteger(chunk.start) && chunk.start >= 0 &&
      chunk.end === chunk.start + chunk.content.length &&
      validVector(chunk.embedding,manifest.dimensions);
  });
}
