import React from "react";
import ReactDOM from "react-dom/client";
import { MotionConfig } from "motion/react";
import App from "./App";
import { TooltipProvider } from "./full-app/ui/Tooltip";
import { ToastProvider } from "./full-app/ui/Toast";
import { disableDefaultContextMenu } from "./lib/disableContextMenu";
import { startOnlineRetry } from "./lib/retry";

disableDefaultContextMenu();
startOnlineRetry();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <MotionConfig reducedMotion="user">
      <TooltipProvider>
        <ToastProvider>
          <App />
        </ToastProvider>
      </TooltipProvider>
    </MotionConfig>
  </React.StrictMode>,
);
