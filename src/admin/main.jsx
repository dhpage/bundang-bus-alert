import React from 'react';
import { createRoot } from 'react-dom/client';
import '../index.css';
import { PanelBoundary } from '../components/PanelBoundary.jsx';

const AdminApp = React.lazy(() => import('./AdminApp.jsx').then(m => ({ default: m.AdminApp })));

const container = document.getElementById('admin-root') || document.getElementById('root');
if (container) {
  const root = createRoot(container);
  root.render(
    <React.StrictMode>
      <PanelBoundary label="관리자"><AdminApp /></PanelBoundary>
    </React.StrictMode>
  );
}
