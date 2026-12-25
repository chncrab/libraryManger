import { useEffect } from "react";
import ModalDialog from "./ModalDialog";

interface Props {
  text: string;
  okText?: string;
  danger?: boolean;
  /** 需要在原生 <dialog> 顶层之上展示时开启（例如 ActivityPanel 内部二次确认） */
  topLayer?: boolean;
  onOk: () => void;
  onCancel: () => void;
}

/* 二次确认，和右键菜单同一套配色。不用原生 confirm，原生框在 Electron 里样式割裂 */
export default function Confirm({ text, okText = "删除", danger = true, topLayer = false, onOk, onCancel }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        onOk();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onOk, onCancel]);

  const body = (
    <>
      <div className="cfm-t">{text}</div>
      <div className="cfm-b">
        <button type="button" className="mini" onClick={onCancel}>
          取消
        </button>
        <button type="button" className={"mini " + (danger ? "danger" : "primary")} onClick={onOk}>
          {okText}
        </button>
      </div>
    </>
  );

  if (topLayer) {
    return (
      <ModalDialog className="cfm cfm-modal" onClose={onCancel} aria-label="确认操作">
        {body}
      </ModalDialog>
    );
  }

  return (
    <>
      <div className="mask on" onClick={onCancel} />
      <div className="cfm">{body}</div>
    </>
  );
}
