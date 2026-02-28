import { useRef, useState, useEffect, useCallback } from 'react';
import { createState, addCard as crdtAddCard, moveCard as crdtMoveCard, getCards, mergeStates, type Column, type KanbanState } from '../crdt/kanban';
import { serialize, deserialize } from '../crdt/sync';

export function useKanban() {
  const stateRef = useRef<KanbanState>(createState());
  const wsRef = useRef<WebSocket | null>(null);
  const [connected, setConnected] = useState(false);
  const [replicaId] = useState(() => Math.floor(Math.random() * 16));
  const [, forceRender] = useState(0);
  const rerender = useCallback(() => forceRender((n) => n + 1), []);

  useEffect(() => {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/ws`);
    ws.binaryType = 'arraybuffer';
    wsRef.current = ws;

    ws.onopen = () => setConnected(true);
    ws.onclose = () => {
      setConnected(false);
      wsRef.current = null;
    };

    ws.onmessage = (e) => {
      if (e.data instanceof ArrayBuffer) {
        const remote = deserialize(e.data);
        mergeStates(stateRef.current, remote);
        rerender();
      }
    };

    return () => ws.close();
  }, [rerender]);

  const broadcastState = useCallback(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(serialize(stateRef.current));
    }
  }, []);

  const addCard = useCallback(() => {
    crdtAddCard(stateRef.current, replicaId);
    rerender();
    broadcastState();
  }, [replicaId, rerender, broadcastState]);

  const moveCard = useCallback((cardId: number, from: Column, to: Column) => {
    crdtMoveCard(stateRef.current, cardId, from, to, replicaId);
    rerender();
    broadcastState();
  }, [replicaId, rerender, broadcastState]);

  const cards = {
    todo: getCards(stateRef.current, 'todo'),
    doing: getCards(stateRef.current, 'doing'),
    done: getCards(stateRef.current, 'done'),
  };

  return { cards, addCard, moveCard, replicaId, connected };
}
