'use client';

import { Canvas, useFrame, useThree } from '@react-three/fiber';
import {
  type RefObject,
  Suspense,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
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
import { lensUniforms } from './country-lens';
import { CountryNameLabel } from './country-name-label';
import { CountryOutlinesLayer } from './country-outlines';
import {
  type HoverPointer,
  type HoverPointerEvent,
  type HoverTarget,
  NO_HOVER_POINTER,
  nextHoverPointer,
  type PointerIdentity,
} from './hover-pointer';
import { triggerLandingHaptic } from './landing-haptic';
import { LensDriver } from './lens-driver';
import { type Emphasis, REST, type SettleOrigin } from './spin-gesture';
import { pickHoverCountry } from './spin-select';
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

interface EmphasisedLayersProps {
  // The one country named and filled: the one a drag promises, none during a flick,
  // and otherwise the selected one.
  emphasisedCode: string | null;
  emphasisedIsoNum: number | null;
  // False during a flick, when nothing is named, so a cursor cannot name a country either.
  hoverable: boolean;
  // Written each frame with the country a click would select, for the spin controls to read.
  pointedRef: RefObject<HoverTarget | null>;
  // True only when the latest pointer release committed a landing, so no-op clicks and
  // flings never hold the landed name.
  releaseLandedRef: RefObject<boolean>;
}

function CountryLayers(props: EmphasisedLayersProps) {
  const outlines = use(getCountryOutlinesPromise());
  if (!outlines) return null;
  return <LoadedCountryLayers outlines={outlines} {...props} />;
}

function LoadedCountryLayers({
  outlines,
  emphasisedCode,
  emphasisedIsoNum,
  hoverable,
  pointedRef,
  releaseLandedRef,
}: EmphasisedLayersProps & { outlines: CountryOutlines }) {
  const index = useMemo(() => indexCountryRings(outlines.byIsoRings), [outlines.byIsoRings]);
  const [hover, setHover] = useState<Hover>(NO_HOVER);
  const hoveredCode = hoverable ? hover.hoveredCode : null;
  const hoveredIsoNum =
    hoveredCode !== null && hoveredCode !== emphasisedCode
      ? (ISO_BY_CODE.get(hoveredCode) ?? null)
      : null;
  return (
    <>
      <CountryOutlinesLayer data={outlines} hoveredIsoNum={hoveredIsoNum} />
      <ChartedCountryFill byIsoRings={outlines.byIsoRings} />
      <SelectedCountryFill selectedIsoNum={emphasisedIsoNum} byIsoRings={outlines.byIsoRings} />
      <CountryNameLabel
        hoveredCode={hoveredCode}
        selectedCode={emphasisedCode}
        selectedHoldsName={hover.selectedHoldsName}
        byIsoRings={outlines.byIsoRings}
        hoverOwner={hover.owner}
        pointedRef={pointedRef}
      />
      <PointerHover index={index} releaseLandedRef={releaseLandedRef} onHoverChange={setHover} />
    </>
  );
}

function SceneContent() {
  // Not useSearchParams: the globe is a layout backdrop, where that hook is
  // frozen to its first value and never sees a client-side country change. The
  // chart (a page child) resolves the country and publishes it here.
  const selectedCode = useGlobeChart((s) => s.selectedCountry);
  const reducedMotion = usePrefersReducedMotion();
  const readMode = useGlobeChart((s) => s.readMode);
  const shuffleSignal = useGlobeChart((s) => s.shuffleSignal);

  const [emphasis, setEmphasis] = useState<Emphasis>(REST);
  const pointedRef = useRef<HoverTarget | null>(null);
  const releaseLandedRef = useRef(false);
  const emphasisedCode =
    emphasis.kind === 'promise' ? emphasis.code : emphasis.kind === 'rest' ? selectedCode : null;
  const emphasisedIsoNum =
    emphasisedCode !== null ? (ISO_BY_CODE.get(emphasisedCode) ?? null) : null;

  // The anti-repeat memory lives in the globe-chart store (the chart draws
  // from it too); the globe owns the writes. Seed it once with whatever the
  // globe first centered on, in a lazy initializer so the write runs exactly
  // once at mount rather than in an effect that a later re-render could re-fire;
  // addVisited is idempotent, so a Strict-Mode double-invoke is harmless.
  const [initialCode] = useState(() => selectedCode ?? FALLBACK_CODE);
  useState(() => {
    const store = globeChartStore.getState();
    store.setVisited(addVisited(store.visited, initialCode));
  });
  const visited = useGlobeChart((s) => s.visited);

  // A landing is a selection: buzz where supported, write the country path,
  // record the country as visited, and signal the chart tree so a dismissed
  // sheet resurfaces the result. A landing opens the country's songs chart but
  // keeps the mode the listener is reading in, so a fling in only here relabels
  // to only here rather than dropping to the default. A gesture landing is a
  // fresh destination the listener chose, so it pushes a history entry and the
  // back button returns to the country before it; an external settle relabels
  // in place, since a roll must not trap the listener behind every
  // auto-advance. An external settle following a URL that already names the
  // country (a shared link, a roll, the back button) writes nothing, because
  // rewriting it would drop the chart that URL names.
  const handleSettle = useCallback(
    (code: string, changed: boolean, viaTap: boolean, origin: SettleOrigin) => {
      // Every settle resurfaces the result (raises a dismissed sheet, re-arms
      // the tour hint), even when the country is unchanged. viaTap rides along
      // so the tour can tell a tap step from the flick it teaches.
      globeChartStore.getState().signalSettle(viaTap);
      if (!changed) return;
      triggerLandingHaptic();
      const { setSelectedCountry, visited, setVisited, chartMode } = globeChartStore.getState();
      setSelectedCountry(code);
      const url = chartPath(code, SONGS_CHART, chartMode);
      if (origin === 'gesture') {
        window.history.pushState(null, '', url);
      } else if (countryCodeFromPath(window.location.pathname) !== code) {
        window.history.replaceState(null, '', url);
      }
      setVisited(addVisited(visited, code));
    },
    [],
  );

  // "Surprise me": on a bumped shuffle signal, draw a fair random country and
  // publish it via shuffleTo, which sets selectedCountry (the globe's targetCode
  // effect then settles to it, handleSettle owns the URL write, visited, and
  // haptic) and records the landing so the button announces this shuffle's own
  // pick, not whatever selection changes next. Ref-gated so only a real bump
  // acts, never the mount value or a visited/selection re-render. Excluding the
  // settled code (selectedCode, or the initial centre before the first
  // selection) guarantees a different country, so the settle always fires.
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
      <Suspense fallback={null}>
        <CountryLayers
          emphasisedCode={emphasisedCode}
          emphasisedIsoNum={emphasisedIsoNum}
          hoverable={emphasis.kind !== 'off'}
          pointedRef={pointedRef}
          releaseLandedRef={releaseLandedRef}
        />
      </Suspense>
      <SpinSnapControls
        initialCode={initialCode}
        targetCode={selectedCode}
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
        pointedRef={pointedRef}
        releaseLandedRef={releaseLandedRef}
      />
      <LensDriver emphasis={emphasis.kind} reducedMotion={reducedMotion} />
    </>
  );
}

interface Hover {
  hoveredCode: string | null;
  selectedHoldsName: boolean;
  owner: PointerIdentity | null;
}

const NO_HOVER: Hover = { hoveredCode: null, selectedHoldsName: false, owner: null };

// Tracks the country under a mouse or pen cursor. The pick runs once a frame, not
// per pointer event, so it also follows the land as the globe turns under a still cursor.
function PointerHover({
  index,
  releaseLandedRef,
  onHoverChange,
}: {
  index: readonly IndexedCountry[];
  // True only when the latest pointer release committed a landing.
  releaseLandedRef: RefObject<boolean>;
  onHoverChange: (hover: Hover) => void;
}) {
  const gl = useThree((s) => s.gl);
  const pointer = useRef<HoverPointer>(NO_HOVER_POINTER);
  const reported = useRef(NO_HOVER);

  useEffect(() => {
    const el = gl.domElement;
    const feed = (event: HoverPointerEvent) => {
      pointer.current = nextHoverPointer(pointer.current, event);
    };
    const feedPointer = (type: 'down' | 'up' | 'move') => (e: PointerEvent) => {
      const rect = el.getBoundingClientRect();
      const at = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      feed({
        type,
        at,
        pointerType: e.pointerType,
        pointerId: e.pointerId,
        button: e.button,
        buttons: e.buttons,
      });
    };
    const onDown = feedPointer('down');
    const onUp = feedPointer('up');
    const onMove = feedPointer('move');
    const onLeave = () => feed({ type: 'leave' });
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerleave', onLeave);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerleave', onLeave);
    };
  }, [gl]);

  useFrame(({ camera, size }) => {
    if (!releaseLandedRef.current && pointer.current.aimedAt !== null) {
      pointer.current = nextHoverPointer(pointer.current, { type: 'noLanding' });
    }
    const { cursor, aimedAt, owner } = pointer.current;
    const hoveredCode = cursor
      ? pickHoverCountry(
          camera,
          size.width,
          size.height,
          cursor.x,
          cursor.y,
          index,
          lensUniforms.uLensMagnify.value,
        )
      : null;
    const selectedHoldsName = aimedAt !== null;
    const last = reported.current;
    if (
      hoveredCode === last.hoveredCode &&
      selectedHoldsName === last.selectedHoldsName &&
      owner?.pointerId === last.owner?.pointerId &&
      owner?.pointerType === last.owner?.pointerType
    )
      return;
    reported.current = { hoveredCode, selectedHoldsName, owner };
    onHoverChange(reported.current);
  });

  return null;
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
        tourBridge.getState().setGlobeReady(true);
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
