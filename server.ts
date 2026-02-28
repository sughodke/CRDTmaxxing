import { serve } from 'bun';
import { Database } from 'bun:sqlite';
import { join } from 'path';
import index from './index.html';

// Import verified CRDT merge function
import { Kanban_merge } from './verified/out/js/Kanban.js';

const COLUMNS_BYTES = 768 * 4;
const COUNTER_BYTES = 16 * 4;
const STATE_SIZE = COLUMNS_BYTES + COUNTER_BYTES; // 3136

// --- SQLite setup ---
const db = new Database(join(import.meta.dir, 'kanban.db'));
db.run('CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY, data BLOB)');

function loadState(): Uint8Array {
  const row = db.query('SELECT data FROM state WHERE id = 1').get() as { data: Uint8Array } | null;
  if (row && row.data && row.data.byteLength === STATE_SIZE) {
    return new Uint8Array(row.data);
  }
  return new Uint8Array(STATE_SIZE);
}

function saveState(data: Uint8Array) {
  db.run('INSERT OR REPLACE INTO state (id, data) VALUES (1, ?)', [data]);
}

let mergedState = loadState();

function toKanban(buf: Uint8Array) {
  return {
    columns: new Uint32Array(buf.buffer, buf.byteOffset, 768),
    counter: new Uint32Array(buf.buffer, buf.byteOffset + COLUMNS_BYTES, 16),
  };
}

function mergeInto(dst: Uint8Array, src: Uint8Array): Uint8Array {
  const result = new Uint8Array(dst);
  Kanban_merge(toKanban(result), toKanban(new Uint8Array(src)));
  return result;
}

// --- Bun server ---
const server = serve({
  port: Number(process.env.PORT) || 3000,

  routes: {
    '/*': index,
  },

  fetch(req, server) {
    const url = new URL(req.url);
    if (url.pathname === '/ws') {
      if (server.upgrade(req)) return;
      return new Response('WebSocket upgrade failed', { status: 400 });
    }
    return new Response('Not Found', { status: 404 });
  },

  websocket: {
    open(ws) {
      ws.subscribe('kanban');
      ws.sendBinary(mergedState);
    },
    message(ws, message) {
      if (message instanceof ArrayBuffer || message instanceof Uint8Array) {
        const incoming = new Uint8Array(message);
        if (incoming.byteLength !== STATE_SIZE) return;
        mergedState = mergeInto(mergedState, incoming);
        saveState(mergedState);
        ws.publish('kanban', mergedState);
      }
    },
    close(ws) {
      ws.unsubscribe('kanban');
    },
  },

  development: process.env.NODE_ENV !== 'production' && {
    hmr: true,
    console: true,
  },
});

console.log(`Kanban CRDT server running at ${server.url}`);
