import React from 'react';

type AlertProps = React.HTMLAttributes<HTMLDivElement> & {
  variant?: 'default' | 'destructive';
};

export function Alert({ className = '', variant = 'default', ...props }: AlertProps) {
  const variantClass =
    variant === 'destructive'
      ? 'border-red-300 text-red-900 dark:border-red-800 dark:text-red-200'
      : 'border-gray-200 text-gray-900 dark:border-gray-800 dark:text-gray-100';

  return (
    <div
      role="alert"
      className={`relative w-full rounded-lg border p-4 ${variantClass} ${className}`}
      {...props}
    />
  );
}

export function AlertDescription({ className = '', ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={`text-sm [&_p]:leading-relaxed ${className}`} {...props} />;
}
