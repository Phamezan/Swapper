import { Toast } from "radix-ui";
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { X } from "@/components/icons/lucide";
import { ErrorIcon, InfoIcon, SuccessIcon, WarningIcon } from "./icons";
import { TOAST_DURATION, pushToast, toastAutoDismisses, type ToastItem, type ToastTone } from "./toastQueue";
import "./toast.css";

const icons = { info: InfoIcon, success: SuccessIcon, warn: WarningIcon, error: ErrorIcon };

export type ToastInput = { tone?: ToastTone; title: string; action?: ToastItem["action"] };
type PushToast = (toast: ToastInput) => void;
type QueuedToast = ToastItem & { open: boolean };

// No-op outside a provider, so previews and tests without one still render.
const ToastContext = createContext<PushToast>(() => {});

/** Queue a toast: newest on top, at most three visible. */
export function useToast() {
  return useContext(ToastContext);
}

const REMOVE_MS = 220;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<QueuedToast[]>([]);
  const nextId = useRef(1);
  const closing = useRef(new Set<number>());

  const dismiss = useCallback((id: number) => {
    if (closing.current.has(id)) return;
    closing.current.add(id);
    setToasts((list) => list.map((item) => (item.id === id ? { ...item, open: false } : item)));
    window.setTimeout(() => {
      closing.current.delete(id);
      setToasts((list) => list.filter((item) => item.id !== id));
    }, REMOVE_MS);
  }, []);

  const push = useCallback<PushToast>((input) => {
    const id = nextId.current++;
    const item: QueuedToast = { id, tone: input.tone ?? "info", title: input.title, action: input.action, open: true };
    setToasts((list) => pushToast(list, item));
  }, []);

  return (
    <ToastContext.Provider value={push}>
      <Toast.Provider swipeDirection="right" duration={TOAST_DURATION} label="Swapper notifications">
        {children}
        <Toast.Viewport className="toast-viewport" label="Notifications">
          {toasts.map((item) => {
            const Icon = icons[item.tone];
            return (
              <Toast.Root
                key={item.id}
                className={`toast-root is-${item.tone}`}
                open={item.open}
                duration={toastAutoDismisses(item.tone, Boolean(item.action)) ? TOAST_DURATION : Infinity}
                onOpenChange={(open) => { if (!open) dismiss(item.id); }}
              >
                <Icon size={16} aria-hidden />
                <Toast.Title className="toast-title">{item.title}</Toast.Title>
                {item.action && (
                  <Toast.Action className="toast-action" altText={item.action.label} onClick={item.action.onClick}>
                    {item.action.label}
                  </Toast.Action>
                )}
                <Toast.Close className="toast-close" aria-label="Dismiss notification">
                  <X size={14} aria-hidden />
                </Toast.Close>
              </Toast.Root>
            );
          })}
        </Toast.Viewport>
      </Toast.Provider>
    </ToastContext.Provider>
  );
}
