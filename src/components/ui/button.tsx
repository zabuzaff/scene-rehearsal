import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

const buttonVariants = cva('glass-button', {
  variants: {
    variant: {
      primary: 'glass-button-primary',
      secondary: 'glass-button-secondary',
      ghost: 'glass-button-ghost',
    },
  },
  defaultVariants: { variant: 'secondary' },
});

type ButtonProps = ComponentProps<'button'> &
  VariantProps<typeof buttonVariants>;

export function Button({
  className,
  variant,
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(buttonVariants({ variant }), className)}
      {...props}
    />
  );
}

export function CopyButton({
  copy,
  children,
  ...props
}: Omit<ButtonProps, 'onClick'> & {
  copy: () => Promise<boolean>;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <Button
      {...props}
      data-copied={copied || undefined}
      onClick={async (event) => {
        event.stopPropagation();
        if (!(await copy())) return;
        setCopied(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), 1400);
      }}
    >
      {copied ? (
        <>
          <Check size={14} /> Copied
        </>
      ) : (
        children
      )}
    </Button>
  );
}
