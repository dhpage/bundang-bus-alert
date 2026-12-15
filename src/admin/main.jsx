import React from 'react';
import { createRoot } from 'react-dom/client';
import '../index.css';
import { AdminApp } from './AdminApp.jsx';

const container = document.getElementById('admin-root') || document.getElementById('root');
if (container) {
  const root = createRoot(container);
  root.render(
    <React.StrictMode>
      <AdminApp />
    </React.StrictMode>
  );
}
