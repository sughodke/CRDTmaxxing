import type { Column as ColumnType } from '../crdt/kanban';
import { Card } from './Card';

interface ColumnProps {
  column: ColumnType;
  label: string;
  cards: number[];
  moveCard: (cardId: number, from: ColumnType, to: ColumnType) => void;
}

export function Column({ column, label, cards, moveCard }: ColumnProps) {
  return (
    <div className="bg-gray-800 rounded-lg p-4 min-h-[300px]">
      <h2 className="text-lg font-semibold mb-3 text-gray-300">
        {label} <span className="text-sm text-gray-500">({cards.length})</span>
      </h2>
      <div className="space-y-2">
        {cards.map((cardId) => (
          <Card
            key={cardId}
            cardId={cardId}
            column={column}
            moveCard={moveCard}
          />
        ))}
      </div>
    </div>
  );
}
