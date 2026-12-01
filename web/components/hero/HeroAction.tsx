"use client";

import Link from "next/link";
import { useAuthSession } from "@/components/auth/AuthSessionProvider";
import styles from "./Hero.module.css";

export default function HeroAction() {
  const isSignedIn = useAuthSession() === "signed-in";

  return (
    <Link
      className={`${styles.getStarted} rolefindr-cta`}
      href={isSignedIn ? "/app" : "/signup"}
    >
      {isSignedIn ? "Open app" : "Get Started"}
    </Link>
  );
}
