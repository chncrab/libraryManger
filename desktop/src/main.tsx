import api from "./api";
import type { StartupProgress } from "../shared/types";
import { initializeViewPreferences } from "./store";

function prefersReducedMotion(): boolean {
  const root = document.documentElement;
  return root.hasAttribute("data-reduce-motion")
    || (root.dataset.motionPref !== "0" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

function loadStartupAnimation(screen: HTMLElement | null): void {
  if (!screen || prefersReducedMotion()) return;
  const media = screen.querySelector(".startup-media");
  if (!media) return;

  const animation = new Image();
  animation.className = "startup-animation";
  animation.alt = "";
  animation.draggable = false;
  animation.addEventListener("load", () => {
    if (!media.isConnected || screen.classList.contains("is-complete") || prefersReducedMotion()) return;
    media.append(animation);
    media.classList.add("is-animated");
  }, { once: true });
  animation.src = new URL("../build/startup-logo.webp", import.meta.url).href;
}

function afterFirstPaint(): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    let observer: PerformanceObserver | null = null;

    // 与首帧一并等待启动 Logo 解码；解码失败不阻塞启动。
    const logo = document.querySelector<HTMLImageElement>(".startup-logo");
    const logoReady = logo?.decode ? logo.decode().catch(() => undefined) : Promise.resolve();

    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      observer?.disconnect();
      observer = null;
      resolve();
    };

    // 窗口最小化等情况下绘制事件可能永不触发，用兜底定时器避免永等。
    const timer = window.setTimeout(finish, 1200);

    const paintSeen = () => {
      observer?.disconnect();
      observer = null;
      void logoReady.then(finish);
    };

    // 已有缓冲的首绘条目时立即继续。
    if (performance.getEntriesByName("first-contentful-paint", "paint").length > 0) {
      paintSeen();
      return;
    }

    const supportsPaintObserver = typeof PerformanceObserver !== "undefined"
      && PerformanceObserver.supportedEntryTypes?.includes("paint");
    if (supportsPaintObserver) {
      try {
        observer = new PerformanceObserver((list) => {
          if (list.getEntries().some((entry) => entry.name === "first-contentful-paint")) paintSeen();
        });
        observer.observe({ type: "paint", buffered: true });
        return;
      } catch {
        observer = null;
      }
    }

    // 不支持 paint API 时的轻量回退，仍受上面的兜底定时器保护。
    requestAnimationFrame(() => requestAnimationFrame(paintSeen));
  });
}

/** 轻入口：不带 React/App/主样式，先让内联启动层画出首帧。 */
async function boot() {
  const root = document.getElementById("root");
  const screen = document.getElementById("startup-screen");
  const progress = document.getElementById("startup-progress");
  const status = document.getElementById("startup-status");
  if (!root) return;
  root.inert = true;

  const update = ({ percent, message }: StartupProgress) => {
    progress?.setAttribute("aria-valuenow", String(percent));
    progress?.style.setProperty("--startup-progress", `${percent}%`);
    if (status) status.textContent = message;
  };

  let startupError = "";
  let startupNasError = "";
  let hasLibrary = false;

  let stopProgress: (() => void) | undefined;
  try {
    stopProgress = api.onStartupProgress(update);
    await afterFirstPaint();
    loadStartupAnimation(screen);

    // 界面模块与开库同时进行；启动层始终先于二者可见。
    const [appModule, library] = await Promise.allSettled([
      import("./renderApp"),
      api.startLibrary(),
      initializeViewPreferences()
    ]);

    if (library.status === "fulfilled") {
      startupError = library.value.error;
      startupNasError = library.value.nasError || "";
      hasLibrary = library.value.hasLibrary;
    } else {
      console.error("[startup]", library.reason);
      startupError = "启动时无法打开书库，请重新选择书库。";
    }

    if (appModule.status === "rejected") {
      console.error("[startup] 界面模块加载失败", appModule.reason);
      update({ percent: 100, message: "界面加载失败，请重新启动应用" });
      return;
    }

    update({ percent: 90, message: hasLibrary ? "正在读取书目…" : "正在准备书库选择页…" });

    const finishStartup = () => {
      if (!root.inert) return;
      update({ percent: 100, message: hasLibrary ? "书库已就绪" : "请选择书库" });
      root.inert = false;
      requestAnimationFrame(() => api.startupPresented());
      if (!screen) return;
      screen.setAttribute("aria-hidden", "true");
      if (prefersReducedMotion()) {
        screen.remove();
        return;
      }
      screen.classList.add("is-complete");
      window.setTimeout(() => screen.remove(), 300);
    };

    appModule.value.mountApp({ startupError, startupNasError, onStartupReady: finishStartup });
  } catch (error) {
    console.error("[startup]", error);
    update({ percent: 100, message: "启动失败，请重新启动应用" });
  } finally {
    stopProgress?.();
  }
}

void boot();
