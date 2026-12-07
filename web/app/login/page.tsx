import LandingPage from "@/components/LandingPage";
import AuthModalLauncher from "@/components/auth/AuthModalLauncher";

export default function LoginPage() {
  return (
    <>
      <LandingPage />
      <AuthModalLauncher mode="login" />
    </>
  );
}
