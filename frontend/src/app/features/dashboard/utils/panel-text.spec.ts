import { countWord, firstNameOf, greetingAtHour, helloLine, longDate } from './panel-text';

describe('panel-text', () => {
  it('las cantidades van en palabras hasta diez', () => {
    expect(countWord(1, 'una')).toBe('una');
    expect(countWord(2, 'un')).toBe('dos');
    expect(countWord(10, 'un')).toBe('diez');
    expect(countWord(11, 'un')).toBe('11');
  });

  it.each([
    [0, 'Buenos días'],
    [11, 'Buenos días'],
    [12, 'Buenas tardes'],
    [18, 'Buenas tardes'],
    [19, 'Buenas noches'],
  ])('a las %i h: %s', (hour, greeting) => {
    expect(greetingAtHour(hour)).toBe(greeting);
  });

  it('la fecha larga va sin coma', () => {
    expect(longDate('2026-12-24')).toBe('jueves 24 de diciembre');
  });

  it('el saludo usa la hora y el día de la clínica, no los del aparato', () => {
    // 02:30 UTC del 25 son las 22:30 del 24 en Bolivia.
    expect(helloLine('María', new Date('2026-12-25T02:30:00Z'))).toBe('Buenas noches, María · jueves 24 de diciembre');
    expect(helloLine('María', new Date('2026-12-24T13:00:00Z'))).toBe('Buenos días, María · jueves 24 de diciembre');
  });

  it('toma el primer nombre, o el que se le da si no hay', () => {
    expect(firstNameOf(' María Fernanda Quispe', 'Paciente')).toBe('María');
    expect(firstNameOf(null, 'Paciente')).toBe('Paciente');
    expect(firstNameOf('  ', 'Paciente')).toBe('Paciente');
  });
});
