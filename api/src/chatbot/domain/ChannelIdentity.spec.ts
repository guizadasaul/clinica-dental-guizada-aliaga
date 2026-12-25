import {
  DEFAULT_LINK_MAX_IDLE_DAYS,
  isIdleIdentity,
  needsUsageMark,
} from './ChannelIdentity';

const LINKED = new Date('2026-09-26T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

function after(days: number, from: Date = LINKED): Date {
  return new Date(from.getTime() + days * DAY);
}

describe('ChannelIdentity', () => {
  it('por defecto un vínculo vence a los 90 días sin uso', () => {
    expect(DEFAULT_LINK_MAX_IDLE_DAYS).toBe(90);
  });

  describe('isIdleIdentity', () => {
    it('sin uso todavía, cuenta desde el día en que se vinculó', () => {
      const identity = { verifiedAt: LINKED, lastUsedAt: null };

      expect(isIdleIdentity(identity, after(90), 90)).toBe(false);
      expect(isIdleIdentity(identity, after(90.01), 90)).toBe(true);
    });

    it('con uso, cuenta desde el último mensaje', () => {
      const identity = { verifiedAt: LINKED, lastUsedAt: after(60) };

      expect(isIdleIdentity(identity, after(149), 90)).toBe(false);
      expect(isIdleIdentity(identity, after(151), 90)).toBe(true);
    });
  });

  describe('needsUsageMark', () => {
    it('la primera vez siempre se anota', () => {
      expect(needsUsageMark({ lastUsedAt: null }, LINKED)).toBe(true);
    });

    it('después, una vez por día', () => {
      const identity = { lastUsedAt: LINKED };

      expect(needsUsageMark(identity, after(0.5))).toBe(false);
      expect(needsUsageMark(identity, after(1))).toBe(true);
    });
  });
});
