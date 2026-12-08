import type { Metadata } from "next";
import "./globals.css";
import { AuthProvider } from "@/lib/auth-context";
import AppShellWrapper from "@/components/AppShellWrapper";

export const metadata: Metadata = {
  title: "Ai-personalcallassistant — Personal AI Call Assistant",
  description:
    "Answer incoming calls, record voicemails, schedule permitted calls in IST, and talk naturally with AI in English, Hindi, and Kannada.",
  icons: {
    icon: "/icon.svg",
    shortcut: "/favicon.ico",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen flex flex-col bg-slate-50 text-slate-900 dark:bg-[#090d16] dark:text-slate-100 antialiased transition-colors duration-200">
        <AuthProvider>
          <AppShellWrapper>{children}</AppShellWrapper>
        </AuthProvider>
      </body>
    </html>
  );
}
