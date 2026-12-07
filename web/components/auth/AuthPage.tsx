import Link from "next/link";
import { BRAND_NAME } from "@/lib/brand";
import AuthWorkspace from "./AuthWorkspace";
import styles from "./AuthPage.module.css";

type Props = {
  title: string;
};

export default function AuthPage({ title }: Props) {
  return (
    <main className={styles.page}>
      <Link className={styles.homeLink} href="/">
        {BRAND_NAME}
      </Link>
      <h1 className={styles.heading}>{title}</h1>
      <AuthWorkspace />
    </main>
  );
}
