// ============================================================================
// File: main.tsx
// Description: Frontend entry point mounting the React application or the
//              lightweight system tray popup view based on URL query params.
// ============================================================================

import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { TrayMenuPopup } from "./components/layout/TrayMenuPopup";
import { ErrorBoundary } from "./components/common/ErrorBoundary";
import { I18nProvider } from "./i18n";
import "./App.css";

const isTrayMenuView =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("view") === "tray-menu";

if (isTrayMenuView) {
  document.documentElement.classList.add("tray-menu-root");
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary scope="root">
      <I18nProvider>{isTrayMenuView ? <TrayMenuPopup /> : <App />}</I18nProvider>
    </ErrorBoundary>
  </React.StrictMode>,
);
