import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import ProcessingNotifier from "@/components/ProcessingNotifier";
import { THEME_SCRIPT } from "@/components/theme";
import { Toaster } from "@/components/toast";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: { default: "DocChat: ask your documents", template: "%s · DocChat" },
  description: "Ask questions about your own documents. Every answer cites the page it came from.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0b0f" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The theme class is set by THEME_SCRIPT before hydration, so React must not complain about it.
    <html lang="en" suppressHydrationWarning className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="flex min-h-full flex-col">
        {children}
        <ProcessingNotifier />
        <Toaster />
      </body>
    </html>
  );
}
