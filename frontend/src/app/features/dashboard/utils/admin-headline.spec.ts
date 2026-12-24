import { adminHeadline } from './admin-headline';

const ANA = { id: 'doctor-1', displayName: 'Dra. Ana Rojas' };
const LUIS = { id: 'doctor-2', displayName: 'Dr. Luis Soto' };

describe('adminHeadline', () => {
  it('dice lo pendiente, con el enlace que resuelve cada cosa', () => {
    const headline = adminHeadline(2, [ANA]);

    expect(headline.lead).toBe('Hay dos comentarios por revisar.');
    expect(headline.rest).toBe('Dra.\u00a0Ana Rojas todavía no se registra.');
    expect(headline.actions).toEqual([
      { label: 'Revisar comentarios', route: '/dashboard/comentarios' },
      {
        label: 'Enviar invitación',
        route: '/dashboard/doctores',
        queryParams: { vista: 'invitar', doctor: 'doctor-1' },
      },
    ]);
  });

  it('con una sola cosa pendiente, es la primera frase', () => {
    expect(adminHeadline(1, [])).toMatchObject({ lead: 'Hay un comentario por revisar.', rest: null });
    expect(adminHeadline(0, [ANA, LUIS])).toEqual({
      lead: 'Dos doctores todavía no se registran.',
      rest: null,
      actions: [{ label: 'Ver doctores', route: '/dashboard/doctores' }],
    });
    expect(adminHeadline(0, [{ id: 'x', displayName: null }]).lead).toBe('Un doctor todavía no se registra.');
  });

  it('sin nada pendiente, lo dice', () => {
    expect(adminHeadline(0, []).lead).toBe('Estás al día.');
  });

  it('si algo no se pudo consultar, no dice que está al día', () => {
    expect(adminHeadline(null, []).lead).toBe('Así va la clínica.');
    expect(adminHeadline(0, null).lead).toBe('Así va la clínica.');
    expect(adminHeadline(null, [ANA]).lead).toBe('Dra.\u00a0Ana Rojas todavía no se registra.');
  });
});
