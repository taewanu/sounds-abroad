'use client';

import { useEffect, useState } from 'react';
import { useStore } from 'zustand';

import { PillButton } from '../ui/pill-button';
import { usePrefersReducedMotion } from '../use-prefers-reduced-motion';
import { controls, defaults, touchDefaults, tuning } from './phone-tuning';

const button = 'min-h-10 bg-orbit px-3 text-fg-1';

function initialValues() {
  return window.matchMedia('(pointer: coarse)').matches ? touchDefaults : defaults;
}

export function PhoneTuner({ revision }: { revision: string }) {
  const active = useStore(tuning, (s) => s.active);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('tune') !== '1') return;
    tuning.setState({ active: true, values: initialValues() });
    return () => tuning.setState(tuning.getInitialState());
  }, []);
  return active ? <Panel revision={revision} /> : null;
}

function Panel({ revision }: { revision: string }) {
  const { values, probe, lastRelease } = useStore(tuning);
  const reduced = usePrefersReducedMotion();
  const [expanded, setExpanded] = useState(true);
  const [readable, setReadable] = useState<number | null>(null);
  const [blurred, setBlurred] = useState<number | null>(null);
  const [device, setDevice] = useState('');
  const [notes, setNotes] = useState('');
  const [copy, setCopy] = useState<'idle' | 'copied' | 'manual'>('idle');
  const speed = lastRelease?.speed;
  const canRate = !reduced && lastRelease?.probe;
  const report = [
    'Globe calibration · ' + revision,
    'Device / OS / browser: ' + (device.trim() || 'unrecorded'),
    'Reduced motion: ' + (reduced ? 'on' : 'off'),
    ...controls.map(({ key, label, unit }) => label + ': ' + values[key] + unit),
    'Fastest readable: ' + (readable === null ? 'untested' : readable.toFixed(2) + ' rad/s'),
    'Slowest unreadable: ' + (blurred === null ? 'untested' : blurred.toFixed(2) + ' rad/s'),
    'Notes: ' + (notes.trim() || 'unrecorded'),
  ].join('\n');
  async function copyReport() {
    try {
      await navigator.clipboard.writeText(report);
      setCopy('copied');
    } catch {
      setCopy('manual');
    }
  }
  function clearReadings() {
    setReadable(null);
    setBlurred(null);
    tuning.setState({ lastRelease: null });
  }

  return (
    <aside
      aria-label="Globe calibration"
      onChange={() => setCopy('idle')}
      className="fixed inset-x-0 bottom-0 z-[80] mx-auto max-w-md rounded-t-lg border border-orbit bg-dusk p-3 pb-[max(12px,env(safe-area-inset-bottom))] text-small text-fg-1 shadow-sheet"
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <strong className="text-aurora">
            {probe && !reduced ? 'Readability test' : 'Globe tuning'}
          </strong>
          <p className="font-mono text-micro">
            {speed === undefined ? 'Drag, flick or tap' : 'Release ' + speed.toFixed(2) + ' rad/s'}
          </p>
        </div>
        <PillButton
          type="button"
          className={button}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? 'Collapse' : 'Settings'}
        </PillButton>
      </div>
      {reduced && (
        <p className="text-gold">Reduced motion disables zoom. Turn it off to test readability.</p>
      )}
      {expanded && (
        <div className="mt-2 max-h-[33dvh] space-y-3 overflow-y-auto overscroll-contain">
          <label className="flex min-h-10 items-center gap-2">
            <input
              type="checkbox"
              checked={probe && !reduced}
              disabled={reduced}
              className="size-5 accent-aurora"
              onChange={(e) => tuning.setState({ probe: e.target.checked, lastRelease: null })}
            />
            Keep names visible on flicks
          </label>
          {probe && !reduced && (
            <>
              <p className="text-fg-2">
                Flick at different speeds. Rate the name at release. Turn this off to test your
                chosen threshold.
              </p>
              <div className="flex gap-2">
                <PillButton
                  type="button"
                  className={button}
                  disabled={!canRate}
                  onClick={() => {
                    if (speed !== undefined) setReadable(Math.max(readable ?? speed, speed));
                    tuning.setState({ lastRelease: null });
                    setCopy('idle');
                  }}
                >
                  Readable {readable?.toFixed(2)}
                </PillButton>
                <PillButton
                  type="button"
                  className={button}
                  disabled={!canRate}
                  onClick={() => {
                    if (speed !== undefined) setBlurred(Math.min(blurred ?? speed, speed));
                    tuning.setState({ lastRelease: null });
                    setCopy('idle');
                  }}
                >
                  Too fast {blurred?.toFixed(2)}
                </PillButton>
              </div>
              {readable !== null && blurred !== null && readable >= blurred && (
                <p className="text-gold">Readings overlap. Clear and repeat.</p>
              )}
              <PillButton
                type="button"
                className={button}
                onClick={() => {
                  clearReadings();
                  setCopy('idle');
                }}
              >
                Clear readings
              </PillButton>
            </>
          )}
          <div className="grid grid-cols-2 gap-x-4 gap-y-1">
            {controls.map(({ key, label, unit, min, max, step }) => (
              <label key={key} className="min-w-0">
                <span className="flex flex-wrap justify-between gap-x-1 text-micro">
                  {label}
                  <span className="font-mono text-aurora">
                    {values[key]}
                    {unit}
                  </span>
                </span>
                <input
                  type="range"
                  aria-label={label}
                  className="h-9 w-full accent-aurora"
                  min={min}
                  max={max}
                  step={step}
                  value={values[key]}
                  onChange={(e) => {
                    if (key !== 'release') clearReadings();
                    tuning.setState({ values: { ...values, [key]: e.target.valueAsNumber } });
                  }}
                />
              </label>
            ))}
          </div>
          {values.rest >= values.drag && (
            <p className="text-gold">Keep resting zoom weaker than drag zoom.</p>
          )}
          <label className="block">
            Phone, OS and browser
            <input
              value={device}
              onChange={(e) => setDevice(e.target.value)}
              className="block w-full rounded-sm bg-night p-2 text-base"
            />
          </label>
          <label className="block">
            Notes on slow releases, taps and flicks
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="block w-full rounded-sm bg-night p-2 text-base"
            />
          </label>
          <div className="flex gap-2">
            <PillButton type="button" className={button} onClick={() => void copyReport()}>
              {copy === 'copied' ? 'Copied' : 'Copy results'}
            </PillButton>
            <PillButton
              type="button"
              className={button}
              onClick={() => {
                clearReadings();
                tuning.setState({ values: initialValues(), probe: false });
                setCopy('idle');
              }}
            >
              Reset sliders
            </PillButton>
          </div>
          {copy === 'manual' && (
            <textarea
              aria-label="Results to copy"
              readOnly
              value={report}
              onFocus={(e) => e.target.select()}
              className="w-full bg-night p-2 text-base"
              rows={5}
            />
          )}
          <p className="font-mono text-micro text-fg-2">
            Preview {revision.slice(0, 8)} · Copy before reloading
          </p>
        </div>
      )}
    </aside>
  );
}
