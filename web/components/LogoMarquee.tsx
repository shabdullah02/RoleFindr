import Image from "next/image";

const logos = [
  { label: "LinkedIn", file: "linkedin" },
  { label: "Indeed", file: "indeed" },
  { label: "Greenhouse", file: "greenhouse" },
  { label: "Lever", file: "lever" },
  { label: "Ashby", file: "ashby" },
  { label: "Rozee.pk", file: "rozee", soon: true },
] as const;

function LogoList({ duplicate = false }: { duplicate?: boolean }) {
  return (
    <ul
      aria-hidden={duplicate || undefined}
      className="logo-marquee__group"
    >
      {logos.map((logo) => (
        <li className="logo-marquee__item" key={logo.label}>
          <Image
            alt={logo.label}
            className="logo-marquee__logo"
            height={28}
            src={`/logos/${logo.file}.svg`}
            unoptimized
            width={120}
          />
          {"soon" in logo ? (
            <span className="logo-marquee__soon">Soon</span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export default function LogoMarquee() {
  return (
    <>
      <style>{`
        .logo-marquee .logo-marquee__item {
          opacity: 1;
        }

        .logo-marquee__logo {
          display: block;
          width: auto;
          height: 28px;
          filter: grayscale(1);
          opacity: 0.55;
          object-fit: contain;
          transition: opacity 200ms ease;
        }

        .logo-marquee .logo-marquee__item:hover .logo-marquee__logo {
          opacity: 1;
        }

        @media (prefers-reduced-motion: reduce) {
          .logo-marquee__logo {
            transition: none;
          }
        }
      `}</style>
      <section
        aria-labelledby="logo-marquee-label"
        className="logo-marquee"
      >
        <p className="logo-marquee__label" id="logo-marquee-label">
          Pulling roles from
        </p>
        <div className="logo-marquee__row">
          <div className="logo-marquee__track">
            <LogoList />
            <LogoList duplicate />
          </div>
        </div>
      </section>
    </>
  );
}
