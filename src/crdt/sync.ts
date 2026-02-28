import type { KanbanState } from './kanban';

const COLUMNS_BYTES = 768 * 4; // 768 × uint32
const COUNTER_BYTES = 16 * 4;  // 16 × uint32
const TOTAL_SIZE = COLUMNS_BYTES + COUNTER_BYTES; // 3136 bytes

export const STATE_SIZE = TOTAL_SIZE;

export function serialize(state: KanbanState): ArrayBuffer {
  const buf = new ArrayBuffer(TOTAL_SIZE);
  const view = new Uint8Array(buf);

  const colBytes = new Uint8Array(state.columns.buffer, state.columns.byteOffset, COLUMNS_BYTES);
  view.set(colBytes, 0);

  const ctrBytes = new Uint8Array(state.counter.buffer, state.counter.byteOffset, COUNTER_BYTES);
  view.set(ctrBytes, COLUMNS_BYTES);

  return buf;
}

export function deserialize(buf: ArrayBuffer): KanbanState {
  const view = new Uint8Array(buf);

  const columns = new Uint32Array(768);
  new Uint8Array(columns.buffer).set(view.subarray(0, COLUMNS_BYTES));

  const counter = new Uint32Array(16);
  new Uint8Array(counter.buffer).set(view.subarray(COLUMNS_BYTES, COLUMNS_BYTES + COUNTER_BYTES));

  return { columns, counter };
}
