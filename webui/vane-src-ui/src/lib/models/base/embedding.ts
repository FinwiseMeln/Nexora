import { Chunk } from '@/lib/types';

export type EmbeddingIdentity = {
  providerId: string;
  providerType: string;
  model: string;
  revision?: string;
  tokenizer?: string;
  pooling?: string;
  normalization?: string;
  precision?: string;
};

abstract class BaseEmbedding<CONFIG> {
  indexIdentity?: EmbeddingIdentity;
  constructor(protected config: CONFIG) {}
  abstract embedText(texts: string[]): Promise<number[][]>;
  abstract embedChunks(chunks: Chunk[]): Promise<number[][]>;
}

export default BaseEmbedding;
