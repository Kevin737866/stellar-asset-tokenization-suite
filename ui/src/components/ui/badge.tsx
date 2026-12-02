import React from 'react';

type BadgeProps = React.HTMLAttributes<HTMLSpanElement> & {
  variant?: 'default' | 'secondary' | 'destructive' | 'outline';
};

const variants: Record<NonNullable<BadgeProps['variant']>, string> = {
  default: 'border-transparent bg-blue-600 text-white',
  secondary: 'border-transparent bg-gray-100 text-gray-900 dark:bg-gray-800 dark:text-gray-100',
  destructive: 'border-transparent bg-red-600 text-white',
  outline: 'border-gray-300 text-gray-900 dark:border-gray-700 dark:text-gray-100',
};

export function Badge({ className = '', variant = 'default', ...props }: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${variants[variant]} ${className}`}
      {...props}
    />
  );
}
