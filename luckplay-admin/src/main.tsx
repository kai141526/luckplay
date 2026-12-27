import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/luka-admin.css';
import { App } from './app/App';
import { AdminFeedbackProvider } from './shared/ConfirmProvider';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AdminFeedbackProvider>
      <App />
    </AdminFeedbackProvider>
  </StrictMode>,
);
