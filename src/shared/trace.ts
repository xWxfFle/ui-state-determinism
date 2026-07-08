import type { TraceEntry, TraceKind } from './types.js';

export class TraceLog {
  private entries: TraceEntry[] = [];

  add(kind: TraceKind, label: string, payload?: Record<string, unknown>): void {
    this.entries.push({
      step: this.entries.length + 1,
      kind,
      label,
      payload,
    });
  }

  all(): TraceEntry[] {
    return [...this.entries];
  }

  reset(): void {
    this.entries = [];
  }
}
