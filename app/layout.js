import './globals.css';

export const metadata = {
  title: 'Canadian Check — is it actually made in Canada?',
  description:
    'Search groceries and household products sold in Canada by real CFIA origin tiers: Product of Canada, Made in Canada, or only packaged here.',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en-CA">
      <body>{children}</body>
    </html>
  );
}
