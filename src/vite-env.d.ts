/// <reference types="vite/client" />

interface Window {
  AndroidInsets?: {
    getTopInset?: () => number;
    setLightSystemBars?: (isLight: boolean) => void;
  };
  __passvisorHandleBack?: () => boolean;
}
