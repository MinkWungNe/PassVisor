/// <reference types="vite/client" />

declare const __APP_VERSION__: string;

interface Window {
  AndroidInsets?: {
    getTopInset?: () => number;
    setLightSystemBars?: (isLight: boolean) => void;
  };
  __passvisorHandleBack?: () => boolean;
}
