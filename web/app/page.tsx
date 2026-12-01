import { AuthSessionProvider } from "@/components/auth/AuthSessionProvider";
import Navbar from "@/components/Navbar";
import LogoMarquee from "@/components/LogoMarquee";
import Hero from "@/components/hero/Hero";
import LandingSections from "@/components/landing/LandingSections";

export default function Home() {
  return (
    <AuthSessionProvider>
      <Navbar />
      <Hero />
      <LogoMarquee />
      <LandingSections />
    </AuthSessionProvider>
  );
}