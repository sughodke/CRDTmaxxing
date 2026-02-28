import {
  Kanban_assign_card, Kanban_get_column, Kanban_merge,
  Kanban_col_none, Kanban_col_todo, Kanban_col_doing, Kanban_col_done,
} from 'verified/Kanban.js';
import { GCounter_increment, GCounter_get_count } from 'verified/GCounter.js';

export type Column = 'todo' | 'doing' | 'done';

export interface KanbanState {
  columns: Uint32Array;   // 768 uint32s: 256 cards × [col, ts, rid]
  counter: Uint32Array;   // 16 uint32s: GCounter for card IDs
}

const MAX_CARDS = 256;

const COL_MAP: Record<Column, number> = {
  todo: Kanban_col_todo,
  doing: Kanban_col_doing,
  done: Kanban_col_done,
};

const COL_REVERSE: Record<number, Column> = {
  [Kanban_col_todo]: 'todo',
  [Kanban_col_doing]: 'doing',
  [Kanban_col_done]: 'done',
};

// Seconds since Unix epoch. Fits in uint32 until ~2106.
// Monotonic within each replica: if wall clock goes backwards, we use last+1.
let lastTs = 0;
function now(): number {
  const t = (Date.now() / 1000) >>> 0;
  lastTs = t > lastTs ? t : lastTs + 1;
  return lastTs;
}

export function createState(): KanbanState {
  return {
    columns: new Uint32Array(768),
    counter: new Uint32Array(16),
  };
}

export function addCard(state: KanbanState, replicaId: number): number {
  GCounter_increment(state.counter, replicaId);
  let total = 0;
  for (let i = 0; i < 16; i++) {
    total += GCounter_get_count(state.counter, i);
  }
  const cardId = total;
  if (cardId > 0 && cardId < MAX_CARDS) {
    Kanban_assign_card(state, cardId, Kanban_col_todo, now(), replicaId);
  }
  return cardId;
}

export function moveCard(state: KanbanState, cardId: number, from: Column, to: Column, replicaId: number): void {
  if (cardId <= 0 || cardId >= MAX_CARDS) return;
  if (from === to) return;
  Kanban_assign_card(state, cardId, COL_MAP[to], now(), replicaId);
}

export function getCards(state: KanbanState, column: Column): number[] {
  const colVal = COL_MAP[column];
  const cards: number[] = [];
  for (let i = 1; i < MAX_CARDS; i++) {
    if (Kanban_get_column(state, i) === colVal) {
      cards.push(i);
    }
  }
  return cards;
}

export function mergeStates(dst: KanbanState, src: KanbanState): void {
  // Advance local clock past any remote timestamp so subsequent
  // local operations always produce a strictly higher timestamp.
  for (let i = 1; i < MAX_CARDS; i++) {
    const remoteTs = src.columns[i * 3 + 1];
    if (remoteTs > lastTs) lastTs = remoteTs;
  }
  Kanban_merge(dst, src);
}
