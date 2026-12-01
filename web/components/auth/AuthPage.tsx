import Link from "next/link";
import { BRAND_NAME } from "@/lib/brand";
import AuthWorkspace from "./AuthWorkspace";
import styles from "./AuthPage.module.css";

type AuthMode = "login" | "signup";

type Props = {
  title: string;
  initialMode: AuthMode;
  authOnly?: boolean;
};

export default function AuthPage({
  title,
  initialMode,
  authOnly = false,
}: Props) {
  return (
    <main className={styles.page}>
      <Link className={styles.homeLink} href="/">
        {BRAND_NAME}
      </Link>
      <h1 className={styles.heading}>{title}</h1>
      <AuthWorkspace initialMode={initialMode} authOnly={authOnly} />
    </main>
  );
}
