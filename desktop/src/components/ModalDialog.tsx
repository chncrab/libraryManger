import { forwardRef, useLayoutEffect, useRef, type ComponentPropsWithoutRef, type MouseEvent } from "react";

export interface ModalDialogProps extends Omit<ComponentPropsWithoutRef<"dialog">, "open" | "onCancel"> {
  open?: boolean;
  onClose: () => void;
  /** 为 false 时禁用 Esc 与遮罩空白处点击关闭（如正在提交保存） */
  dismissible?: boolean;
  /** 点击弹窗矩形外侧的遮罩空白区是否关闭，默认开启 */
  closeOnBackdrop?: boolean;
}

function isOutsideDialog(event: MouseEvent<HTMLDialogElement>): boolean {
  if (event.target !== event.currentTarget) return false;
  const rect = event.currentTarget.getBoundingClientRect();
  return (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  );
}

/**
 * 统一原生模态 <dialog>：集中处理 showModal/close 生命周期、Esc 取消保护与遮罩空白点击关闭。
 */
const ModalDialog = forwardRef<HTMLDialogElement, ModalDialogProps>(function ModalDialog(
  {
    open = true,
    onClose,
    dismissible = true,
    closeOnBackdrop = true,
    onPointerDown,
    onClick,
    children,
    ...rest
  },
  forwardedRef
) {
  const innerRef = useRef<HTMLDialogElement | null>(null);
  const backdropPress = useRef(false);

  const assignRef = (node: HTMLDialogElement | null) => {
    innerRef.current = node;
    if (typeof forwardedRef === "function") forwardedRef(node);
    else if (forwardedRef) forwardedRef.current = node;
  };

  useLayoutEffect(() => {
    const node = innerRef.current;
    if (!node) return;
    if (open && !node.open) node.showModal();
    else if (!open && node.open) node.close();
  }, [open]);

  useLayoutEffect(() => () => {
    const node = innerRef.current;
    if (node?.open) node.close();
  }, []);

  return (
    <dialog
      {...rest}
      ref={assignRef}
      onPointerDown={(event) => {
        backdropPress.current = closeOnBackdrop && isOutsideDialog(event);
        onPointerDown?.(event);
      }}
      onClick={(event) => {
        const startedOutside = backdropPress.current;
        backdropPress.current = false;
        if (closeOnBackdrop && dismissible && startedOutside && isOutsideDialog(event)) {
          onClose();
          return;
        }
        onClick?.(event);
      }}
      onCancel={(event) => {
        event.preventDefault();
        if (dismissible) onClose();
      }}
    >
      {children}
    </dialog>
  );
});

export default ModalDialog;
