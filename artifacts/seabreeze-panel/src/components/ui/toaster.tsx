import {
  Toast,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
} from '@/components/ui/toast';
import { useToasts } from '@/hooks/use-toast';

export function Toaster() {
  const toasts = useToasts();

  return (
    <ToastProvider>
      {toasts.map(function ({ id, title, description, action, placement: _placement, ...props }) {
        return (
          <Toast key={id} {...props}>
            <div className="grid gap-1">
              {title && <ToastTitle>{title}</ToastTitle>}
              {description && (
                <ToastDescription>{description}</ToastDescription>
              )}
            </div>
            {action}
            <ToastClose />
          </Toast>
        );
      })}
      <ToastViewport className={toasts.some(t => t.placement === "top-start")
        ? "sm:bottom-auto sm:top-0 sm:left-0 sm:right-auto md:max-w-[360px] p-2 pointer-events-none" : undefined} />
    </ToastProvider>
  );
}
