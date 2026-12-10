import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import ProcessingNotifier from "@/components/ProcessingNotifier";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "DocChat",
  description: "Ask questions about your own documents, with sources for every answer.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        {children}
        <ProcessingNotifier />
      </body>
    </html>
  );
}
