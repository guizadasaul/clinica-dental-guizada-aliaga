import { normalizeForSearch, searchWords } from './search-text.util';

describe('search-text.util', () => {
  it('quita tildes y mayúsculas', () => {
    expect(normalizeForSearch('Ana Pérez ÑANDÚ')).toBe('ana perez nandu');
  });

  it('separa en palabras y descarta los espacios de más', () => {
    expect(searchWords('  Ana   PÉREZ ')).toEqual(['ana', 'perez']);
  });

  it('sin búsqueda no hay palabras', () => {
    expect(searchWords(undefined)).toEqual([]);
    expect(searchWords('   ')).toEqual([]);
  });
});
