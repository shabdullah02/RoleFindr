import Navbar from "@/components/Navbar";
import LogoMarquee from "@/components/LogoMarquee";
import Hero from "@/components/hero/Hero";
import LandingSections from "@/components/landing/LandingSections";

export default function LandingPage() {
  return (
    <>
      <Navbar />
      <Hero />
      <LogoMarquee />
      <LandingSections />
    </>
  );
}
