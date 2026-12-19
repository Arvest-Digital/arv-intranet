import { Toast } from '@base-ui/react/toast';
import { CircleCheckIcon, TriangleAlertIcon, XIcon } from 'lucide-react';
import { cn } from '~/shared/lib/utils';

// Toasts (owner, 2026-12-19): how a change ended, at the bottom right, instead of a line above the
// page. Base UI's Toast, the toolkit under our shadcn components (shadcn's own `toast` is
// deprecated for sonner, which would bring two packages). One manager for the app, so any screen
// calls `toast.done(...)` without a hook; `<Toaster />` in the root layout draws them.

const manager = Toast.createToastManager();

/** What a toast says: saved, or why a change was refused. */
export type ToastTone = 'done' | 'refused';

/** «Saved» goes after 5 s; a refusal stays until dismissed: it says why the change went back. */
const DONE_TIMEOUT = 5000;

function show(tone: ToastTone, text: string, onClose?: () => void) {
  // One at a time, as the line above the page was: the newest says how the last change ended.
  manager.close();
  return manager.add({
    type: tone,
    description: text,
    timeout: tone === 'done' ? DONE_TIMEOUT : 0,
    priority: tone === 'refused' ? 'high' : 'low',
    ...(onClose ? { onClose } : {}),
  });
}

export const toast = {
  done: (text: string, options: { onClose?: () => void } = {}) =>
    show('done', text, options.onClose),
  refused: (text: string) => show('refused', text),
  /** Closes every toast, or the one with `id`. */
  dismiss: (id?: string) => manager.close(id),
};

/** The toasts' place, bottom right, above everything (a floating layer, so it has a shadow). */
export function Toaster() {
  return (
    <Toast.Provider toastManager={manager} limit={3}>
      <Toast.Portal>
        <Toast.Viewport
          data-slot="toaster"
          className="fixed right-4 bottom-4 z-50 flex w-[360px] max-w-[calc(100vw-2rem)] flex-col-reverse gap-2 outline-none"
        >
          <ToastList />
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  );
}

function ToastList() {
  const { toasts } = Toast.useToastManager();
  return toasts.map((item) => {
    const refused = item.type === 'refused';
    const Icon = refused ? TriangleAlertIcon : CircleCheckIcon;
    return (
      <Toast.Root
        key={item.id}
        toast={item}
        data-slot="toast"
        data-tone={item.type}
        className={cn(
          'rounded-lg border bg-popover text-sm text-popover-foreground shadow-lg outline-none',
          'transition-[opacity,translate] duration-150 ease-out motion-reduce:transition-none',
          'data-[starting-style]:translate-y-2 data-[starting-style]:opacity-0',
          'data-[ending-style]:translate-y-2 data-[ending-style]:opacity-0 data-[limited]:hidden',
          'focus-visible:ring-3 focus-visible:ring-ring/30',
          refused ? 'border-destructive/40' : 'border-border',
        )}
      >
        <Toast.Content className="flex items-start gap-2.5 py-3 pr-2 pl-4">
          <Icon
            aria-hidden="true"
            className={cn('mt-0.5 size-4 shrink-0', refused && 'text-destructive')}
          />
          <Toast.Description
            className={cn('min-w-0 flex-1 py-px', refused && 'text-destructive')}
          />
          <Toast.Close
            aria-label="Dismiss"
            className="-my-1 inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors duration-150 ease-out hover:bg-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/30"
          >
            <XIcon aria-hidden="true" className="size-4" />
          </Toast.Close>
        </Toast.Content>
      </Toast.Root>
    );
  });
}
