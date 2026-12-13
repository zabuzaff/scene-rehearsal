import type { ComponentProps } from 'react';
import { X } from 'lucide-react';
import { Dialog as Primitive } from 'radix-ui';
import { cn } from '@/lib/utils';

export const Dialog = Primitive.Root;
export const DialogTitle = Primitive.Title;
export const DialogTrigger = Primitive.Trigger;
export const DialogDescription = Primitive.Description;

export function DialogContent({
  className,
  children,
  ...props
}: ComponentProps<typeof Primitive.Content>) {
  return (
    <Primitive.Portal container={document.body}>
      <Primitive.Overlay className="glass-overlay" />
      <Primitive.Content
        {...props}
        className={cn('floating-glass glass-dialog', className)}
      >
        {children}
      </Primitive.Content>
    </Primitive.Portal>
  );
}

export function GlassClose(
  props: Omit<ComponentProps<typeof Primitive.Close>, 'children'>,
) {
  return (
    <Primitive.Close
      aria-label="Close"
      {...props}
      className={cn('glass-close', props.className)}
    >
      <X size={17} aria-hidden="true" />
    </Primitive.Close>
  );
}
