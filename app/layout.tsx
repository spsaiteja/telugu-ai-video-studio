import type { Metadata, Viewport } from "next";
import { Noto_Sans_Telugu } from "next/font/google";
import "./globals.css";

const notoSansTelugu = Noto_Sans_Telugu({
  subsets: ["telugu", "latin"],
  weight: ["400", "600", "700"],
  display: "swap",
  variable: "--font-noto-telugu",
});

export const metadata: Metadata = {
  title: "తెలుగు AI వీడియో స్టూడియో | Telugu AI Video Studio",
  description:
    "Private cloud-only Telugu motion-comic video studio.",
  manifest: "/manifest.json",
  icons: {
    icon: "/icons/icon.svg",
    apple: "/icons/icon.svg",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#d95d1e",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="te" className={notoSansTelugu.variable}>
      <body className="min-h-screen font-sans antialiased">{children}</body>
    </html>
  );
}
