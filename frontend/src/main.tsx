import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { ModelProvider } from "./hooks/useModel";
import { ToastProvider } from "./hooks/useToast";
import "./index.css";
import "./product.css";
import "./experience.css";
import "./app-panels.css";
import "./studio.css";
import "./agent-workspace.css";
import "./interaction-polish.css";
import { MotionConfig } from "framer-motion";
import { Refusal } from "./lib/request";
import { startRoutePreloading } from "./lib/routeChunks";

startRoutePreloading();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // A refusal stays one.
      retry: (failures, error) => failures < 1 && !(error instanceof Refusal && error.status < 500),
      staleTime: 1000 * 60 * 5, // 5 minutes
    },
  },
});

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root element #root not found in document");
}

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion="user">
        <ToastProvider>
          <BrowserRouter>
            <ModelProvider>
              <App />
            </ModelProvider>
          </BrowserRouter>
        </ToastProvider>
      </MotionConfig>
    </QueryClientProvider>
  </React.StrictMode>,
);
