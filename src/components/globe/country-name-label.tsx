import { Html } from '@react-three/drei';
import { useThree } from '@react-three/fiber';
import { useRef, type RefObject } from 'react';
import type { Camera, Object3D } from 'three';

import type { IndexedCountry } from '@/lib/country-at-point';
import type { CountryRings } from '@/lib/country-outlines';

import { prefersReducedMotion } from '../use-prefers-reduced-motion';
import { lensUniforms } from './country-lens';
import {
  labelPosition,
  namedEntry,
  pickVisibleCountry,
  type ScreenBounds,
} from './country-name-pick';
import { holdsName, type HoverPointer, type PickNamedCountry } from './hover-pointer';

// The lifted canvas extends behind the opaque chart sheet.
function visibleGlobeBounds(canvas: HTMLCanvasElement, sheet: Element | null): ScreenBounds {
  const canvasRect = canvas.getBoundingClientRect();
  const sheetTop = sheet ? sheet.getBoundingClientRect().top : window.innerHeight;
  return {
    left: -canvasRect.left,
    top: -canvasRect.top,
    right: window.innerWidth - canvasRect.left,
    bottom: Math.min(window.innerHeight, sheetTop) - canvasRect.top,
  };
}

interface CountryNameLabelProps {
  selectedCode: string | null;
  hoverable: boolean;
  allowCentreLabel: boolean;
  byIsoRings: Map<number, CountryRings>;
  index: readonly IndexedCountry[];
  pickRef: RefObject<PickNamedCountry | null>;
  hoverRef: RefObject<HoverPointer>;
  onHoverChange: (code: string | null) => void;
}

export function CountryNameLabel({
  selectedCode,
  hoverable,
  allowCentreLabel,
  byIsoRings,
  index,
  pickRef,
  hoverRef,
  onHoverChange,
}: CountryNameLabelProps) {
  const selected = namedEntry(selectedCode, byIsoRings);
  const tag = useRef<HTMLSpanElement>(null);
  const markerRef = useRef<HTMLSpanElement>(null);
  const rippleRef = useRef<HTMLSpanElement>(null);
  const hasRippled = useRef(false);
  const canvas = useThree((state) => state.gl.domElement);
  const sheetRef = useRef<Element | null>(null);
  const reported = useRef<string | null>(null);

  // Update the name as drei positions it so it never spends a frame on the previous country.
  function placeLabel(_: Object3D, camera: Camera, size: { width: number; height: number }) {
    if (!sheetRef.current?.isConnected) {
      sheetRef.current = document.querySelector('[data-testid="chart-sheet"]');
    }
    const readBounds = () => visibleGlobeBounds(canvas, sheetRef.current);
    const bounds = readBounds();
    const magnify = lensUniforms.uLensMagnify.value;
    // The sheet can move the canvas between the last hover frame and a press.
    const pick = (x: number, y: number, area = readBounds()) =>
      pickVisibleCountry(camera, size, index, magnify, area, x + area.left, y + area.top);
    pickRef.current = hoverable ? pick : null;
    const hover = hoverRef.current;
    const { cursor } = hover;
    const code = hoverable && cursor ? pick(cursor.x, cursor.y, bounds) : null;
    if (reported.current !== code) {
      reported.current = code;
      onHoverChange(code);
    }

    const label = tag.current;
    const marker = markerRef.current;
    if (!label || !marker) return [0, 0];
    const hovered = !holdsName(hover) && code ? namedEntry(code, byIsoRings) : null;
    const entry = hovered ?? selected;
    const changed = entry && label.textContent !== entry.country.name;
    if (changed) label.textContent = entry.country.name;
    const fallback =
      hovered && cursor
        ? { x: cursor.x + bounds.left, y: cursor.y + bounds.top }
        : allowCentreLabel
          ? 'centre'
          : null;
    const placement = entry && labelPosition(entry, camera, size, magnify, bounds, fallback, label);
    label.style.visibility = placement ? 'visible' : 'hidden';
    if (changed || !placement) hasRippled.current = false;
    if (placement?.marker && !hasRippled.current) {
      hasRippled.current = true;
      if (!prefersReducedMotion()) {
        rippleRef.current?.animate?.(
          [
            { transform: 'scale(1)', opacity: 1 },
            { transform: 'scale(2)', opacity: 0 },
          ],
          { duration: 700, easing: 'ease-out' },
        );
      }
    }
    marker.toggleAttribute('hidden', !placement?.marker);
    if (placement?.marker) {
      const [x, y] = placement.marker;
      const [left, top] = placement.name;
      marker.style.transform = `translate(${x - left}px, ${y - top}px)`;
    }
    return placement?.name ?? [0, 0];
  }

  return (
    <Html calculatePosition={placeLabel} wrapperClass="pointer-events-none">
      <span
        aria-hidden="true"
        ref={markerRef}
        hidden
        className="absolute size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border border-sunrise-bright bg-sunrise/15 shadow-glow-accent ring-1 ring-void/70"
      >
        <span
          ref={rippleRef}
          className="absolute inset-0 rounded-full border border-sunrise opacity-0 motion-reduce:hidden"
        />
        <span className="absolute inset-1 rounded-full bg-sunrise ring-1 ring-void" />
      </span>
      <span
        ref={tag}
        data-testid="country-name-label"
        style={{ visibility: 'hidden' }}
        className="absolute -translate-x-1/2 -translate-y-1/2 text-micro font-semibold tracking-[0.14em] whitespace-nowrap text-fg-1 uppercase select-none [text-shadow:0_0_2px_var(--color-void),0_0_6px_var(--color-void),0_0_12px_rgba(5,6,8,0.9)]"
      />
    </Html>
  );
}
