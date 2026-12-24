import { initialsOf } from './initials.util';

describe('initialsOf', () => {
  it.each([
    ['Dra. Ana Pérez', 'AP'],
    ['Dr. Tomás', 'T'],
    ['ana maría pérez', 'AM'],
    ['', ''],
    [null, ''],
  ])('%s → "%s"', (name, initials) => {
    expect(initialsOf(name)).toBe(initials);
  });
});
