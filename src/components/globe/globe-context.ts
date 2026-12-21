export class GlobeContextUnavailable extends Error {
  constructor() {
    super('WebGL 2 unavailable for the globe');
    this.name = 'GlobeContextUnavailable';
  }
}

export function globeContext(canvas: HTMLCanvasElement): WebGL2RenderingContext {
  const context =
    canvas.getContext('webgl2', { antialias: true, powerPreference: 'high-performance' }) ??
    canvas.getContext('webgl2');
  if (!context) throw new GlobeContextUnavailable();
  return context;
}
