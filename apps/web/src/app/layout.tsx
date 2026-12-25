import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Twiggy Genie — Agentic Food Ordering & Remote MCP Platform',
  description:
    'Order food conversationally across 6 Indian cities with code-enforced allergen, diet, budget, and prompt-injection guardrails over MCP SDK v2.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
