"use client";

/**
 * Renders an eased custom cursor and short-lived accent balls while the hero is visible.
 * CTA links use the native hand cursor; touch and reduced-motion keep the native cursor.
 */
import { createPortal } from "react-dom";
import { useEffect, useRef, useState } from "react";
import styles from "./CursorTrail.module.css";

const BALL_LIFETIME_MS = 450;
const CLICK_FEEDBACK_MS = 150;
const CURSOR_EASING = 0.22;
const MAX_BALLS = 60;
const MAX_SPAWNS_PER_FRAME = 2;
const BALL_MIN = 10;
const BALL_MAX = 20;
const SPAWN_DISTANCE = 16;

type Point = {
  x: number;
  y: number;
};

type Ball = {
  el: HTMLDivElement;
  x: number;
  y: number;
  size: number;
  born: number;
};

export default function CursorTrail() {
  const cursorRef = useRef<HTMLDivElement>(null);
  const cursorPosition = useRef<Point>({ x: 0, y: 0 });
  const pointerTarget = useRef<Point>({ x: 0, y: 0 });
  const hasPointerTarget = useRef(false);
  const cursorScale = useRef(1);
  const pressedUntil = useRef(0);
  const trailPosition = useRef<Point | null>(null);
  const distanceToNextBall = useRef(SPAWN_DISTANCE);
  const pendingPoints = useRef<Point[]>([]);
  const balls = useRef<Ball[]>([]);
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") {
      return;
    }

    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    );
    const hoverCapable = window.matchMedia("(hover: hover)");
    const finePointer = window.matchMedia("(pointer: fine)");
    const updateEnabled = () => {
      setEnabled(
        !reducedMotion.matches &&
          hoverCapable.matches &&
          finePointer.matches &&
          navigator.maxTouchPoints === 0,
      );
    };

    updateEnabled();
    reducedMotion.addEventListener("change", updateEnabled);
    hoverCapable.addEventListener("change", updateEnabled);
    finePointer.addEventListener("change", updateEnabled);
    return () => {
      reducedMotion.removeEventListener("change", updateEnabled);
      hoverCapable.removeEventListener("change", updateEnabled);
      finePointer.removeEventListener("change", updateEnabled);
    };
  }, []);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    const cursor = cursorRef.current;
    const hero = document.querySelector<HTMLElement>("[data-hero]");
    if (!cursor || !hero) {
      return;
    }

    const queuedPoints = pendingPoints.current;
    const liveBalls = balls.current;
    let frameId: number | null = null;
    let heroIsVisible = false;
    let pageIsVisible = !document.hidden;

    const stopLoop = () => {
      if (frameId !== null) {
        cancelAnimationFrame(frameId);
        frameId = null;
      }
    };

    const removeBalls = () => {
      liveBalls.forEach((ball) => ball.el.remove());
      liveBalls.length = 0;
    };

    const resetTrailPath = () => {
      queuedPoints.length = 0;
      trailPosition.current = hasPointerTarget.current
        ? { ...pointerTarget.current }
        : null;
      distanceToNextBall.current = SPAWN_DISTANCE;
    };

    const spawnBall = (point: Point, born: number) => {
      if (liveBalls.length >= MAX_BALLS) {
        return;
      }

      const size =
        BALL_MIN + Math.random() * (BALL_MAX - BALL_MIN);
      const element = document.createElement("div");
      element.className = styles.trailBall;
      element.setAttribute("aria-hidden", "true");
      element.style.width = `${size}px`;
      element.style.height = `${size}px`;
      document.body.appendChild(element);
      liveBalls.push({
        el: element,
        x: point.x,
        y: point.y,
        size,
        born,
      });
    };

    const animate = (timestamp: number) => {
      frameId = null;
      if (!heroIsVisible || !pageIsVisible) {
        return;
      }

      const position = cursorPosition.current;
      const target = pointerTarget.current;
      if (hasPointerTarget.current) {
        position.x += (target.x - position.x) * CURSOR_EASING;
        position.y += (target.y - position.y) * CURSOR_EASING;
      }

      const targetScale = timestamp < pressedUntil.current ? 0.7 : 1;
      cursorScale.current +=
        (targetScale - cursorScale.current) * CURSOR_EASING;
      if (Math.abs(targetScale - cursorScale.current) < 0.001) {
        cursorScale.current = targetScale;
      }
      cursor.style.transform =
        `translate3d(-50%, -50%, 0) ` +
        `translate3d(${position.x}px, ${position.y}px, 0) ` +
        `scale(${cursorScale.current})`;

      let spawnCount = 0;
      while (queuedPoints.length > 0) {
        const endpoint = queuedPoints[0];
        const start = trailPosition.current;
        if (!start) {
          trailPosition.current = endpoint;
          queuedPoints.shift();
          continue;
        }

        const dx = endpoint.x - start.x;
        const dy = endpoint.y - start.y;
        const segmentLength = Math.hypot(dx, dy);
        if (segmentLength === 0) {
          trailPosition.current = endpoint;
          queuedPoints.shift();
          continue;
        }

        if (segmentLength < distanceToNextBall.current) {
          distanceToNextBall.current -= segmentLength;
          trailPosition.current = endpoint;
          queuedPoints.shift();
          continue;
        }

        const ratio = distanceToNextBall.current / segmentLength;
        const ballPosition = {
          x: start.x + dx * ratio,
          y: start.y + dy * ratio,
        };
        spawnBall(ballPosition, timestamp);
        trailPosition.current = ballPosition;
        distanceToNextBall.current = SPAWN_DISTANCE;
        spawnCount += 1;
        if (spawnCount >= MAX_SPAWNS_PER_FRAME) {
          break;
        }
      }

      for (let index = liveBalls.length - 1; index >= 0; index -= 1) {
        const ball = liveBalls[index];
        const age = timestamp - ball.born;
        if (age >= BALL_LIFETIME_MS) {
          ball.el.remove();
          liveBalls.splice(index, 1);
          continue;
        }

        const scale = 1 - age / BALL_LIFETIME_MS;
        ball.el.style.transform =
          `translate3d(-50%, -50%, 0) ` +
          `translate3d(${ball.x}px, ${ball.y}px, 0) scale(${scale})`;
        ball.el.style.opacity = `${0.7 * scale}`;
      }

      const positionSettled =
        !hasPointerTarget.current ||
        (Math.abs(target.x - position.x) < 0.05 &&
          Math.abs(target.y - position.y) < 0.05);
      const scaleSettled = cursorScale.current === targetScale;
      if (
        queuedPoints.length > 0 ||
        liveBalls.length > 0 ||
        !positionSettled ||
        !scaleSettled ||
        timestamp < pressedUntil.current
      ) {
        frameId = requestAnimationFrame(animate);
      }
    };

    const startLoop = () => {
      if (heroIsVisible && pageIsVisible && frameId === null) {
        frameId = requestAnimationFrame(animate);
      }
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") {
        return;
      }

      const point = { x: event.clientX, y: event.clientY };
      pointerTarget.current = point;
      hasPointerTarget.current = true;
      const isCta = event.target instanceof Element &&
        event.target.closest(".rolefindr-cta") !== null;
      if (isCta) {
        queuedPoints.length = 0;
        trailPosition.current = point;
        distanceToNextBall.current = SPAWN_DISTANCE;
        removeBalls();
      } else if (heroIsVisible && pageIsVisible) {
        queuedPoints.push(point);
      } else {
        resetTrailPath();
      }
      startLoop();
    };

    const handlePointerDown = () => {
      pressedUntil.current = performance.now() + CLICK_FEEDBACK_MS;
      startLoop();
    };

    const handleVisibilityChange = () => {
      pageIsVisible = !document.hidden;
      if (pageIsVisible) {
        resetTrailPath();
        startLoop();
      } else {
        stopLoop();
      }
    };

    const observer = new IntersectionObserver((entries) => {
      const entry = entries[0];
      if (!entry) {
        return;
      }

      heroIsVisible = entry.isIntersecting;
      if (heroIsVisible) {
        resetTrailPath();
        startLoop();
      } else {
        stopLoop();
        resetTrailPath();
        removeBalls();
      }
    });

    document.documentElement.classList.add("custom-cursor");
    observer.observe(hero);
    window.addEventListener("pointermove", handlePointerMove, {
      passive: true,
    });
    window.addEventListener("pointerdown", handlePointerDown, {
      passive: true,
    });
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      stopLoop();
      observer.disconnect();
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      document.documentElement.classList.remove("custom-cursor");
      queuedPoints.length = 0;
      removeBalls();
      cursor.style.transform = "";
    };
  }, [enabled]);

  if (!enabled || typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div aria-hidden="true" className={styles.cursor} ref={cursorRef} />,
    document.body,
  );
}
