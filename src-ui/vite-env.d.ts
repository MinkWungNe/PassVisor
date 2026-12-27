// ============================================================================
// File: vite-env.d.ts
// Description: Vite client type references and global Window bridge declarations
//              for build-time version metadata and Android WebView hooks.
// ============================================================================

/// <reference types="vite/client" />

declare const __APP_VERSION__: string;

interface Window {
  AndroidInsets?: {
    getTopInset?: () => number;
    setLightSystemBars?: (isLight: boolean) => void;
  };
  __passvisorHandleBack?: () => boolean;
}
