import { TooltipProvider } from "../full-app/ui/Tooltip";
import React from "react";
import ReactDOM from "react-dom/client";
import { MotionConfig } from "motion/react";
import RemoteApp from "./RemoteApp";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <MotionConfig reducedMotion="user">
      <TooltipProvider><RemoteApp /></TooltipProvider>
    </MotionConfig>
  </React.StrictMode>,
);
