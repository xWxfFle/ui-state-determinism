import type { Entity, UiState } from './types.js';

export const seedEntities: Entity[] = [
  { id: 'a1', title: 'Alpha invoice', category: 'alpha', updatedAt: 1 },
  { id: 'a2', title: 'Alpha report', category: 'alpha', updatedAt: 2 },
  { id: 'b1', title: 'Beta contract', category: 'beta', updatedAt: 3 },
  { id: 'g1', title: 'Gamma note', category: 'gamma', updatedAt: 4 },
];

export function createInitialState(): UiState {
  return {
    query: '',
    results: [],
    selectedId: null,
    draftTitle: '',
    loading: false,
    saving: false,
    error: null,
    lastAppliedRequestId: null,
    activeRequestId: null,
    notice: null,
  };
}

export function cloneEntities(items: Entity[]): Entity[] {
  return items.map((item) => ({ ...item }));
}
