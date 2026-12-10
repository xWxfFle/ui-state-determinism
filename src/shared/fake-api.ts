import { cloneEntities, seedEntities } from './fixtures.js';
import type { Entity } from './types.js';

export type SearchParams = {
  query: string;
  requestId: string;
  delayMs?: number;
  fail?: boolean;
  signal?: AbortSignal;
};

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

export function abortError(): Error {
  const error = new Error('Request aborted');
  error.name = 'AbortError';
  return error;
}

export class FakeApi {
  private entities = cloneEntities(seedEntities);

  reset(): void {
    this.entities = cloneEntities(seedEntities);
  }

  async search(params: SearchParams): Promise<{ requestId: string; items: Entity[] }> {
    await delay(params.delayMs ?? 0, params.signal);

    if (params.fail) {
      throw new Error(`Search failed for request ${params.requestId}`);
    }

    const normalized = params.query.trim().toLowerCase();
    const items = this.entities.filter((item) =>
      item.title.toLowerCase().includes(normalized),
    );

    return { requestId: params.requestId, items: cloneEntities(items) };
  }

  async save(
    id: string,
    title: string,
    delayMs = 0,
    signal?: AbortSignal,
  ): Promise<Entity> {
    await delay(delayMs, signal);

    if (title.toLowerCase().includes('error')) {
      throw new Error('Save failed');
    }

    const index = this.entities.findIndex((entity) => entity.id === id);
    if (index === -1) {
      throw new Error(`Entity ${id} not found`);
    }

    const updated = {
      ...this.entities[index],
      title: title.trim(),
      updatedAt: this.entities[index].updatedAt + 1,
    };
    this.entities[index] = updated;
    return { ...updated };
  }
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(abortError());
  }

  if (ms <= 0) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
