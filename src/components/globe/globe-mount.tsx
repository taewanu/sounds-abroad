'use client';

import * as Sentry from '@sentry/nextjs';
import dynamic from 'next/dynamic';
import { Component, type ReactNode } from 'react';

import { ShuffleButton } from '@/components/shuffle-button';
import { tourBridge } from '@/lib/tour-bridge';

import { GlobeContextUnavailable } from './globe-context';

// The WebGL canvas is client-only. Deferring it also lets the chart paint
// without waiting for the Three.js bundle.
const GlobeScene = dynamic(() => import('./globe-scene').then((m) => m.GlobeScene), { ssr: false });

class GlobeErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error) {
    tourBridge.getState().setGlobeStatus('unavailable');
    if (error instanceof GlobeContextUnavailable) {
      Sentry.captureException(error, { level: 'warning' });
    } else {
      Sentry.captureException(error);
    }
  }

  render() {
    // Leave the layout's dark background in place. The country picker, chart
    // and player live outside this boundary and can stay mounted.
    return this.state.failed ? null : this.props.children;
  }
}

export function GlobeMount() {
  return (
    <GlobeErrorBoundary>
      <div className="fixed inset-0 -translate-y-(--globe-lift)">
        <GlobeScene />
      </div>
      <ShuffleButton />
    </GlobeErrorBoundary>
  );
}
