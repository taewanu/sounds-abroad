'use client';

import { Canvas, useThree } from '@react-three/fiber';
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PerspectiveCamera } from 'three';

import { SONGS_CHART } from '@/lib/chart-ref';
import { chartPath, countryCodeFromPath } from '@/lib/chart-url';
import { COUNTRIES } from '@/lib/countries';
import { type IndexedCountry, indexCountryRings } from '@/lib/country-at-point';
import type { CountryOutlines } from '@/lib/country-outlines';
import { addVisited, pickShuffleCountry } from '@/lib/fairness-draw';
import { globeChartStore, useGlobeChart } from '@/lib/globe-chart-store';
import { getCountryOutlinesPromise } from '@/lib/topo-loader';
import { tourBridge } from '@/lib/tour-bridge';

import { usePrefersReducedMotion } from '../use-prefers-reduced-motion';
import { cameraForViewport } from './camera-fit';
import { ChartedCountryFill, SelectedCountryFill } from './country-fill';
import { CountryNameLabel } from './country-name-label';
import { CountryOutlinesLayer } from './country-outlines';
import { type HoverPointer, type PickNamedCountry, NO_HOVER_POINTER } from './hover-pointer';
import { triggerLandingHaptic } from './landing-haptic';
import { LensDriver } from './lens-driver';
import { type Emphasis, REST, type SettleOrigin } from './spin-gesture';
import { SpinSnapControls } from './spin-snap-controls';
import { StarBackdrop } from './star-backdrop';

const ISO_BY_CODE = new Map(COUNTRIES.map((c) => [c.code, c.isoNum]));

// Locked feel values from the gesture spike (ADR-0011). Named, not tunable.
const SPIN_SENSITIVITY = 1.4;
const SPIN_FRICTION = 2.5;
const SPIN_BOUNCE = 0.45;
const SPIN_HORIZONTAL_LOCK = false;
const SPIN_FAIR = true;
const FALLBACK_CODE = 'us';

interface CountryLayersProps {
  outlines: CountryOutlines;
  index: readonly IndexedCountry[];
  // The one country named and filled: the one a drag promises, none during a flick,
  // and otherwise the selected one.
  emphasisedCode: string | null;
  emphasisedIsoNum: number | null;
  // False during a flick, when nothing is named, so a cursor cannot name a country either.
  hoverable: boolean;
  dragging: boolean;
  pickRef: RefObject<PickNamedCountry | null>;
  hoverRef: RefObject<HoverPointer>;
}

function CountryLayers({
  outlines,
  index,
  emphasisedCode,
  emphasisedIsoNum,
  hoverable,
  dragging,
  pickRef,
  hoverRef,
}: CountryLayersProps) {
  const [hoveredCode, setHoveredCode] = useState<string | null>(null);
  const hoveredIsoNum =
    hoverable && hoveredCode !== null && hoveredCode !== emphasisedCode
      ? (ISO_BY_CODE.get(hoveredCode) ?? null)
      : null;
  return (
    <>
      <CountryOutlinesLayer data={outlines} hoveredIsoNum={hoveredIsoNum} />
      <ChartedCountryFill byIsoRings={outlines.byIsoRings} />
      <SelectedCountryFill selectedIsoNum={emphasisedIsoNum} byIsoRings={outlines.byIsoRings} />
      <CountryNameLabel
        hoverable={hoverable}
        dragging={dragging}
        hoverRef={hoverRef}
        onHoverChange={setHoveredCode}
        selectedCode={emphasisedCode}
        byIsoRings={outlines.byIsoRings}
        index={index}
        pickRef={pickRef}
      />
    </>
  );
}

function SceneContent() {
  // The layout persists across navigations, so the page publishes the current selection.
  const selectedCode = useGlobeChart((s) => s.selectedCountry);
  const previewCode = useGlobeChart((s) => s.previewCountry);
  const reducedMotion = usePrefersReducedMotion();
  const readMode = useGlobeChart((s) => s.readMode);
  const shuffleSignal = useGlobeChart((s) => s.shuffleSignal);

  const [emphasis, setEmphasis] = useState<Emphasis>(REST);
  const [outlines, setOutlines] = useState<CountryOutlines | null>(null);
  // A failed request can retry on the next gesture or navigation without remounting the globe.
  useEffect(() => {
    if (!outlines) void getCountryOutlinesPromise().then(setOutlines);
  }, [outlines, selectedCode, emphasis.kind]);
  const countryIndex = useMemo(
    () => (outlines ? indexCountryRings(outlines.byIsoRings) : []),
    [outlines],
  );

  const pickRef = useRef<PickNamedCountry | null>(null);
  const hoverRef = useRef<HoverPointer>(NO_HOVER_POINTER);
  const emphasisedCode =
    emphasis.kind === 'promise' ? emphasis.code : emphasis.kind === 'rest' ? selectedCode : null;
  const emphasisedIsoNum =
    emphasisedCode !== null ? (ISO_BY_CODE.get(emphasisedCode) ?? null) : null;

  // Count the initial country as visited even before the first gesture.
  const [initialCode] = useState(() => selectedCode ?? FALLBACK_CODE);
  useState(() => {
    const store = globeChartStore.getState();
    store.setVisited(addVisited(store.visited, initialCode));
  });
  const visited = useGlobeChart((s) => s.visited);

  const handleSettle = useCallback(
    (code: string, changed: boolean, viaTap: boolean, origin: SettleOrigin) => {
      // Even a return to the same country restores the sheet and tour hint.
      const via = viaTap ? 'step' : origin === 'gesture' ? 'drag' : 'external';
      globeChartStore.getState().signalSettle(via, changed);
      if (!changed) return;
      triggerLandingHaptic();
      const { setSelectedCountry, visited, setVisited, chartMode } = globeChartStore.getState();
      setSelectedCountry(code);
      const url = chartPath(code, SONGS_CHART, chartMode);
      // A matching URL may already name a playlist that the songs path would erase.
      if (origin === 'gesture') {
        window.history.pushState(null, '', url);
      } else if (countryCodeFromPath(window.location.pathname) !== code) {
        window.history.replaceState(null, '', url);
      }
      setVisited(addVisited(visited, code));
    },
    [],
  );

  // Redraw only on a new shuffle request, even when the visited set changes.
  const prevShuffleRef = useRef(shuffleSignal);
  useEffect(() => {
    if (shuffleSignal === prevShuffleRef.current) return;
    prevShuffleRef.current = shuffleSignal;
    const { drawableCodes, shuffleTo } = globeChartStore.getState();
    shuffleTo(pickShuffleCountry(visited, [selectedCode ?? initialCode], drawableCodes));
  }, [shuffleSignal, visited, selectedCode, initialCode]);

  return (
    <>
      <ambientLight intensity={0.5} />
      <directionalLight position={[5, 3, 5]} intensity={1.2} />
      <StarBackdrop />
      <mesh>
        <sphereGeometry args={[1, 64, 64]} />
        <meshStandardMaterial color="#0a1a2a" roughness={0.95} metalness={0.05} />
      </mesh>
      <SpinSnapControls
        countryIndex={countryIndex}
        initialCode={initialCode}
        targetCode={selectedCode}
        previewCode={previewCode}
        reducedMotion={reducedMotion}
        sensitivity={SPIN_SENSITIVITY}
        friction={SPIN_FRICTION}
        bounce={SPIN_BOUNCE}
        horizontalLock={SPIN_HORIZONTAL_LOCK}
        fair={SPIN_FAIR}
        visited={visited}
        readMode={readMode}
        onSettle={handleSettle}
        onEmphasisChange={setEmphasis}
        pickRef={pickRef}
        hoverRef={hoverRef}
      />
      <LensDriver emphasis={emphasis.kind} reducedMotion={reducedMotion} />
      {outlines && (
        <CountryLayers
          outlines={outlines}
          index={countryIndex}
          emphasisedCode={emphasisedCode}
          emphasisedIsoNum={emphasisedIsoNum}
          hoverable={emphasis.kind !== 'off'}
          dragging={emphasis.kind === 'promise' && previewCode === null}
          pickRef={pickRef}
          hoverRef={hoverRef}
        />
      )}
    </>
  );
}

// Keeps the globe a consistent size across aspect ratios on resize.
// The FOV math lives in camera-fit.ts.
function AspectCameraFit() {
  const width = useThree((s) => s.size.width);
  const height = useThree((s) => s.size.height);
  const get = useThree((s) => s.get);

  useEffect(() => {
    const camera = get().camera;
    if (!(camera instanceof PerspectiveCamera)) return;
    camera.fov = cameraForViewport(width / height).fov;
    camera.updateProjectionMatrix();
  }, [get, width, height]);

  return null;
}

export function GlobeScene() {
  // Fade in once the renderer exists, so the globe arrives over the dark
  // background instead of popping in when its chunk finishes loading.
  const [ready, setReady] = useState(false);
  return (
    <Canvas
      camera={{ fov: 45, position: [0, 0, 3.5] }}
      dpr={[1, 2]}
      gl={{ antialias: true }}
      onCreated={() => {
        setReady(true);
        // The globe is live once the renderer exists. The tour's own "Watch"
        // hold keeps the demo from moving until the fade plays, so readiness
        // need not gate on the opacity transitionend (which an enter transition
        // can skip if the start frame never paints).
        tourBridge.getState().setGlobeStatus('ready');
      }}
      // touchAction stops scroll/zoom hijacking the drag; the user-select and
      // touch-callout resets stop a long press from raising iOS Safari's text
      // selection / callout over the canvas mid-gesture.
      style={{
        touchAction: 'none',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        WebkitTouchCallout: 'none',
      }}
      className={`transition-opacity duration-(--dur-slow) ease-out ${ready ? 'opacity-100' : 'opacity-0'}`}
    >
      <AspectCameraFit />
      <SceneContent />
    </Canvas>
  );
}
