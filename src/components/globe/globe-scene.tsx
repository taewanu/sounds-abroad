'use client';

import { Canvas, useThree } from '@react-three/fiber';
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PerspectiveCamera, WebGLRenderer } from 'three';

import { SNAP_Y_PCT } from '@/components/chart-sheet/sheet';
import { SONGS_CHART } from '@/lib/chart-ref';
import { chartPath, countryCodeFromPath } from '@/lib/chart-url';
import { activeCountries, COUNTRIES } from '@/lib/countries';
import { type IndexedCountry, indexCountryRings } from '@/lib/country-at-point';
import { buildCountryOutlines, type CountryOutlines } from '@/lib/country-outlines';
import { addVisited, pickShuffleCountry } from '@/lib/fairness-draw';
import { globeChartStore, useGlobeChart } from '@/lib/globe-chart-store';
import { getCountryTopologyPromise, type CountryTopology } from '@/lib/topo-loader';
import { tourBridge } from '@/lib/tour-bridge';

import { usePrefersReducedMotion } from '../use-prefers-reduced-motion';
import { BASE_DISTANCE, cameraForViewport } from './camera-fit';
import { ChartedCountryFill, SelectedCountryFill } from './country-fill';
import { CountryNameLabel } from './country-name-label';
import { CountryOutlinesLayer } from './country-outlines';
import { globeContext } from './globe-context';
import { type HoverPointer, type PickNamedCountry, NO_HOVER_POINTER } from './hover-pointer';
import { triggerLandingHaptic } from './landing-haptic';
import { LensDriver } from './lens-driver';
import { isSnowSeason } from './snow';
import { Snowfall } from './snowfall';
import { type Emphasis, REST, type SettleOrigin } from './spin-gesture';
import { SpinSnapControls } from './spin-snap-controls';
import { StarBackdrop } from './star-backdrop';

const ISO_BY_CODE = new Map(COUNTRIES.map((c) => [c.code, c.isoNum]));

const SPIN_SENSITIVITY = 1.4;
const SPIN_FRICTION = 2.5;
const SPIN_BOUNCE = 0.45;
const SPIN_HORIZONTAL_LOCK = false;
const SPIN_FAIR = true;
const FALLBACK_CODE = 'us';

interface CountryLayersProps {
  outlines: CountryOutlines;
  index: readonly IndexedCountry[];
  emphasisedCode: string | null;
  emphasisedIsoNum: number | null;
  hoverable: boolean;
  allowCentreLabel: boolean;
  pickRef: RefObject<PickNamedCountry | null>;
  hoverRef: RefObject<HoverPointer>;
}

function CountryLayers({
  outlines,
  index,
  emphasisedCode,
  emphasisedIsoNum,
  hoverable,
  allowCentreLabel,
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
        allowCentreLabel={allowCentreLabel}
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
  const selectedCode = useGlobeChart((s) => s.selectedCountry);
  const previewCode = useGlobeChart((s) => s.previewCountry);
  const reducedMotion = usePrefersReducedMotion();
  const [winter, setWinter] = useState(() => isSnowSeason(new Date().getMonth()));
  useEffect(() => {
    let timer: number;
    function checkSeason() {
      const now = new Date();
      setWinter(isSnowSeason(now.getMonth()));
      const midnight = new Date(now).setHours(24, 0, 0, 0);
      timer = window.setTimeout(checkSeason, midnight - now.getTime());
    }
    checkSeason();
    return () => window.clearTimeout(timer);
  }, []);
  const snowing = winter && !reducedMotion;
  const readMode = useGlobeChart((s) => s.readMode);
  const shuffleSignal = useGlobeChart((s) => s.shuffleSignal);
  const drawableCodes = useGlobeChart((s) => s.drawableCodes);
  const countries = useMemo(() => activeCountries(drawableCodes), [drawableCodes]);

  const [emphasis, setEmphasis] = useState<Emphasis>(REST);
  const [topology, setTopology] = useState<CountryTopology | null>(null);
  // Selection and gesture changes retry failed requests because the globe stays mounted.
  useEffect(() => {
    if (!topology) void getCountryTopologyPromise().then(setTopology);
  }, [topology, selectedCode, emphasis.kind]);
  const outlines = useMemo(
    () => (topology ? buildCountryOutlines(topology, 1, countries) : null),
    [topology, countries],
  );
  const countryIndex = useMemo(
    () => (outlines ? indexCountryRings(outlines.byIsoRings) : []),
    [outlines],
  );

  const pickRef = useRef<PickNamedCountry | null>(null);
  const hoverRef = useRef<HoverPointer>(NO_HOVER_POINTER);
  const motion = emphasis.kind === 'motion';
  const emphasisedCode =
    'code' in emphasis ? emphasis.code : emphasis.kind === 'rest' ? selectedCode : null;
  const emphasisedIsoNum =
    emphasisedCode !== null ? (ISO_BY_CODE.get(emphasisedCode) ?? null) : null;

  const [initialCode] = useState(() => selectedCode ?? FALLBACK_CODE);
  useState(() => {
    const store = globeChartStore.getState();
    store.setVisited(addVisited(store.visited, initialCode));
  });
  const visited = useGlobeChart((s) => s.visited);

  const handleSettle = useCallback(
    (code: string, changed: boolean, viaTap: boolean, origin: SettleOrigin) => {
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
      <mesh>
        <sphereGeometry args={[1, 64, 64]} />
        <meshStandardMaterial color="#0a1a2a" roughness={0.95} metalness={0.05} />
      </mesh>
      <SpinSnapControls
        countryIndex={countryIndex}
        countries={countries}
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
      <StarBackdrop fixed={snowing} />
      <AspectCameraFit snowing={snowing} />
      {outlines && (
        <CountryLayers
          outlines={outlines}
          index={countryIndex}
          emphasisedCode={emphasisedCode}
          emphasisedIsoNum={emphasisedIsoNum}
          hoverable={emphasis.kind !== 'off' && !motion}
          allowCentreLabel={
            motion ||
            emphasis.kind === 'promise' ||
            (emphasis.kind === 'rest' && emphasis.atCentre === true)
          }
          pickRef={pickRef}
          hoverRef={hoverRef}
        />
      )}
    </>
  );
}

function AspectCameraFit({ snowing }: { snowing: boolean }) {
  const [sheetHeight, setSheetHeight] = useState(0);
  const width = useThree((s) => s.size.width);
  const height = useThree((s) => s.size.height);
  const get = useThree((s) => s.get);

  useEffect(() => {
    const camera = get().camera;
    if (!(camera instanceof PerspectiveCamera)) return;
    const peek = ((sheetHeight || height) * SNAP_Y_PCT.peek) / 100;
    camera.fov = cameraForViewport(width / height, snowing ? peek / height : undefined).fov;
    camera.updateProjectionMatrix();
  }, [get, width, height, snowing, sheetHeight]);

  return snowing ? <Snowfall onSheetHeight={setSheetHeight} /> : null;
}

export function GlobeScene() {
  const [ready, setReady] = useState(false);
  return (
    <Canvas
      camera={{ fov: 45, position: [0, 0, BASE_DISTANCE] }}
      dpr={[1, 2]}
      gl={({ canvas }) => {
        if (!(canvas instanceof HTMLCanvasElement)) throw new Error('Expected a globe canvas');
        return new WebGLRenderer({ canvas, context: globeContext(canvas) });
      }}
      onCreated={() => {
        setReady(true);
        // Waiting for transitionend can stall the tour if the first frame never paints.
        tourBridge.getState().setGlobeStatus('ready');
      }}
      // Long presses on iOS can open a selection menu during a drag.
      style={{
        touchAction: 'none',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        WebkitTouchCallout: 'none',
      }}
      className={`transition-opacity duration-(--dur-slow) ease-out ${ready ? 'opacity-100' : 'opacity-0'}`}
    >
      <SceneContent />
    </Canvas>
  );
}
