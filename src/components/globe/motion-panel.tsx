import { IconButton } from '@/components/ui/icon-button';
import { PillButton } from '@/components/ui/pill-button';

const directions = [
  'Right',
  'Down right',
  'Down',
  'Down left',
  'Left',
  'Up left',
  'Up',
  'Up right',
];

interface MotionPanelProps {
  phase: 'off' | 'starting' | 'calibrating' | 'active' | 'paused';
  speed: number;
  verticalSpeed: number;
  spinning: boolean;
  flicks: number;
  canFlick: boolean;
  message: string;
  onEnable: () => void;
  onStop: () => void;
  onDismiss: () => void;
}

export function MotionPanel({
  phase,
  speed,
  verticalSpeed,
  spinning,
  flicks,
  canFlick,
  message,
  onEnable,
  onStop,
  onDismiss,
}: MotionPanelProps) {
  const off = phase === 'off';
  const magnitude = Math.hypot(speed, verticalSpeed);
  const octant = Math.round(Math.atan2(verticalSpeed, speed) / (Math.PI / 4));
  const heading = {
    off: 'Motion preview',
    starting: 'Starting',
    calibrating: 'Calibrating',
    paused: 'Paused',
    active: magnitude === 0 ? 'Neutral' : directions.at(octant),
  };
  const guidance = {
    off: 'Tilt to steer. Flick sideways or snap the top edge away from you.',
    starting: 'Allow motion access if prompted.',
    calibrating: 'Hold still until Neutral appears.',
    paused: 'Return to your starting angle to resume.',
    active: canFlick ? `Flicks · ${flicks} · Tap to pause` : 'Tilt only. Tap to pause.',
  };

  return (
    <section
      aria-label="Motion preview"
      className="pointer-events-auto fixed right-[max(env(safe-area-inset-right),12px)] bottom-[max(env(safe-area-inset-bottom),12px)] left-[max(env(safe-area-inset-left),12px)] mx-auto flex max-w-md items-center gap-2 rounded-lg bg-dusk py-3 pr-2 pl-3 shadow-sheet ring-1 ring-fg-1/15"
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h2 aria-live="polite" className="text-body font-semibold text-aurora">
            {heading[phase]}
            {phase === 'active' && spinning && <span> · Fast spin</span>}
          </h2>
          {phase === 'active' && (
            <span className="font-mono text-small">{magnitude.toFixed(2)} rad/s</span>
          )}
        </div>
        <p role="status" className="text-small text-fg-2 tabular-nums">
          {message || guidance[phase]}
        </p>
      </div>
      <PillButton
        onClick={off ? onEnable : onStop}
        className="min-h-[44px] min-w-20 shrink-0 bg-sunrise px-4 text-small font-semibold text-void hover:bg-sunrise-bright"
      >
        {off ? 'Enable' : 'Stop'}
      </PillButton>
      {off && (
        <IconButton
          size="2xl"
          aria-label="Close motion preview"
          onClick={onDismiss}
          className="text-fg-2 hover:bg-atmos hover:text-fg-1"
        >
          <span aria-hidden="true">✕</span>
        </IconButton>
      )}
    </section>
  );
}
