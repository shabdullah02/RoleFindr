import { BRAND_NAME } from "@/lib/brand";
import CursorTrail from "./CursorTrail";
import HeroAction from "./HeroAction";
import FluidHeadline from "./FluidHeadline";
import styles from "./Hero.module.css";

export default function Hero() {
  return (
    <div className={styles.hero} data-hero="">
      <CursorTrail />

      <div className={styles.decorationRight} aria-hidden="true">
        <div className="float-slow">
          <svg
            className={styles.decorationArtwork}
            fill="none"
            stroke="var(--ink)"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
            viewBox="0 0 120 120"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path d="M59 22 C80 21 97 38 96 59 C96 80 79 97 58 96 C37 96 21 79 22 58 C22 38 39 23 59 22 Z" />
            <path d="M59 42 C69 41 77 49 76 59 C76 69 68 77 58 76 C48 76 41 68 42 58 C42 49 49 42 59 42 Z" />
            <circle
              cx="59"
              cy="59"
              fill="var(--ink)"
              r="2.5"
            />
            <path d="M74 44 C83 34 92 25 101 17 M89 17 L101 17 L101 29" />
          </svg>
        </div>
      </div>
      <div className={styles.decorationLeft} aria-hidden="true">
        <div className="float-slow">
          <svg
            className={styles.decorationArtwork}
            fill="none"
            stroke="var(--ink)"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
            viewBox="0 0 120 120"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path d="M18 98 C39 66 66 39 101 21 C92 61 66 89 18 98 Z" />
            <path d="M20 96 C49 82 75 55 99 23" />
          </svg>
        </div>
      </div>

      <main className={styles.content}>
        <p className={styles.badge}>
          Career intelligence — not another job board
        </p>

        <FluidHeadline
          line1="The job market,"
          line2="watched for you."
        />

        <p className={styles.subcopy}>
          {BRAND_NAME} is your own personalized, smart career agent. It searches
          the worldwide job market, hand-picks the roles actually worth your
          time based on <strong>what you want</strong>, and keeps watch after
          you stop looking — so your next move finds you.
        </p>

        <HeroAction />
      </main>

      <footer className={styles.footer}>
        Early members get a chance to be selected for our{" "}
        <strong>closed Beta</strong> — and put {BRAND_NAME} to work before
        anyone else.
      </footer>
    </div>
  );
}
