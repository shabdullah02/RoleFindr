import { Fraunces, Inter } from "next/font/google";
import { AuthModalProvider } from "@/components/auth/AuthModalContext";
import { AuthSessionProvider } from "@/components/auth/AuthSessionProvider";
import "../styles/tokens.css";

const fraunces = Fraunces({
  subsets: ["latin"],
  variable: "--font-fraunces",
});

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
});

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${fraunces.variable} ${inter.variable}`}>
      <body>
        <AuthSessionProvider>
          <AuthModalProvider>{children}</AuthModalProvider>
        </AuthSessionProvider>
      </body>
    </html>
  );
}