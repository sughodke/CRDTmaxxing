import type { Column as ColumnType } from '../crdt/kanban';
import { Column } from './Column';

interface BoardProps {
  cards: Record<ColumnType, number[]>;
  addCard: () => void;
  moveCard: (cardId: number, from: ColumnType, to: ColumnType) => void;
}

const COLUMNS: { key: ColumnType; label: string }[] = [
  { key: 'todo', label: 'To Do' },
  { key: 'doing', label: 'Doing' },
  { key: 'done', label: 'Done' },
];

export function Board({ cards, addCard, moveCard }: BoardProps) {
  return (
    <div>
      <button
        onClick={addCard}
        className="mb-4 px-4 py-2 bg-blue-600 hover:bg-blue-500 rounded font-medium transition-colors"
      >
        + Add Card
      </button>
      <div className="grid grid-cols-3 gap-4">
        {COLUMNS.map(({ key, label }) => (
          <Column
            key={key}
            column={key}
            label={label}
            cards={cards[key]}
            moveCard={moveCard}
          />
        ))}
      </div>
    </div>
  );
}
