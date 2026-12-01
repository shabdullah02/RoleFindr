import styles from "./LandingSections.module.css";

const sections = [
  { id: "features", title: "Features" },
  { id: "pricing", title: "Pricing" },
  { id: "resumeiq", title: "ResumeIQ" },
  { id: "faq", title: "FAQ" },
];

export default function LandingSections() {
  return (
    <div className={styles.sections}>
      {sections.map(({ id, title }) => (
        <section
          aria-labelledby={`${id}-heading`}
          className={styles.section}
          id={id}
          key={id}
        >
          <h2 className={styles.heading} id={`${id}-heading`}>
            {title}
          </h2>
          <p className={styles.comingSoon}>Coming soon.</p>
        </section>
      ))}
    </div>
  );
}
