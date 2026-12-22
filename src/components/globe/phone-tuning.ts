import { createStore } from 'zustand/vanilla';
export const defaults = {
  drag: 2.4,
  rest: 1.2,
  radius: 40,
  rampIn: 160,
  rampOut: 400,
  tap: 8,
  release: 7,
  opacity: 0.16,
};
export const touchDefaults = { ...defaults, drag: 2.8 };
export const controls: {
  key: keyof typeof defaults;
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
}[] = [
  { key: 'drag', label: 'Drag zoom', unit: '×', min: 1, max: 3, step: 0.05 },
  { key: 'rest', label: 'Rest zoom', unit: '×', min: 1, max: 1.6, step: 0.01 },
  { key: 'radius', label: 'Radius', unit: '°', min: 8, max: 50, step: 1 },
  { key: 'rampIn', label: 'Ramp in', unit: ' ms', min: 60, max: 400, step: 10 },
  { key: 'rampOut', label: 'Ramp out', unit: ' ms', min: 80, max: 600, step: 10 },
  { key: 'tap', label: 'Tap distance', unit: ' px', min: 2, max: 16, step: 1 },
  { key: 'release', label: 'Flick threshold', unit: ' rad/s', min: 0.5, max: 8, step: 0.1 },
  { key: 'opacity', label: 'Base opacity', unit: '', min: 0.05, max: 0.4, step: 0.01 },
];
interface PhoneTuning {
  active: boolean;
  probe: boolean;
  values: typeof defaults;
  lastRelease: { speed: number; probe: boolean } | null;
}
export const tuning = createStore<PhoneTuning>()(() => ({
  active: false,
  probe: false,
  values: defaults,
  lastRelease: null,
}));
