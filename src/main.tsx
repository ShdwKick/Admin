import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { Toaster } from "./components/ui/toaster";
import { initTheme } from "./lib/theme";
import "./styles/tokens.css";

// До первой отрисовки: тема на первом кадре, а не после загрузки.
initTheme();

createRoot(document.getElementById("app")!).render(
  <StrictMode>
    <App />
    {/* Тосты живут вне маршрутизатора: их зовут и из экранов, и из опроса. */}
    <Toaster />
  </StrictMode>,
);
