import { describe, expect, test } from 'vitest';

import { createTourBridge } from './tour-bridge';

describe('createTourBridge', () => {
  test('initial state: globe not ready', () => {
    const bridge = createTourBridge();

    expect(bridge.getState().globeStatus).toBe('loading');
  });

  test('setGlobeStatus opens the globe-ready gate', () => {
    const bridge = createTourBridge();

    bridge.getState().setGlobeStatus('ready');

    expect(bridge.getState().globeStatus).toBe('ready');
  });

  test('each bridge instance holds independent state', () => {
    const a = createTourBridge();
    const b = createTourBridge();

    a.getState().setGlobeStatus('ready');

    expect(b.getState().globeStatus).toBe('loading');
  });
});
