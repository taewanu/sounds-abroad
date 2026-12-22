import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';

import { MotionPanel } from './motion-panel';

const idle = {
  speed: 0,
  flicks: 0,
  canFlick: false,
  message: '',
  onEnable: vi.fn(),
  onStop: vi.fn(),
  onDismiss: vi.fn(),
};

test('offers a retry after denial and keeps Stop available throughout startup', () => {
  const { rerender } = render(
    <MotionPanel {...idle} phase="off" message="Motion access denied." />,
  );
  expect(screen.getByRole('status').textContent).toBe('Motion access denied.');
  fireEvent.click(screen.getByRole('button', { name: 'Close motion preview' }));
  expect(idle.onDismiss).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'Enable' }));
  expect(idle.onEnable).toHaveBeenCalledOnce();

  for (const phase of ['starting', 'calibrating', 'active'] as const) {
    rerender(<MotionPanel {...idle} phase={phase} />);
    expect(screen.queryByRole('button', { name: 'Close motion preview' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
  }
  expect(idle.onStop).toHaveBeenCalledTimes(3);
});

test('shows land direction separately from speed and distinguishes missing acceleration from zero flicks', () => {
  const { rerender } = render(<MotionPanel {...idle} phase="active" />);
  expect(screen.getByText('Neutral')).toBeTruthy();
  expect(screen.getByRole('status').textContent).toContain('Tilt only');

  rerender(<MotionPanel {...idle} phase="active" speed={-1.25} canFlick />);
  expect(screen.getByText('Left')).toBeTruthy();
  expect(screen.getByText('1.25 rad/s')).toBeTruthy();
  expect(screen.getByRole('status').textContent).toContain('Sideways flicks · 0');

  rerender(<MotionPanel {...idle} phase="active" speed={0.75} canFlick flicks={1} />);
  expect(screen.getByText('Right')).toBeTruthy();
  expect(screen.getByRole('status').textContent).toContain('Sideways flicks · 1');
});
