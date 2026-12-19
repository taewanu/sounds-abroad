import { Html } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useRef, type RefObject } from 'react';
import { type Camera, type Object3D, Vector3 } from 'three';

import type { IndexedCountry } from '@/lib/country-at-point';
import type { CountryRings } from '@/lib/country-outlines';

import { lensUniforms } from './country-lens';
import {
  inScreenBounds,
  namedEntry,
  type NamedCountry,
  projectLabelPoint,
  type ScreenBounds,
  visibleCountryName,
} from './country-name-pick';
import type { PickNamedCountry } from './hover-pointer';
import { pickHoverCountry } from './spin-select';

const anchorAt = new Vector3();

// Projects a tag where the lens draws its land. It runs as drei projects the tag, with
// that frame's camera, so the name never trails the magnified land.
function lensedScreenPosition(
  el: Object3D,
  camera: Camera,
  size: { width: number; height: number },
): [number, number] {
  anchorAt.setFromMatrixPosition(el.matrixWorld);
  return projectLabelPoint(anchorAt, camera, size, lensUniforms.uLensMagnify.value);
}

// The uncovered part of the viewport in canvas-local pixels: the canvas rises with
// --globe-lift while the opaque chart sheet covers its bottom edge.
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
  hoveredCode: string | null;
  selectedCode: string | null;
  selectedHoldsName: boolean;
  byIsoRings: Map<number, CountryRings>;
  index: readonly IndexedCountry[];
  pickRef: RefObject<PickNamedCountry | null>;
}

// Names a country on its land, away from its borders, rather than at the capital
// the globe centres on.
export function CountryNameLabel({
  hoveredCode,
  selectedCode,
  selectedHoldsName,
  byIsoRings,
  index,
  pickRef,
}: CountryNameLabelProps) {
  const selected = namedEntry(selectedCode, byIsoRings);
  const hoveredEntry = namedEntry(hoveredCode, byIsoRings);
  // Hovering the selected country reuses its tag rather than mounting a second one.
  const hovered = hoveredEntry?.country.code === selectedCode ? null : hoveredEntry;
  const selectedRef = useRef<HTMLSpanElement>(null);
  const hoveredRef = useRef<HTMLSpanElement>(null);
  const sheetRef = useRef<Element | null>(null);

  // Which name shows depends on the camera and sheet position, so each frame toggles
  // the two labels directly rather than re-rendering.
  useFrame(({ camera, gl, size }) => {
    if (!sheetRef.current?.isConnected) {
      sheetRef.current = document.querySelector('[data-testid="chart-sheet"]');
    }
    camera.updateMatrixWorld();
    const bounds = visibleGlobeBounds(gl.domElement, sheetRef.current);
    const inBounds = (anchor: Vector3) =>
      inScreenBounds(
        projectLabelPoint(anchor, camera, size, lensUniforms.uLensMagnify.value),
        bounds,
      );
    // drei mounts a new tag's text in a later task, so the selected name stays until it lands.
    const { visible, targetAt } = visibleCountryName(
      hoveredEntry,
      selected,
      camera.position,
      selectedHoldsName,
      { hovered: hoveredRef.current !== null, selected: selectedRef.current !== null },
      inBounds,
    );
    setVisible(selectedRef, visible !== null && visible === selected);
    setVisible(hoveredRef, visible !== null && visible === hovered);
    pickRef.current = (x, y) => {
      const rect = gl.domElement.getBoundingClientRect();
      return targetAt(
        pickHoverCountry(
          camera,
          size.width,
          size.height,
          x - rect.left,
          y - rect.top,
          index,
          lensUniforms.uLensMagnify.value,
        ),
      );
    };
  });

  return (
    <>
      {selected && <NameTag entry={selected} tagRef={selectedRef} />}
      {hovered && <NameTag entry={hovered} tagRef={hoveredRef} />}
    </>
  );
}

function setVisible(ref: RefObject<HTMLSpanElement | null>, visible: boolean) {
  if (ref.current) ref.current.style.visibility = visible ? 'visible' : 'hidden';
}

interface NameTagProps {
  entry: NamedCountry;
  tagRef: RefObject<HTMLSpanElement | null>;
}

function NameTag({ entry, tagRef }: NameTagProps) {
  return (
    // drei applies its pointerEvents prop only in transform mode, so the wrapper
    // class keeps a press on the label falling through to the globe canvas.
    <Html
      position={entry.anchor}
      calculatePosition={lensedScreenPosition}
      wrapperClass="pointer-events-none"
    >
      <span
        ref={tagRef}
        data-testid="country-name-label"
        // Hidden until the first frame decides which name shows and whether it faces the camera.
        style={{ visibility: 'hidden' }}
        className="absolute -translate-x-1/2 -translate-y-1/2 text-micro font-semibold tracking-[0.14em] whitespace-nowrap text-fg-1 uppercase select-none [text-shadow:0_0_2px_var(--color-void),0_0_6px_var(--color-void),0_0_12px_rgba(5,6,8,0.9)]"
      >
        {entry.country.name}
      </span>
    </Html>
  );
}
