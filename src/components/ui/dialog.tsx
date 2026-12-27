import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { BEHIND, keepPlace, Open, Opener, SURFACE, useShown } from "@/components/ui/floating";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";

const Dialog = (props: React.ComponentProps<typeof DialogPrimitive.Root>) => (
  <Open.Provider value={props.open}><DialogPrimitive.Root {...props} /></Open.Provider>
);

const DialogContent = ({ className, children, ...props }: Omit<React.ComponentProps<typeof DialogPrimitive.Content>, "ref">) => {
  const hadRef = React.useRef<HTMLElement>(null);
  const shown = useShown(children);
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className={BEHIND} />
      <DialogPrimitive.Content
        ref={keepPlace}
        onCloseAutoFocus={e => { e.preventDefault(); hadRef.current?.focus(); }}
        className={cn(SURFACE, "max-w-lg", className)}
        {...props}
      >
        <Opener hadRef={hadRef} />
        {shown}
        <DialogPrimitive.Close asChild>
          <Button variant="quiet" size="icon" aria-label={t('common.close')} className="absolute top-3 right-3"><X /></Button>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
};

/** Clear of the button that closes it. */
const DialogHeader = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div className={cn("min-w-0 shrink-0 space-y-1 pr-6", className)} {...props} />
);

/** What's between the title and the buttons. It scrolls when the window is too
 * small for all of it, and the buttons stay in view. There's always room for its
 * scroll bar (6px), or opening more in it would shift everything sideways. */
const DialogBody = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div className={cn("cut-line -mx-6 -my-1 min-h-0 overflow-y-scroll py-1 pr-4.5 pl-6", className)} {...props} />
);

/** Its buttons, the main one last. */
const DialogFooter = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div className={cn("flex min-w-0 shrink-0 items-center justify-end gap-2", className)} {...props} />
);

const DialogTitle = ({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) => (
  <DialogPrimitive.Title className={cn("text-lg font-semibold tracking-tight wrap-break-word", className)} {...props} />
);

const DialogDescription = ({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Description>) => (
  <DialogPrimitive.Description className={cn("text-sm text-pretty text-muted-foreground", className)} {...props} />
);

export { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle };
