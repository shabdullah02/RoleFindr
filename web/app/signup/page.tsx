import LandingPage from "@/components/LandingPage";
import AuthModalLauncher from "@/components/auth/AuthModalLauncher";

export default function SignupPage() {
  return (
    <>
      <LandingPage />
      <AuthModalLauncher mode="signup" />
    </>
  );
}
