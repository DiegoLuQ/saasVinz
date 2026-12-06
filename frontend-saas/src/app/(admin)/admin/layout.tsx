import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Panel privado del SuperAdmin: título fijo y fuera de los buscadores (el SEO de vinzer.cl está en
// app/(public)/vinzer/page.tsx).
export const metadata: Metadata = {
  title: "Vinzer · Panel de administración",
  robots: { index: false, follow: false },
};

import { AdminProviders } from "./providers";

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <div className={`${geistSans.variable} ${geistMono.variable} antialiased min-h-screen`}>
      <AdminProviders>
        {children}
      </AdminProviders>
    </div>
  );
}


