import { useEffect } from "react";

const windows = ".cadmin, .reading-dialog, .isbn-dialog, .bpick, .csrch, .cfm, .new-book-drawer";
const headers = ".cad-h, .cfm-t, .dh, header";
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

export default function useFloatingWindows() {
  useEffect(() => {
    let drag: { node: HTMLElement; rect: DOMRect; id: number; x: number; y: number; resize: boolean } | undefined;
    const corner = 16;

    function stop(event: PointerEvent) {
      if (drag?.id !== event.pointerId) return;
      const { node, id } = drag;
      drag = undefined;
      node.classList.remove("floating-window-dragging");
      if (node.hasPointerCapture(id)) node.releasePointerCapture(id);
    }

    function begin(event: PointerEvent) {
      if (event.button !== 0 || !event.isPrimary || !(event.target instanceof Element)) return;
      const node = event.target.closest<HTMLElement>(windows);
      if (!node) return;
      const rect = node.getBoundingClientRect();
      const inside = event.clientX >= rect.left && event.clientX <= rect.right &&
        event.clientY >= rect.top && event.clientY <= rect.bottom;
      const resize = inside && event.clientX >= rect.right - corner && event.clientY >= rect.bottom - corner;
      const header = event.target.closest(headers);
      const interactive = event.target.closest("button, input, select, textarea, a, label, [role=button]");
      if (!inside || interactive || (!resize && (!header || header.parentElement !== node))) return;
      event.preventDefault();
      node.setPointerCapture(event.pointerId);
      node.classList.add("floating-window-dragging");
      drag = { node, rect, id: event.pointerId, x: event.clientX, y: event.clientY, resize };
    }

    function move(event: PointerEvent) {
      if (drag?.id !== event.pointerId) return;
      const { node, rect, resize } = drag;
      const x = event.clientX - drag.x;
      const y = event.clientY - drag.y;
      const viewportWidth = document.documentElement.clientWidth;
      const viewportHeight = document.documentElement.clientHeight;
      const left = resize ? rect.left : clamp(rect.left + x, 0, viewportWidth - rect.width);
      const top = resize ? rect.top : clamp(rect.top + y, 24, viewportHeight - rect.height);
      const width = resize ? clamp(rect.width + x, 310, viewportWidth - left - 3) : rect.width;
      const minHeight = node.classList.contains("cfm") ? 112 : 210;
      const height = resize ? clamp(rect.height + y, minHeight, viewportHeight - top - 3) : rect.height;
      node.classList.add("floating-window-adjusted");
      Object.assign(node.style, { left: left + "px", top: top + "px", width: width + "px", height: height + "px" });
    }

    function fit() {
      for (const node of document.querySelectorAll<HTMLElement>(".floating-window-adjusted")) {
        const viewportWidth = document.documentElement.clientWidth;
        const viewportHeight = document.documentElement.clientHeight;
        const width = Math.min(parseFloat(node.style.width), viewportWidth);
        const height = Math.min(parseFloat(node.style.height), viewportHeight - 24);
        Object.assign(node.style, {
          left: clamp(parseFloat(node.style.left), 0, viewportWidth - width) + "px",
          top: clamp(parseFloat(node.style.top), 24, viewportHeight - height) + "px",
          width: width + "px", height: height + "px"
        });
      }
    }

    document.addEventListener("pointerdown", begin, true);
    document.addEventListener("pointermove", move, true);
    document.addEventListener("pointerup", stop, true);
    document.addEventListener("pointercancel", stop, true);
    document.addEventListener("lostpointercapture", stop, true);
    window.addEventListener("resize", fit);
    return () => {
      document.removeEventListener("pointerdown", begin, true);
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("pointerup", stop, true);
      document.removeEventListener("pointercancel", stop, true);
      document.removeEventListener("lostpointercapture", stop, true);
      window.removeEventListener("resize", fit);
    };
  }, []);
}
