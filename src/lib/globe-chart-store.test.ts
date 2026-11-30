import { beforeEach, describe, expect, test } from 'vitest';

import { globeChartStore } from './globe-chart-store';

describe('globeChartStore', () => {
  beforeEach(() => {
    globeChartStore.setState({
      readMode: false,
      settleSignal: 0,
      shuffleSignal: 0,
      shuffleLanded: null,
      selectedCountry: null,
    });
  });

  test('starts out of read mode with no settle yet', () => {
    expect(globeChartStore.getState().readMode).toBe(false);
    expect(globeChartStore.getState().settleSignal).toBe(0);
  });

  test('setReadMode toggles the flag', () => {
    globeChartStore.getState().setReadMode(true);
    expect(globeChartStore.getState().readMode).toBe(true);

    globeChartStore.getState().setReadMode(false);
    expect(globeChartStore.getState().readMode).toBe(false);
  });

  test('signalSettle increments so a repeat landing still fires subscribers', () => {
    globeChartStore.getState().signalSettle('drag', true);
    globeChartStore.getState().signalSettle('drag', false);
    expect(globeChartStore.getState().settleSignal).toBe(2);
    expect(globeChartStore.getState().lastSettle).toEqual({ via: 'drag', changed: false });
  });

  test('requestShuffle increments so each press is a distinct landing signal', () => {
    globeChartStore.getState().requestShuffle();
    globeChartStore.getState().requestShuffle();

    expect(globeChartStore.getState().shuffleSignal).toBe(2);
  });

  test('shuffleTo lands the country and records it for the screen-reader announce', () => {
    globeChartStore.getState().shuffleTo('kr');

    expect(globeChartStore.getState().selectedCountry).toBe('kr');
    expect(globeChartStore.getState().shuffleLanded).toEqual({
      code: 'kr',
      nonce: 1,
    });
  });

  test('shuffleTo bumps the nonce so re-landing the same country still announces', () => {
    globeChartStore.getState().shuffleTo('kr');
    globeChartStore.getState().shuffleTo('kr');

    expect(globeChartStore.getState().shuffleLanded).toEqual({
      code: 'kr',
      nonce: 2,
    });
  });
});
