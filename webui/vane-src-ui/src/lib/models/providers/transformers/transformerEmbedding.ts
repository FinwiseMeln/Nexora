import { Chunk } from '@/lib/types';
import BaseEmbedding from '../../base/embedding';
import { FeatureExtractionPipeline } from '@huggingface/transformers';

const MINILM_L12_KEY = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';
const SHARED_PIPELINE_SLOT = Symbol.for('iishko.vane.minilm-l12-q8');

type TransformerConfig = {
  model: string;
};

class TransformerEmbedding extends BaseEmbedding<TransformerConfig> {
  private pipelinePromise: Promise<FeatureExtractionPipeline> | null = null;

  constructor(protected config: TransformerConfig) {
    super(config);
  }

  async embedText(texts: string[]): Promise<number[][]> {
    return this.embed(texts);
  }

  async embedChunks(chunks: Chunk[]): Promise<number[][]> {
    return this.embed(chunks.map((c) => c.content));
  }

  private async embed(texts: string[]) {
    if (!this.pipelinePromise) {
      this.pipelinePromise = (async () => {
        const { pipeline } = await import('@huggingface/transformers');
        const model = this.config.model;
        if (model !== MINILM_L12_KEY) {
          const result = await pipeline('feature-extraction', model, {
            dtype: 'fp32',
          });
          return result as FeatureExtractionPipeline;
        }
        const g = globalThis as Record<
          symbol,
          Promise<FeatureExtractionPipeline> | undefined
        >;
        if (!g[SHARED_PIPELINE_SLOT]) {
          g[SHARED_PIPELINE_SLOT] = pipeline('feature-extraction', model, {
            dtype: 'q8',
          }).catch((error) => {
            delete g[SHARED_PIPELINE_SLOT];
            throw error;
          }) as Promise<FeatureExtractionPipeline>;
        }
        return g[SHARED_PIPELINE_SLOT]!;
      })();
    }

    const pipe = await this.pipelinePromise;
    const output = await pipe(texts, { pooling: 'mean', normalize: true });
    return output.tolist() as number[][];
  }
}

export default TransformerEmbedding;
