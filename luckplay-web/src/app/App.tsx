import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { AppProvider } from './store';
import { ShellLayout } from '../modules/shell/ShellLayout';
import { RewardsPlaceholderPage } from '../modules/shell/PlaceholderPages';
import { CashierPage } from '../modules/cashier/CashierPage';
import { PacksLobbyPage } from '../modules/lobby/PacksLobbyPage';
import { PackDetailPage } from '../modules/pack-detail/PackDetailPage';
import { VaultPage } from '../modules/vault/VaultPage';
import { OrdersPage } from '../modules/orders/OrdersPage';

export function App() {
  return (
    <BrowserRouter>
      <AppProvider>
        <Routes>
          <Route element={<ShellLayout />}>
            <Route path="/" element={<Navigate to="/packs" replace />} />
            <Route path="/packs" element={<PacksLobbyPage />} />
            <Route path="/packs/:packId" element={<PackDetailPage />} />
            <Route path="/vault" element={<VaultPage />} />
            <Route path="/orders" element={<OrdersPage />} />
            <Route path="/rewards" element={<RewardsPlaceholderPage />} />
            <Route path="/cashier" element={<CashierPage />} />
            <Route path="*" element={<Navigate to="/packs" replace />} />
          </Route>
        </Routes>
      </AppProvider>
    </BrowserRouter>
  );
}
