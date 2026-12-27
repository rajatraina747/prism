import * as React from "react";
import * as AlertDialogPrimitive from "@radix-ui/react-alert-dialog";

import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { BEHIND, keepPlace, Open, Opener, SURFACE, useShown } from "@/components/ui/floating";

const AlertDialog = (props: React.ComponentProps<typeof AlertDialogPrimitive.Root>) => (
  <Open.Provider value={props.open}><AlertDialogPrimitive.Root {...props} /></Open.Provider>
);

const AlertDialogContent = ({ className, children, ...props }: Omit<React.ComponentProps<typeof AlertDialogPrimitive.Content>, "ref">) => {
  const hadRef = React.useRef<HTMLElement>(null);
  const shown = useShown(children);
  return (
    <AlertDialogPrimitive.Portal>
      <AlertDialogPrimitive.Overlay className={BEHIND} />
      <AlertDialogPrimitive.Content
        ref={keepPlace}
        onCloseAutoFocus={e => { e.preventDefault(); hadRef.current?.focus(); }}
        className={cn(SURFACE, "max-w-lg", className)}
        {...props}
      >
        <Opener hadRef={hadRef} />
        {shown}
      </AlertDialogPrimitive.Content>
    </AlertDialogPrimitive.Portal>
  );
};

const AlertDialogHeader = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div className={cn("min-w-0 space-y-1", className)} {...props} />
);

const AlertDialogFooter = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div className={cn("flex min-w-0 shrink-0 items-center justify-end gap-2", className)} {...props} />
);

const AlertDialogTitle = ({ className, ...props }: React.ComponentProps<typeof AlertDialogPrimitive.Title>) => (
  <AlertDialogPrimitive.Title className={cn("text-lg font-semibold tracking-tight wrap-break-word", className)} {...props} />
);

const AlertDialogDescription = ({ className, ...props }: React.ComponentProps<typeof AlertDialogPrimitive.Description>) => (
  <AlertDialogPrimitive.Description className={cn("text-sm text-pretty text-muted-foreground", className)} {...props} />
);

const AlertDialogAction = ({ className, ...props }: React.ComponentProps<typeof AlertDialogPrimitive.Action>) => (
  <AlertDialogPrimitive.Action className={cn(buttonVariants({ variant: "primary" }), className)} {...props} />
);

const AlertDialogCancel = ({ className, ...props }: React.ComponentProps<typeof AlertDialogPrimitive.Cancel>) => (
  <AlertDialogPrimitive.Cancel className={cn(buttonVariants(), className)} {...props} />
);

export {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
};
