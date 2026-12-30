import type BaseEmbedding from '../models/base/embedding';
import type { Chunk } from '../types';
import type { FailedSource } from '../agents/search/evidence';
import UploadManager from './manager';
import computeSimilarity from '../utils/computeSimilarity';
import { profile, validIndex, validVector } from './indexFormat';

type RecordEntry = {
  chunk: Chunk;
  vector?: number[];
  order: number;
  score: number;
};

function lexicalScore(query:string, content:string) {
  const terms = new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  const words = new Set(content.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  return [...terms].filter(term=>words.has(term)).length / Math.max(1,terms.size);
}

class UploadStore {
  readonly failedSources: FailedSource[] = [];
  private records: RecordEntry[] = [];
  private embeddingModel: BaseEmbedding<any>;

  constructor({embeddingModel,fileIds}:{embeddingModel:BaseEmbedding<any>;fileIds:string[]}) {
    this.embeddingModel = embeddingModel;
    const identity = embeddingModel.indexIdentity;
    for (const fileId of new Set(fileIds)) {
      const url = 'file_id://' + fileId;
      try {
        const file = UploadManager.getFile(fileId);
        if (!file) throw Error('Attachment not found');
        const chunks = UploadManager.getFileChunks(fileId);
        const manifest = chunks[0]?.manifest;
        const valid = validIndex(chunks,manifest);
        const compatible = valid && identity &&
          JSON.stringify(manifest.profile) === JSON.stringify(profile(identity));
        const version = manifest?.version ?? 'legacy';
        if (manifest && !valid) this.failedSources.push({url,status:'index_error'});
        chunks.forEach((part,index)=>{
          const {content,page,start,end} = part;
          const chunkId = [fileId,version,page,valid ? start : index].join(':');
          this.records.push({
            order:this.records.length,score:0,vector:compatible ? part.embedding : undefined,
            chunk:{content,metadata:{
              title:file.name,fileName:file.name,fileId,url,page,start,end,chunkId,version,
              kind:'upload',status:'ok',excerpt:content,
              retrieval:compatible ? 'vector' : 'lexical',
              ...(!compatible && {fallback:!manifest ? 'legacy' : valid ? 'model_changed' : 'invalid_index'}),
            }},
          });
        });
      } catch {
        this.failedSources.push({url,status:'index_error'});
      }
    }
  }

  async query(queries:string[],topK:number):Promise<Chunk[]> {
    const unique = [...new Set(queries.map(q=>q.trim()).filter(Boolean))];
    if (!unique.length || topK<=0) return [];
    let vectors:number[][] = [];
    if (this.records.some(row=>row.vector)) {
      try {
        vectors = await this.embeddingModel.embedText(unique);
      } catch {
        this.failedSources.push({url:'tool:uploads_search',status:'embedding_error'});
      }
    }
    for (const record of this.records) {
      record.score = 0;
      const dimension = record.vector?.length;
      if (dimension && (vectors.length !== unique.length || !vectors.every(v=>validVector(v,dimension)))) {
        record.vector = undefined;
        record.chunk.metadata.retrieval = 'lexical';
        record.chunk.metadata.fallback = 'invalid_query_vector';
      }
    }

    // Rank within each query before taking top-k. Each file position has one
    // accumulator, regardless of how often or with which score it was retrieved.
    unique.forEach((query,i)=>{
      const ranks = this.records.map(row=>({row,score:row.vector
        ? computeSimilarity(vectors[i],row.vector) : lexicalScore(query,row.chunk.content)}))
        .filter(hit=>hit.row.vector || hit.score>0)
        .sort((a,b)=>b.score-a.score || a.row.order-b.row.order);
      ranks.forEach(({row},rank)=>{row.score += 1/(61+rank);});
    });
    return this.records.filter(row=>row.score>0)
      .sort((a,b)=>b.score-a.score || a.order-b.order)
      .slice(0,topK).map(row=>row.chunk);
  }

  static getFileData(fileIds:string[]) {
    return fileIds.flatMap(id=>{
      try {
        const file = UploadManager.getFile(id);
        if (!file) return [];
        const chunks = UploadManager.getFileChunks(id);
        return [{fileName:file.name,initialContent:chunks.slice(0,3).map(c=>c.content).join('\n---\n')}];
      } catch {
        return [];
      }
    });
  }
}

export default UploadStore;
