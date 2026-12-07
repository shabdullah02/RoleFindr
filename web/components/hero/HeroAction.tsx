"use client";

import Link from "next/link";
import { useAuthModal } from "@/components/auth/AuthModalContext";
import { useAuthSession } from "@/components/auth/AuthSessionProvider";
import styles from "./Hero.module.css";

export default function HeroAction() {
  const isSignedIn = useAuthSession() === "signed-in";
  const { openAuth } = useAuthModal();

  return isSignedIn ? (
    <Link className={styles.getStarted} href="/app">
      Open app
    </Link>
  ) : (
    <button
      className={`${styles.getStarted} rolefindr-cta`}
      onClick={(event) => openAuth("signup", event.currentTarget)}
      type="button"
    >
      Get Started
    </button>
  );
}
