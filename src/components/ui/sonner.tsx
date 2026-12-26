import { useSyncExternalStore } from "react";
import { resolvedTheme, subscribeTheme } from "@/lib/theme";
import { Toaster as Sonner, toast } from "sonner";

type ToasterProps = React.ComponentProps<typeof Sonner>;

const Toaster = ({ ...props }: ToasterProps) => {
  const theme = useSyncExternalStore(subscribeTheme, resolvedTheme, resolvedTheme);

  return (
    <Sonner
      theme={theme}
      className="toaster group"
      toastOptions={{
        // `!`: Sonner's own stylesheet isn't in a cascade layer, so it beats
        // Tailwind's utilities, which are.
        classNames: {
          toast: "bg-background! text-foreground! border-border! shadow-lg!",
          description: "text-muted-foreground!",
          actionButton: "bg-primary-fill! text-primary-foreground!",
          cancelButton: "bg-muted! text-muted-foreground!",
        },
      }}
      {...props}
    />
  );
};

export { Toaster, toast };
