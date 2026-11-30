import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";

interface MountOptions {
  startupError: string;
  onStartupReady: () => void;
}

/** 延迟加载的界面入口：主样式与 App 只在这一层引入。 */
export function mountApp({ startupError, onStartupReady }: MountOptions): void {
  const root = document.getElementById("root");
  if (!root) throw new Error("启动失败：找不到应用根节点");
  createRoot(root).render(
    <React.StrictMode>
      <App startupError={startupError} onStartupReady={onStartupReady} />
    </React.StrictMode>
  );
}
