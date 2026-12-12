import { createRoot } from 'react-dom/client';
import '@fontsource-variable/outfit';
import './styles/base.css';
import './styles/layout.css';
import './styles/views.css';
import './styles/overlays.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(<App />);
