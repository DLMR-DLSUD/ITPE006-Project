import type { Metadata } from "next";
import { Geist_Mono, Nunito } from "next/font/google";
import "./globals.css";
import { SessionProvider } from "@/components/session";
import { AppNav } from "@/components/app-nav";

const nunito = Nunito({
  variable: "--font-nunito", 
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "AI-HAS · IT Helpdesk Assistant",
  description: "AI-powered helpdesk with grounded answers, confirmed actions and human handoff.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${nunito.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        <SessionProvider>
          <AppNav />
          {children}
        </SessionProvider>
      </body>
    </html>
  );
}
