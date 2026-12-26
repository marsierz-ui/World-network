import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from './features/auth/AuthProvider';
import { App } from './App';
import { loadCityDataset } from './lib/geocode';
import { captureInvite } from './features/card/invite';
// Imported for its side effect: paints the stored theme before React mounts.
import './lib/theme';
// Shared xTrails Liquid Glass material; index.css tunes it (--lg-* tokens) after.
import './components/liquid-glass.css';
import './components/liquid-glass.js';
import './index.css';
// Shared xTrails motion (smooth buttons, pointer light); loaded after index.css.
import './components/motion';
import { startSpeed } from './lib/speed';
import { loadSupportButton } from './features/support/support';

captureInvite();

// The xTrails help desk's button on crowd.xtrails.net; elsewhere the old feedback button stays.
loadSupportButton();
startSpeed();

// Enrich geocoder with the full GeoNames set if scripts/build-cities.mjs was run.
void loadCityDataset();

// Register the PWA service worker in production builds (skipped in dev to avoid HMR caching).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL })
      .catch(() => {});
  });
}

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, retry: 1 } },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter basename={import.meta.env.BASE_URL}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
