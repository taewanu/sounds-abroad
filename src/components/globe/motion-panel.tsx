import { IconButton } from '@/components/ui/icon-button';
import { PillButton } from '@/components/ui/pill-button';

interface MotionPanelProps {
  phase: 'off' | 'starting' | 'calibrating' | 'active';
  speed: number;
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
  flicks,
  canFlick,
  message,
  onEnable,
  onStop,
  onDismiss,
}: MotionPanelProps) {
  const off = phase === 'off';
  const direction = speed > 0 ? 'Right' : speed < 0 ? 'Left' : 'Neutral';
  const heading = {
    off: 'Motion preview',
    starting: 'Starting',
    calibrating: 'Calibrating',
    active: direction,
  };
  const guidance = {
    off: 'Tilt to steer. Flick sideways to spin.',
    starting: 'Allow motion access if prompted.',
    calibrating: 'Hold still to set your neutral position.',
    active: canFlick ? `Sideways flicks · ${flicks}` : 'Tilt only. No acceleration data.',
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
          </h2>
          {phase === 'active' && (
            <span className="font-mono text-small">{Math.abs(speed).toFixed(2)} rad/s</span>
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
