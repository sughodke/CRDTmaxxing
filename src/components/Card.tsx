import type { Column } from '../crdt/kanban';

interface CardProps {
  cardId: number;
  column: Column;
  moveCard: (cardId: number, from: Column, to: Column) => void;
}

const PREV: Record<Column, Column | null> = { todo: null, doing: 'todo', done: 'doing' };
const NEXT: Record<Column, Column | null> = { todo: 'doing', doing: 'done', done: null };

export function Card({ cardId, column, moveCard }: CardProps) {
  const prev = PREV[column];
  const next = NEXT[column];

  return (
    <div className="bg-gray-700 rounded px-3 py-2 flex items-center justify-between">
      <span className="font-mono text-sm">Card #{cardId}</span>
      <div className="flex gap-1">
        {prev && (
          <button
            onClick={() => moveCard(cardId, column, prev)}
            className="px-2 py-0.5 text-xs bg-gray-600 hover:bg-gray-500 rounded transition-colors"
            title={`Move to ${prev}`}
          >
            &larr;
          </button>
        )}
        {next && (
          <button
            onClick={() => moveCard(cardId, column, next)}
            className="px-2 py-0.5 text-xs bg-gray-600 hover:bg-gray-500 rounded transition-colors"
            title={`Move to ${next}`}
          >
            &rarr;
          </button>
        )}
      </div>
    </div>
  );
}
