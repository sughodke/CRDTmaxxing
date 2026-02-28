import { createRoot } from 'react-dom/client';
import { App } from './components/App';

const elem = document.getElementById('root')!;
const app = <App />;

if (import.meta.hot) {
  const root = (import.meta.hot.data.root ??= createRoot(elem));
  root.render(app);
} else {
  createRoot(elem).render(app);
}
