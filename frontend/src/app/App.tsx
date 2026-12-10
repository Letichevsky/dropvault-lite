import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createBrowserRouter, Link, Outlet, RouterProvider } from 'react-router';
import { ApiError } from '../api/client';
import { LoginPage } from '../auth/LoginPage';
import { RequireAuth } from '../auth/RequireAuth';
import { OffersPage } from '../offers/OffersPage';
import { PaymentReturnPage } from '../payments/PaymentReturnPage';
import { PurchasesPage } from '../purchases/PurchasesPage';
import { ReservationPage } from '../reservations/ReservationPage';
import { LiveProvider } from '../live/LiveProvider';
import { HomePage } from '../pages/HomePage';
import { Header } from '../ui/Header';

function Layout() {
  return (
    <div className="min-h-screen">
      {/* First focusable element: keyboard users can jump past the header. */}
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-ink-100 focus:px-3 focus:py-2 focus:text-ink-950"
      >
        Skip to content
      </a>
      <Header />
      <main id="main" tabIndex={-1} className="mx-auto max-w-7xl px-4 py-8 outline-none">
        <Outlet />
      </main>
    </div>
  );
}

function NotFound() {
  return (
    <div className="mt-16 text-center">
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <Link to="/" className="mt-4 inline-block text-accent-400 underline">
        Back to the drops
      </Link>
    </div>
  );
}

const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: '/', element: <HomePage /> },
      { path: '/offers', element: <OffersPage /> },
      { path: '/login', element: <LoginPage /> },
      {
        path: '/reservations/:id',
        element: (
          <RequireAuth>
            <ReservationPage />
          </RequireAuth>
        ),
      },
      // The provider's return URL (APP_ORIGIN/checkout/return).
      {
        path: '/checkout/return',
        element: (
          <RequireAuth>
            <PaymentReturnPage />
          </RequireAuth>
        ),
      },
      {
        path: '/purchases',
        element: (
          <RequireAuth>
            <PurchasesPage />
          </RequireAuth>
        ),
      },
      {
        path: '/admin',
        // Loaded on demand: players never download the admin code.
        lazy: async () => {
          const { AdminPage } = await import('../admin/AdminPage');
          return {
            element: (
              <RequireAuth admin>
                <AdminPage />
              </RequireAuth>
            ),
          };
        },
      },
      { path: '*', element: <NotFound /> },
    ],
  },
]);

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Client errors (4xx) are answers; retry only network and server errors.
        retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
        refetchOnWindowFocus: false,
      },
    },
  });
}

export function App({ queryClient }: { queryClient: QueryClient }) {
  return (
    <QueryClientProvider client={queryClient}>
      <LiveProvider>
        <RouterProvider router={router} />
      </LiveProvider>
    </QueryClientProvider>
  );
}
