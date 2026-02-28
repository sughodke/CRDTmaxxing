import { useKanban } from '../hooks/useKanban';
import { Board } from './Board';

export function App() {
  const { cards, addCard, moveCard, replicaId, connected } = useKanban();

  return (
    <div className="min-h-screen bg-gray-900 text-white p-6">
      <div className="max-w-5xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <h1 className="text-2xl font-bold">Kanban CRDT</h1>
          <div className="flex items-center gap-4">
            <span className="text-sm text-gray-400">Replica #{replicaId}</span>
            <span className={`inline-flex items-center gap-1.5 text-sm ${connected ? 'text-green-400' : 'text-red-400'}`}>
              <span className={`w-2 h-2 rounded-full ${connected ? 'bg-green-400' : 'bg-red-400'}`} />
              {connected ? 'Connected' : 'Disconnected'}
            </span>
          </div>
        </div>
        <Board cards={cards} addCard={addCard} moveCard={moveCard} />
      </div>
    </div>
  );
}
