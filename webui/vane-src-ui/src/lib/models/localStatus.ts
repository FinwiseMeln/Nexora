import fs from 'node:fs';
import path from 'node:path';
import { LOCAL_EMBEDDING_KEY } from './selection';

// Checking a catalog must never import Transformers or start a model download.
export function localModelDownloadStatus(key: string, cacheRoot = path.join(process.cwd(), 'node_modules/@huggingface/transformers/.cache')): 'downloaded' | 'required' {
  const parts = key.split('/');
  if (parts.length !== 2 || parts.some(part => !/^[a-zA-Z0-9_.-]+$/.test(part) || part === '.' || part === '..')) return 'required';
  const directory = path.join(cacheRoot, key);
  const files = ['config.json', 'tokenizer.json', 'tokenizer_config.json', key === LOCAL_EMBEDDING_KEY ? 'onnx/model_quantized.onnx' : 'onnx/model.onnx'];
  return files.every(file => {
    try { const stat = fs.statSync(path.join(directory, file)); return stat.isFile() && stat.size > 0; } catch { return false; }
  }) ? 'downloaded' : 'required';
}
