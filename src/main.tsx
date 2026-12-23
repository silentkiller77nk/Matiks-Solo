/**
 * Matiks Solo — application entry point.
 *
 * PHASE 1 SCOPE: design tokens, domain architecture, storage layer and tests.
 * No screens or game UI are built yet — see `App.tsx`.
 */

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import App from './App';
import './index.css';

const container = document.getElementById('root');

if (!container) {
  throw new Error('Root container #root was not found in index.html');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);