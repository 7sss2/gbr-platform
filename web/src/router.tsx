import { createBrowserRouter, Navigate } from 'react-router';
import { AppLayout } from './components/AppLayout';
import { AdminHome } from './components/admin/AdminHome';
import { AdminLayout } from './components/admin/AdminLayout';
import { RequireSuperAdmin } from './components/admin/RequireSuperAdmin';
import { HomeRedirect } from './components/HomeRedirect';
import { RequireConsent } from './components/RequireConsent';
import { RequireStaff } from './components/RequireStaff';
import { AuditPage } from './pages/admin/AuditPage';
import { CategoriesPage } from './pages/admin/CategoriesPage';
import { CategoryPage } from './pages/admin/CategoryPage';
import { NewsEditPage } from './pages/admin/NewsEditPage';
import { NewsPage } from './pages/admin/NewsPage';
import { RecordsPage } from './pages/admin/RecordsPage';
import { RulesPage } from './pages/admin/RulesPage';
import { RuleVersionPage } from './pages/admin/RuleVersionPage';
import { SettingsPage } from './pages/admin/SettingsPage';
import { StaffPage } from './pages/admin/StaffPage';
import { legacyRoutes } from './legacyRoutes';
import { DeleteAccountPage } from './pages/DeleteAccountPage';
import { LoginPage } from './pages/LoginPage';
import { PrivacyPage } from './pages/PrivacyPage';
import { RequestPage } from './pages/RequestPage';
import { RequestsPage } from './pages/RequestsPage';
import { WelcomePage } from './pages/WelcomePage';

export const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  { path: '/welcome', element: <WelcomePage /> },
  { path: '/privacy', element: <PrivacyPage /> },
  { path: '/delete-account', element: <DeleteAccountPage /> },
  ...legacyRoutes,
  {
    element: <RequireConsent />,
    children: [
  {
    element: <RequireStaff />,
    children: [
      {
        element: <AppLayout />,
        children: [
          { index: true, element: <HomeRedirect /> },
          { path: 'requests', element: <RequestsPage /> },
          { path: 'requests/:id', element: <RequestPage /> },
          {
            path: 'admin',
            element: <AdminLayout />,
            children: [
              { index: true, element: <AdminHome /> },
              {
                element: <RequireSuperAdmin />,
                children: [
                  { path: 'categories', element: <CategoriesPage /> },
                  { path: 'categories/new', element: <CategoryPage key="new" /> },
                  { path: 'categories/:id', element: <CategoryPage /> },
                  { path: 'rules', element: <RulesPage /> },
                  { path: 'rules/new', element: <RuleVersionPage key="new" /> },
                  { path: 'rules/:id', element: <RuleVersionPage /> },
                  { path: 'staff', element: <StaffPage /> },
                  { path: 'settings', element: <SettingsPage /> },
                  { path: 'news', element: <NewsPage /> },
                  { path: 'news/new', element: <NewsEditPage key="new" /> },
                  { path: 'news/:id', element: <NewsEditPage /> },
                  { path: 'records', element: <RecordsPage /> },
                  { path: 'audit', element: <AuditPage /> },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
    ],
  },
  { path: '*', element: <Navigate to="/" replace /> },
]);
