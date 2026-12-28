import React from 'react';

export const metadata = {
  title: 'Stellar RWA Tokenization Suite',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
