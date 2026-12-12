import { describe, expect, it } from 'vitest';
import { homeGame } from './games.ts';

// `/` opens on one game's tab (design doc section 7; maintainer, 12 December 2026).
describe('homeGame', () => {
  const running = (title: string) => title === 'valorant';

  it('opens on the game the viewer chose last, when a competition plays it', () => {
    expect(homeGame(['r6', 'valorant'], running, 'r6')).toBe('r6');
  });

  it('else on the first game whose league is running, else the first one', () => {
    expect(homeGame(['r6', 'valorant'], running, null)).toBe('valorant');
    expect(homeGame(['r6', 'valorant'], running, 'rocket_league')).toBe('valorant');
    expect(homeGame(['r6', 'valorant'], () => false, null)).toBe('r6');
  });

  it('has none without a competition', () => {
    expect(homeGame([], running, 'r6')).toBeNull();
  });
});
