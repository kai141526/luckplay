import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { AppProvider } from './store';
import { ShellLayout } from '../modules/shell/ShellLayout';
import {
  PacksPlaceholderPage,
  RewardsPlaceholderPage,
  VaultPlaceholderPage,
} from '../modules/shell/PlaceholderPages';
import { CashierPage } from '../modules/cashier/CashierPage';

export function App() {
  return (
    <BrowserRouter>
      <AppProvider>
        <Routes>
          <Route element={<ShellLayout />}>
            <Route path="/" element={<Navigate to="/packs" replace />} />
            <Route path="/packs" element={<PacksPlaceholderPage />} />
            <Route path="/vault" element={<VaultPlaceholderPage />} />
            <Route path="/rewards" element={<RewardsPlaceholderPage />} />
            <Route path="/cashier" element={<CashierPage />} />
            <Route path="*" element={<Navigate to="/packs" replace />} />
          </Route>
        </Routes>
      </AppProvider>
    </BrowserRouter>
  );
}
