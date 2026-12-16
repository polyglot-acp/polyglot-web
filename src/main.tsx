import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import "katex/dist/katex.min.css";
import "./styles/tokens.css";
import "./styles/tailwind.css";
import "./styles/app.css";
import "./styles/transcript.css";
import "./styles/turn-graph.css";
import { App } from "./App";
import { ErrorBoundary } from "./core/ui/ErrorBoundary";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
