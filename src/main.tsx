import { Component, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

declare global {
  interface Window {
    __deferredPWAInstallPrompt?: Event | null;
  }
}

// Détection Flexbox gap pour vieux navigateurs Smart TV (LG Wisdom / Opera Tablet / WebKit ancien)
try {
  const flexProbe = document.createElement('div');
  flexProbe.style.display = 'flex';
  flexProbe.style.flexDirection = 'column';
  flexProbe.style.rowGap = '1px';
  flexProbe.style.position = 'absolute';
  flexProbe.style.visibility = 'hidden';
  flexProbe.appendChild(document.createElement('div'));
  flexProbe.appendChild(document.createElement('div'));
  document.body.appendChild(flexProbe);
  const hasFlexGap = flexProbe.scrollHeight === 1;
  flexProbe.parentNode?.removeChild(flexProbe);
  if (!hasFlexGap) {
    document.documentElement.classList.add('no-flex-gap');
  }
} catch {
  // Ignore on restricted DOM
}

// Polyfills for older Smart TV WebViews (Samsung Tizen, LG WebOS, Android TV, Silk, Vewd)
if (!Array.prototype.at) {
  Array.prototype.at = function <T>(this: T[], index: number): T | undefined {
    const n = Math.trunc(index) || 0;
    const k = n < 0 ? this.length + n : n;
    return k < 0 || k >= this.length ? undefined : this[k];
  };
}

if (!String.prototype.replaceAll) {
  (String.prototype as unknown as { replaceAll: (search: string | RegExp, replaceValue: string | ((substring: string, ...args: unknown[]) => string)) => string }).replaceAll = function (
    this: string,
    search: string | RegExp,
    replaceValue: string | ((substring: string, ...args: unknown[]) => string)
  ): string {
    if (search instanceof RegExp) {
      return this.replace(search, replaceValue as string);
    }
    if (typeof replaceValue === 'function') {
      return this.split(search).join(replaceValue(search));
    }
    return this.split(search).join(replaceValue);
  };
}

if (!(Object as unknown as { hasOwn?: unknown }).hasOwn) {
  (Object as unknown as { hasOwn: (o: object, p: PropertyKey) => boolean }).hasOwn = (o, p) =>
    Object.prototype.hasOwnProperty.call(o, p);
}

try {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    window.__deferredPWAInstallPrompt = e;
    window.dispatchEvent(new Event('pwa-prompt-ready'));
  });
  window.addEventListener('appinstalled', () => {
    window.__deferredPWAInstallPrompt = null;
  });
} catch {
  // Ignore on browsers without CustomEvent / PWA install prompt
}

if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  if (import.meta.env.DEV) {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => {
        regs.forEach((r) => {
          void r.unregister();
        });
      })
      .catch(() => {});
  } else if (window.isSecureContext) {
    try {
      registerSW({
        immediate: true,
        onRegisterError() {
          // Ignore SW errors on restricted TV browsers
        },
      });
    } catch {
      // Never block app boot if SW fails
    }
  }
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error?.message || 'Erreur inattendue' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[GloryGraphic TV ErrorBoundary]', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            minHeight: '100vh',
            backgroundColor: '#0A0E14',
            color: '#F1F5F9',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px',
            textAlign: 'center',
            fontFamily: 'sans-serif',
          }}
        >
          <h1 style={{ fontSize: '22px', fontWeight: 700, marginBottom: '8px' }}>
            Glory<span style={{ color: '#22D3EE' }}>Graphic</span> TV
          </h1>
          <p style={{ fontSize: '14px', color: '#CBD5E1', maxWidth: '420px', marginBottom: '16px' }}>
            Votre navigateur TV a rencontré une erreur d’affichage ({this.state.message}).
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              padding: '10px 20px',
              borderRadius: '8px',
              backgroundColor: '#22D3EE',
              color: '#0A0E14',
              fontWeight: 700,
              border: 'none',
              cursor: 'pointer',
            }}
          >
            Recharger la page
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  );
}
