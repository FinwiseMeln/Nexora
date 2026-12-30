import { setTimeout } from 'node:timers';
import { EventEmitter } from 'node:events';
import { applyPatch } from 'rfc6902';
import { Block } from './types';

const sessions =
  (globalThis as any)._sessionManagerSessions || new Map<string, SessionManager>();
// Next may load chat and reconnect through different production route bundles.
(globalThis as any)._sessionManagerSessions = sessions;

class SessionManager {
  private static sessions: Map<string, SessionManager> = sessions;
  readonly id: string;
  private blocks = new Map<string, Block>();
  private finished = false;
  private events: { event: string; data: any }[] = [];
  private emitter = new EventEmitter();
  private TTL_MS = 30 * 60 * 1000;

  constructor(id?: string) {
    this.id = id ?? crypto.randomUUID();
  }

  // Only registered chat sessions need an expiry timer.
  private scheduleExpiry() {
    const id = this.id;
    const timer = setTimeout(() => SessionManager.sessions.delete(id), this.TTL_MS);
    timer.unref();
  }

  static getSession(id: string): SessionManager | undefined {
    return this.sessions.get(id);
  }

  static getAllSessions(): SessionManager[] {
    return Array.from(this.sessions.values());
  }

  static createSession(): SessionManager {
    const session = new SessionManager();
    this.sessions.set(session.id, session);
    session.scheduleExpiry();
    return session;
  }

  removeAllListeners() {
    this.emitter.removeAllListeners();
  }

  emit(event: string, data: any) {
    if (this.finished) return;
    if (event === 'end' || event === 'error') this.finished = true;
    this.events.push({ event, data });
    if (event !== 'error' || this.emitter.listenerCount('error')) {
      this.emitter.emit(event, data);
    }
  }

  emitBlock(block: Block) {
    if (this.finished) return;
    this.blocks.set(block.id, block);
    this.emit('data', {
      type: 'block',
      block: block,
    });
  }

  getBlock(blockId: string): Block | undefined {
    return this.blocks.get(blockId);
  }

  updateBlock(blockId: string, patch: any[]) {
    if (this.finished) return;
    const block = this.blocks.get(blockId);

    if (block) {
      applyPatch(block, patch);
      this.blocks.set(blockId, block);
      this.emit('data', {
        type: 'updateBlock',
        blockId: blockId,
        patch: patch,
      });
    }
  }

  getAllBlocks() {
    return Array.from(this.blocks.values());
  }

  // Disconnecting a tab only removes its listener. Explicit stop owns cancellation.
  chatResponse(signal: AbortSignal): Response {
    let unsubscribe = () => {};
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start: controller => {
        let closed = false;
        const close = () => {
          if (closed) return;
          closed = true;
          unsubscribe();
          controller.close();
        };
        if (signal.aborted) return close();
        const detach = this.subscribe((event,data) => {
          if (closed) return;
          const payload = event === 'end'
            ? {type:'messageEnd',status:data.status,reason:data.reason,message:data.message}
            : event === 'error' ? {type:'error',status:'error',reason:data.reason,data:data.data} : data;
          controller.enqueue(encoder.encode(JSON.stringify(payload)+'\n'));
          if (event === 'end' || event === 'error') close();
        });
        // subscribe synchronously replays completed sessions.
        if (closed) { detach(); return; }
        unsubscribe = () => {
          detach();
          signal.removeEventListener('abort',close);
        };
        signal.addEventListener('abort',close,{once:true});
      },
      cancel: () => unsubscribe(),
    });
    return new Response(stream, {headers:{
      'Content-Type':'application/x-ndjson; charset=utf-8',
      'Cache-Control':'no-cache, no-transform',
    }});
  }

  subscribe(listener: (event: string, data: any) => void): () => void {
    const currentEventsLength = this.events.length;

    const handler = (event: string) => (data: any) => listener(event, data);
    const dataHandler = handler('data');
    const endHandler = handler('end');
    const errorHandler = handler('error');

    this.emitter.on('data', dataHandler);
    this.emitter.on('end', endHandler);
    this.emitter.on('error', errorHandler);

    for (let i = 0; i < currentEventsLength; i++) {
      const { event, data } = this.events[i];
      listener(event, data);
    }

    return () => {
      this.emitter.off('data', dataHandler);
      this.emitter.off('end', endHandler);
      this.emitter.off('error', errorHandler);
    };
  }
}

export default SessionManager;
