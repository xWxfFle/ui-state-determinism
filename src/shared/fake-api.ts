import { cloneEntities, seedEntities } from './fixtures.js';
import type { Entity } from './types.js';

export type SearchParams = {
  query: string;
  requestId: string;
  delayMs?: number;
  fail?: boolean;
};

export class FakeApi {
  private entities = cloneEntities(seedEntities);

  reset(): void {
    this.entities = cloneEntities(seedEntities);
  }

  async search(params: SearchParams): Promise<{ requestId: string; items: Entity[] }> {
    await delay(params.delayMs ?? 0);

    if (params.fail) {
      throw new Error(`Search failed for request ${params.requestId}`);
    }

    const normalized = params.query.trim().toLowerCase();
    const items = this.entities.filter((item) =>
      item.title.toLowerCase().includes(normalized),
    );

    return { requestId: params.requestId, items: cloneEntities(items) };
  }

  async save(id: string, title: string, delayMs = 0): Promise<Entity> {
    await delay(delayMs);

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

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
