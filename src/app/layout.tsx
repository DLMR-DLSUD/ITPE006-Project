import type { Metadata, Viewport } from "next";
import { Geist_Mono, Google_Sans, Inter } from "next/font/google";
import "./globals.css";
import { SessionProvider } from "@/components/session";
import { AppShell } from "@/components/app-shell";
import { THEME_SCRIPT } from "@/lib/theme-script";

const googleSans = Google_Sans({
  variable: "--font-google-sans",
  subsets: ["latin"],
  weight: ["400", "500", "700"],
});

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "AI-HAS IT · IT Helpdesk Assistant",
  description: "AI-powered IT helpdesk with grounded answers, confirmed actions and human handoff.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#141110" },
  ],
  colorScheme: "light dark",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // data-theme is corrected by THEME_SCRIPT before paint, hence suppressHydrationWarning
    <html lang="en" data-theme="light" suppressHydrationWarning className={`${googleSans.variable} ${inter.variable} ${geistMono.variable} h-full antialiased`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="flex min-h-full flex-col">
        <SessionProvider>
          <AppShell>{children}</AppShell>
        </SessionProvider>
      </body>
    </html>
  );
}
