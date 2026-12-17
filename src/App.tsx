import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppProvider, useApp } from '@/context/AppContext';
import { Layout } from '@/components/Layout';
import { LandingLoginPage } from '@/pages/LandingLoginPage';
import { AdminLoginPage, OwnerInstallPage, ResetPasswordPage, SignupPage } from '@/pages/AuthPages';
import { NeonAuthPage } from '@/pages/NeonAuthPage';
import {
  ApiDocsPage,
  BlogPage,
  BlogPostPage,
  CmsPage,
  ServicesPage,
} from '@/pages/PublicPages';
import { MassOrderPage, NewOrderPage, OrdersListPage } from '@/pages/OrderPages';
import {
  AccountPage,
  AddFundsPage,
  AffiliatesPage,
  ChildPanelsPage,
  TicketsPage,
  TransactionsPage,
  TransferFundsPage,
} from '@/pages/WalletAndGrowthPages';
import { AdminDashboard } from '@/pages/admin/AdminDashboard';

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useApp();
  if (loading) return <div className="py-12 text-center text-slate-500 dark:text-slate-400">Loading...</div>;
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function AdminRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useApp();
  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 flex items-center justify-center text-sm">
        Loading Admin Console...
      </div>
    );
  }
  if (!user || (user.role !== 'superadmin' && user.role !== 'staff')) {
    return <AdminLoginPage />;
  }
  return <>{children}</>;
}

function StorefrontRoutes() {
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<LandingLoginPage />} />
        <Route path="/login" element={<LandingLoginPage />} />
        <Route path="/signup" element={<SignupPage />} />
        <Route path="/neon-auth" element={<NeonAuthPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/services" element={<ServicesPage />} />
        <Route path="/faq" element={<CmsPage slug="faq" />} />
        <Route path="/terms" element={<CmsPage slug="terms" />} />
        <Route path="/blog" element={<BlogPage />} />
        <Route path="/blog/:slug" element={<BlogPostPage />} />
        <Route path="/api-docs" element={<ApiDocsPage />} />

        <Route
          path="/new-order"
          element={
            <ProtectedRoute>
              <NewOrderPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/mass-order"
          element={
            <ProtectedRoute>
              <MassOrderPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/orders"
          element={
            <ProtectedRoute>
              <OrdersListPage mode="all" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/dripfeeds"
          element={
            <ProtectedRoute>
              <OrdersListPage mode="dripfeed" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/subscriptions"
          element={
            <ProtectedRoute>
              <OrdersListPage mode="subscriptions" />
            </ProtectedRoute>
          }
        />
        <Route
          path="/add-funds"
          element={
            <ProtectedRoute>
              <AddFundsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/transactions"
          element={
            <ProtectedRoute>
              <TransactionsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/transfer-funds"
          element={
            <ProtectedRoute>
              <TransferFundsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/tickets"
          element={
            <ProtectedRoute>
              <TicketsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/affiliates"
          element={
            <ProtectedRoute>
              <AffiliatesPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/child-panels"
          element={
            <ProtectedRoute>
              <ChildPanelsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/account"
          element={
            <ProtectedRoute>
              <AccountPage />
            </ProtectedRoute>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/setup-admin" element={<Navigate to="/admin" replace />} />
      <Route path="/admin/install" element={<OwnerInstallPage />} />
      <Route
        path="/admin/*"
        element={
          <AdminRoute>
            <AdminDashboard />
          </AdminRoute>
        }
      />
      <Route path="/*" element={<StorefrontRoutes />} />
    </Routes>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AppProvider>
        <AppRoutes />
      </AppProvider>
    </BrowserRouter>
  );
}
export default App;
