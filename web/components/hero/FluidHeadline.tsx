"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import styles from "./Hero.module.css";

const SPRING_K = 0.09;
const DAMPING = 0.80;
const MASS = 1.2;
const CURSOR_RADIUS = 120;
const REPULSION = 7;
const SETTLE_THRESHOLD = 0.05;
const FRAME_DURATION_MS = 1000 / 60;
const MAX_FRAME_DELTA = 2;

type Props = {
  line1: string;
  line2: string;
};

type CharacterState = {
  dx: number;
  dy: number;
  vx: number;
  vy: number;
};

type CharacterPosition = {
  x: number;
  y: number;
};

type PointerPosition = {
  x: number;
  y: number;
  active: boolean;
};

const createCharacterState = (): CharacterState => ({
  dx: 0,
  dy: 0,
  vx: 0,
  vy: 0,
});

const countCharacters = (line: string) =>
  line
    .split(/\s+/)
    .filter(Boolean)
    .reduce((count, word) => count + Array.from(word).length, 0);

export default function FluidHeadline({ line1, line2 }: Props) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const characterElements = useRef<(HTMLSpanElement | null)[]>([]);
  const characterStates = useRef<CharacterState[]>([]);
  const characterPositions = useRef<CharacterPosition[]>([]);
  const pointer = useRef<PointerPosition>({ x: 0, y: 0, active: false });
  const hoverCapable = useRef(false);
  const startAnimationRef = useRef<(() => void) | null>(null);
  const [motionEnabled, setMotionEnabled] = useState(false);

  const characterCount = countCharacters(line1) + countCharacters(line2);

  if (characterStates.current.length !== characterCount) {
    characterStates.current = Array.from(
      { length: characterCount },
      createCharacterState,
    );
    characterPositions.current = Array.from({ length: characterCount }, () => ({
      x: 0,
      y: 0,
    }));
  }

  useEffect(() => {
    if (typeof window.matchMedia !== "function") {
      return;
    }

    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updateMotionPreference = () => {
      setMotionEnabled(!preference.matches);
    };

    updateMotionPreference();
    preference.addEventListener("change", updateMotionPreference);
    return () => {
      preference.removeEventListener("change", updateMotionPreference);
    };
  }, []);

  useEffect(() => {
    if (!motionEnabled) {
      return;
    }

    const heading = headingRef.current;
    if (!heading) {
      return;
    }

    const states = characterStates.current;
    const positions = characterPositions.current;
    const hoverPreference = window.matchMedia(
      "(hover: hover) and (pointer: fine)",
    );
    hoverCapable.current = hoverPreference.matches;

    let frameId: number | null = null;
    let lastFrameTime: number | null = null;
    let isVisible = false;
    let pageIsVisible = !document.hidden;

    const isSettled = () =>
      states.every(
        (state) =>
          Math.abs(state.dx) < SETTLE_THRESHOLD &&
          Math.abs(state.dy) < SETTLE_THRESHOLD &&
          Math.abs(state.vx) < SETTLE_THRESHOLD &&
          Math.abs(state.vy) < SETTLE_THRESHOLD,
      );

    const measureCharacters = () => {
      characterElements.current.forEach((element, index) => {
        const state = states[index];
        if (!element || !state) {
          return;
        }

        const rect = element.getBoundingClientRect();
        positions[index] = {
          x: rect.left + rect.width / 2 - state.dx,
          y: rect.top + rect.height / 2 - state.dy,
        };
      });
    };

    const animate = (timestamp: number) => {
      frameId = null;
      if (!isVisible || !pageIsVisible) {
        lastFrameTime = null;
        return;
      }

      const frameDelta =
        lastFrameTime === null
          ? 1
          : Math.min(
              (timestamp - lastFrameTime) / FRAME_DURATION_MS,
              MAX_FRAME_DELTA,
            );
      lastFrameTime = timestamp;

      const cursor = pointer.current;
      const cursorIsActive = hoverCapable.current && cursor.active;
      const damping = DAMPING ** frameDelta;

      states.forEach((state, index) => {
        const element = characterElements.current[index];
        const position = positions[index];
        if (!element || !position) {
          return;
        }

        let forceX = 0;
        let forceY = 0;

        if (cursorIsActive) {
          const offsetX = position.x + state.dx - cursor.x;
          const offsetY = position.y + state.dy - cursor.y;
          const distance = Math.hypot(offsetX, offsetY);

          if (distance > 0 && distance < CURSOR_RADIUS) {
            const strength = REPULSION * (1 - distance / CURSOR_RADIUS);
            forceX = (offsetX / distance) * strength;
            forceY = (offsetY / distance) * strength;
          }
        }

        state.vx =
          (state.vx +
            ((forceX - SPRING_K * state.dx) / MASS) * frameDelta) *
          damping;
        state.vy =
          (state.vy +
            ((forceY - SPRING_K * state.dy) / MASS) * frameDelta) *
          damping;
        state.dx += state.vx * frameDelta;
        state.dy += state.vy * frameDelta;

        element.style.transform = `translate3d(${state.dx}px, ${state.dy}px, 0)`;
      });

      if (!cursor.active && isSettled()) {
        states.forEach((state, index) => {
          state.dx = 0;
          state.dy = 0;
          state.vx = 0;
          state.vy = 0;
          const element = characterElements.current[index];
          if (element) {
            element.style.transform = "";
          }
        });
        lastFrameTime = null;
        return;
      }

      frameId = requestAnimationFrame(animate);
    };

    const startAnimation = () => {
      if (
        isVisible &&
        pageIsVisible &&
        frameId === null &&
        (pointer.current.active || !isSettled())
      ) {
        frameId = requestAnimationFrame(animate);
      }
    };

    const stopAnimation = () => {
      if (frameId !== null) {
        cancelAnimationFrame(frameId);
        frameId = null;
      }
      lastFrameTime = null;
    };
    startAnimationRef.current = startAnimation;

    const observer = new IntersectionObserver((entries) => {
      const entry = entries[0];
      if (!entry) {
        return;
      }

      isVisible = entry.isIntersecting;
      if (isVisible && pageIsVisible) {
        measureCharacters();
        startAnimation();
      } else {
        stopAnimation();
      }
    });

    const resizeObserver = new ResizeObserver(measureCharacters);
    const handleVisibilityChange = () => {
      pageIsVisible = !document.hidden;
      if (!pageIsVisible) {
        pointer.current.active = false;
        stopAnimation();
      } else {
        measureCharacters();
        startAnimation();
      }
    };
    const handleHoverPreferenceChange = () => {
      hoverCapable.current = hoverPreference.matches;
      pointer.current.active = false;
    };

    measureCharacters();
    observer.observe(heading);
    resizeObserver.observe(heading);
    window.addEventListener("scroll", measureCharacters, { passive: true });
    document.addEventListener("visibilitychange", handleVisibilityChange);
    hoverPreference.addEventListener("change", handleHoverPreferenceChange);

    let disposed = false;
    void document.fonts.ready.then(() => {
      if (!disposed) {
        measureCharacters();
      }
    });

    return () => {
      disposed = true;
      stopAnimation();
      observer.disconnect();
      resizeObserver.disconnect();
      window.removeEventListener("scroll", measureCharacters);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      hoverPreference.removeEventListener(
        "change",
        handleHoverPreferenceChange,
      );
      startAnimationRef.current = null;
      hoverCapable.current = false;
      pointer.current.active = false;
      characterElements.current.forEach((element) => {
        if (element) {
          element.style.transform = "";
        }
      });
      states.forEach((state) => {
        state.dx = 0;
        state.dy = 0;
        state.vx = 0;
        state.vy = 0;
      });
    };
  }, [line1, line2, motionEnabled]);

  const handlePointerMove = (event: ReactPointerEvent<HTMLHeadingElement>) => {
    if (!hoverCapable.current || event.pointerType === "touch") {
      return;
    }

    pointer.current.x = event.clientX;
    pointer.current.y = event.clientY;
    pointer.current.active = true;
    startAnimationRef.current?.();
  };

  const handlePointerEnter = (event: ReactPointerEvent<HTMLHeadingElement>) => {
    handlePointerMove(event);
  };

  const handlePointerLeave = () => {
    pointer.current.active = false;
    startAnimationRef.current?.();
  };

  let nextCharacterIndex = 0;
  const renderWords = (line: string) =>
    line
      .split(/\s+/)
      .filter(Boolean)
      .map((word, wordIndex, words) => (
        <Fragment key={`${word}-${wordIndex}`}>
          <span className={styles.word}>
            {Array.from(word).map((character) => {
              const index = nextCharacterIndex;
              nextCharacterIndex += 1;
              return (
                <span
                  aria-hidden="true"
                  className={
                    motionEnabled
                      ? styles.character
                      : styles.staticCharacter
                  }
                  key={index}
                  ref={(element) => {
                    characterElements.current[index] = element;
                  }}
                >
                  {character}
                </span>
              );
            })}
          </span>
          {wordIndex < words.length - 1 ? " " : null}
        </Fragment>
      ));

  return (
    <>
      <h1
        aria-label={`${line1} ${line2}`}
        className={styles.headline}
        onPointerEnter={handlePointerEnter}
        onPointerLeave={handlePointerLeave}
        onPointerMove={handlePointerMove}
        ref={headingRef}
      >
        <span className={styles.line1}>{renderWords(line1)}</span>
        <span className={styles.line2}>
          <span className={styles.underlinedPhrase}>
            {renderWords(line2)}
            <svg
              aria-hidden="true"
              className={styles.underline}
              fill="none"
              preserveAspectRatio="none"
              stroke="var(--accent)"
              strokeLinecap="round"
              viewBox="0 0 100 8"
              xmlns="http://www.w3.org/2000/svg"
            >
              <path
                d="M1 7 C28 3 70 1 99 5"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          </span>
        </span>
      </h1>
    </>
  );
}
