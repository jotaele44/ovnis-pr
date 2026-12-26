import React from "react";
import { useToast } from "@/components/ui/use-toast";
import { useLocale } from "@/lib/locale";
import {
  Toast,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
} from "@/components/ui/toast";

export function Toaster() {
  const { toasts } = useToast();
  const { t } = useLocale();

  return (
    <ToastProvider>
      {toasts.map(function ({ id, title, description, action, open, onOpenChange, ...props }) {
        if (!open) return null;
        return (
          <Toast key={id} {...props}>
            <div className="grid gap-1">
              {title && <ToastTitle>{title}</ToastTitle>}
              {description && (
                <ToastDescription>{description}</ToastDescription>
              )}
            </div>
            {action}
            <ToastClose aria-label={t("toast.dismiss")} onClick={() => onOpenChange(false)} />
          </Toast>
        );
      })}
      <ToastViewport />
    </ToastProvider>
  );
}
