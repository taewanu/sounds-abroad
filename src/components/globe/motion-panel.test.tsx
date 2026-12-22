import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';

import { MotionPanel } from './motion-panel';

const idle = {
  speed: 0,
  verticalSpeed: 0,
  spinning: false,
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

test.each([
  [0, -1, 'Up'],
  [0, 1, 'Down'],
  [0.6, -0.8, 'Up right'],
  [-0.6, -0.8, 'Up left'],
  [0.6, 0.8, 'Down right'],
  [-0.6, 0.8, 'Down left'],
  [0.999, 0.01, 'Right'],
  [-0.01, -0.999, 'Up'],
] as const)(
  'shows the nearest direction and total speed for (%f, %f)',
  (speed, verticalSpeed, direction) => {
    render(<MotionPanel {...idle} phase="active" speed={speed} verticalSpeed={verticalSpeed} />);
    expect(screen.getByRole('heading', { name: direction })).toBeTruthy();
    expect(screen.getByText('1.00 rad/s')).toBeTruthy();
  },
);

test('keeps the direction visible during a fast spin and clears the label when steering resumes', () => {
  const { rerender } = render(
    <MotionPanel {...idle} phase="active" speed={-4} spinning canFlick flicks={1} />,
  );
  expect(screen.getByRole('heading', { name: 'Left · Fast spin' })).toBeTruthy();
  expect(screen.getByText('Left')).toBeTruthy();
  expect(screen.getByRole('status').textContent).toContain('Sideways flicks · 1');
  rerender(<MotionPanel {...idle} phase="active" speed={-1} canFlick flicks={1} />);
  expect(screen.getByRole('heading', { name: 'Left' })).toBeTruthy();
});
