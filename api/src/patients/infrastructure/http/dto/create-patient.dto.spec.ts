import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreatePatientDto } from './create-patient.dto';
import { INJECTION_PAYLOADS } from '../../../../shared/validators/__fixtures__/injection-payloads';

function isoYearsAgo(years: number): string {
  const date = new Date();
  date.setFullYear(date.getFullYear() - years);
  return date.toISOString().slice(0, 10);
}

function isoDaysFromNow(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

// Campos obligatorios: nombre, apellido paterno, fecha de nacimiento, lugar
// de nacimiento, sexo, ocupación, tipo+número de documento (CLI-54),
// dirección + zona + ciudad (CLI-54) y contacto de emergencia completo
// (nombres, apellidos, teléfono, parentesco). El resto sigue opcional.
const VALID_PATIENT = {
  firstName: 'Juan',
  lastNamePaternal: 'Claros',
  birthDate: isoYearsAgo(30),
  birthPlace: 'La Paz',
  sex: 'masculino',
  occupation: 'Ingeniero',
  documentType: 'ci',
  dni: '12345678',
  address: 'Av. Siempre Viva 123',
  zona: 'Zona Norte',
  ciudad: 'Cochabamba',
  emergencyContactFirstName: 'Maria',
  emergencyContactLastName: 'Claros',
  emergencyContactPhone: '+59177777777',
  emergencyContactRelationship: 'Madre',
};

async function validatePatient(overrides: Record<string, unknown>) {
  const dto = plainToInstance(CreatePatientDto, {
    ...VALID_PATIENT,
    ...overrides,
  });
  return validate(dto);
}

describe('CreatePatientDto', () => {
  it('acepta un paciente válido con solo los campos requeridos', async () => {
    const errors = await validatePatient({});
    expect(errors).toHaveLength(0);
  });

  it('acepta un paciente válido con todos los campos opcionales también completos', async () => {
    const errors = await validatePatient({
      lastNameMaternal: 'Perez',
      phone: '+59171234567',
      consultationReason: 'Dolor de muela',
      lastDentistVisit: isoYearsAgo(1),
      lastVisitTreatment: 'Limpieza',
      familyHistory: 'Sin antecedentes',
    });
    expect(errors).toHaveLength(0);
  });

  // Entrada real usada en la verificación manual del plan: espacios de más +
  // mayúsculas mezcladas en el nombre, documento en minúsculas con extensión.
  it('normaliza nombre con espacios de más y mayúsculas mezcladas, y el documento a mayúsculas', async () => {
    const dto = plainToInstance(CreatePatientDto, {
      ...VALID_PATIENT,
      firstName: '  aDrIaN   ',
      lastNamePaternal: 'mercado',
      dni: ' 1234567-lp ',
    });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
    expect(dto.firstName).toBe('Adrian');
    expect(dto.lastNamePaternal).toBe('Mercado');
    expect(dto.dni).toBe('1234567-LP');
  });

  // CLI-183: los textos cortos van con mayúscula inicial y un solo espacio; los
  // largos solo sin espacios de más.
  it('deja ocupación, dirección y parentesco con mayúscula inicial y un solo espacio', async () => {
    const dto = plainToInstance(CreatePatientDto, {
      ...VALID_PATIENT,
      occupation: '  ingeniero   en sistemas ',
      address: 'av.   6 de agosto   y calle sucre',
      emergencyContactRelationship: ' madre ',
    });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.occupation).toBe('Ingeniero en Sistemas');
    expect(dto.address).toBe('Av. 6 de Agosto y Calle Sucre');
    expect(dto.emergencyContactRelationship).toBe('Madre');
  });

  it('lugar, zona, ciudad y nombres también: "  santa   cruz " → "Santa Cruz"', async () => {
    const dto = plainToInstance(CreatePatientDto, {
      ...VALID_PATIENT,
      firstName: ' juan   carlos ',
      birthPlace: '  santa   cruz ',
      zona: 'zona   norte',
      ciudad: ' cochabamba ',
    });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.firstName).toBe('Juan Carlos');
    expect(dto.birthPlace).toBe('Santa Cruz');
    expect(dto.zona).toBe('Zona Norte');
    expect(dto.ciudad).toBe('Cochabamba');
  });

  it('los textos largos conservan su redacción y solo pierden los espacios de más', async () => {
    const dto = plainToInstance(CreatePatientDto, {
      ...VALID_PATIENT,
      consultationReason: '  dolor   en la muela   DERECHA ',
      lastVisitTreatment: ' Limpieza   dental ',
      familyHistory: ' diabetes   en la madre ',
    });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.consultationReason).toBe('dolor en la muela DERECHA');
    expect(dto.lastVisitTreatment).toBe('Limpieza dental');
    expect(dto.familyHistory).toBe('diabetes en la madre');
  });

  // CLI-177: sin espacios ni puntos (se rechazan, no se borran) y hasta 12.
  it.each([['12.345.678'], ['12 345 678'], ['1234567890123']])(
    'rechaza el documento %p con un mensaje que nombra el tipo',
    async (dni) => {
      const errors = await validatePatient({ documentType: 'ci', dni });
      const dniError = errors.find((e) => e.property === 'dni');
      expect(dniError).toBeDefined();
      expect(JSON.stringify(dniError?.constraints)).toContain(
        'El número de CI',
      );
      expect(JSON.stringify(dniError?.constraints)).not.toContain('DNI');
    },
  );

  it('rechaza una fecha de nacimiento futura', async () => {
    const errors = await validatePatient({ birthDate: isoDaysFromNow(1) });
    expect(errors.some((e) => e.property === 'birthDate')).toBe(true);
  });

  it('rechaza una edad fuera de 0-120 años', async () => {
    const errors = await validatePatient({ birthDate: isoYearsAgo(150) });
    expect(errors.some((e) => e.property === 'birthDate')).toBe(true);
  });

  it('rechaza lastDentistVisit anterior al nacimiento', async () => {
    const errors = await validatePatient({
      birthDate: isoYearsAgo(1),
      lastDentistVisit: isoYearsAgo(30),
    });
    expect(errors.some((e) => e.property === 'lastDentistVisit')).toBe(true);
  });

  it('rechaza lastDentistVisit futuro', async () => {
    const errors = await validatePatient({
      lastDentistVisit: isoDaysFromNow(1),
    });
    expect(errors.some((e) => e.property === 'lastDentistVisit')).toBe(true);
  });

  it('rechaza un documento mal formado luego de normalizar (muy corto)', async () => {
    const errors = await validatePatient({ dni: '123' });
    expect(errors.some((e) => e.property === 'dni')).toBe(true);
  });

  // CLI-54: (documentType, dni) es el par único real, no dni solo.
  it.each(['ci', 'pasaporte', 'nit'])(
    'acepta documentType %s',
    async (value) => {
      const errors = await validatePatient({ documentType: value });
      expect(errors).toHaveLength(0);
    },
  );

  it('rechaza un documentType fuera del enum cerrado', async () => {
    const errors = await validatePatient({ documentType: 'licencia' });
    expect(errors.some((e) => e.property === 'documentType')).toBe(true);
  });

  describe('documento, opcional pero completo', () => {
    it.each([
      ['no viene', {}],
      ['llega vacío', { documentType: '', dni: '' }],
      ['llega null, para quitarlo', { documentType: null, dni: null }],
    ])('acepta la ficha cuando %s', async (_, document) => {
      const errors = await validatePatient({
        documentType: undefined,
        dni: undefined,
        ...document,
      });
      expect(errors).toHaveLength(0);
    });

    it.each([
      ['dni', { documentType: 'ci', dni: undefined }],
      ['dni', { documentType: 'ci', dni: null }],
      ['documentType', { documentType: '', dni: '1234567' }],
      ['documentType', { documentType: null, dni: '1234567' }],
      ['documentType', { documentType: null, dni: undefined }],
    ])(
      'rechaza el que viene a medias: falta %s',
      async (property, document) => {
        const errors = await validatePatient(document);
        expect(errors.map((e) => e.property)).toContain(property);
      },
    );
  });

  it('rechaza zona vacía', async () => {
    const errors = await validatePatient({ zona: '' });
    expect(errors.some((e) => e.property === 'zona')).toBe(true);
  });

  it('rechaza ciudad vacía', async () => {
    const errors = await validatePatient({ ciudad: '' });
    expect(errors.some((e) => e.property === 'ciudad')).toBe(true);
  });

  it('rechaza zona más larga que 100 caracteres', async () => {
    const errors = await validatePatient({ zona: 'a'.repeat(101) });
    expect(errors.some((e) => e.property === 'zona')).toBe(true);
  });

  it('rechaza un sex fuera del enum cerrado', async () => {
    const errors = await validatePatient({ sex: 'otro-valor' });
    expect(errors.some((e) => e.property === 'sex')).toBe(true);
  });

  it('rechaza un teléfono que no está en E.164', async () => {
    const errors = await validatePatient({ phone: '75550198' });
    expect(errors.some((e) => e.property === 'phone')).toBe(true);
  });

  // CLI-181: el correo es opcional en el DTO (la regla "teléfono o correo" la
  // aplica el servicio) y llega normalizado.
  it('acepta un correo válido y lo deja sin espacios y en minúsculas', async () => {
    const dto = plainToInstance(CreatePatientDto, {
      ...VALID_PATIENT,
      email: '  Ana.Arce@Mail.COM ',
    });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.email).toBe('ana.arce@mail.com');
  });

  it('rechaza un correo con formato inválido', async () => {
    const errors = await validatePatient({ email: 'ana@' });
    expect(errors.some((e) => e.property === 'email')).toBe(true);
  });

  it('un correo vacío se trata como no enviado', async () => {
    const dto = plainToInstance(CreatePatientDto, {
      ...VALID_PATIENT,
      email: '',
    });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto.email).toBeUndefined();
  });

  it('"" en un campo de texto opcional se trata como no enviado (EmptyToUndefined)', async () => {
    const dto = plainToInstance(CreatePatientDto, {
      ...VALID_PATIENT,
      consultationReason: '',
    });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
    expect(dto.consultationReason).toBeUndefined();
  });

  it('rechaza address más largo que 300 caracteres', async () => {
    const errors = await validatePatient({ address: 'a'.repeat(301) });
    expect(errors.some((e) => e.property === 'address')).toBe(true);
  });

  it('rechaza consultationReason más largo que 1000 caracteres', async () => {
    const errors = await validatePatient({
      consultationReason: 'a'.repeat(1001),
    });
    expect(errors.some((e) => e.property === 'consultationReason')).toBe(true);
  });

  it('rechaza HTML en un campo de texto libre (occupation)', async () => {
    const errors = await validatePatient({
      occupation: '<script>alert(1)</script>',
    });
    expect(errors.some((e) => e.property === 'occupation')).toBe(true);
  });

  // Campos que pasaron de opcionales a obligatorios — la ficha no queda
  // completa sin lugar de nacimiento, sexo, ocupación, dirección ni contacto
  // de emergencia.
  describe.each([
    'birthPlace',
    'sex',
    'occupation',
    'address',
    'emergencyContactFirstName',
    'emergencyContactLastName',
    'emergencyContactPhone',
    'emergencyContactRelationship',
  ])('%s es obligatorio', (property) => {
    it('rechaza cuando falta', async () => {
      const errors = await validatePatient({ [property]: undefined });
      expect(errors.some((e) => e.property === property)).toBe(true);
    });

    it('rechaza cuando llega vacío', async () => {
      const errors = await validatePatient({ [property]: '' });
      expect(errors.some((e) => e.property === property)).toBe(true);
    });
  });

  // Mínimo de 3 caracteres en el texto libre — antes una sola letra o un
  // solo número pasaban sin problema.
  describe.each([
    ['birthPlace', 'La'],
    ['occupation', 'Al'],
    ['address', 'A1'],
    ['emergencyContactRelationship', 'Yo'],
    ['consultationReason', 'Ay'],
    ['lastVisitTreatment', 'X2'],
    ['familyHistory', 'Sí'],
  ])('mínimo de 3 caracteres', (property, tooShort) => {
    it(`rechaza ${property} con menos de 3 caracteres`, async () => {
      const errors = await validatePatient({ [property]: tooShort });
      expect(errors.some((e) => e.property === property)).toBe(true);
    });
  });

  it.each(['emergencyContactFirstName', 'emergencyContactLastName'])(
    'rechaza %s de una sola letra',
    async (property) => {
      const errors = await validatePatient({ [property]: 'A' });
      expect(errors.some((e) => e.property === property)).toBe(true);
    },
  );

  // CLI-177: ya no hay campo de extensión; si llega, la API lo rechaza.
  it('rechaza documentExtension (la extensión va dentro del número)', async () => {
    // Mismas opciones que el ValidationPipe de la app (app.config.ts).
    const dto = plainToInstance(CreatePatientDto, {
      ...VALID_PATIENT,
      documentExtension: 'LP',
    });
    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    expect(errors.some((e) => e.property === 'documentExtension')).toBe(true);
  });

  // "admin'--" es, carácter por carácter, letras + apostrofo + guiones — la
  // misma forma que un nombre real como "O'Brien". IsPersonName() (regla de
  // firstName/lastNamePaternal, una palabra alcanza) lo acepta por diseño —
  // ver el comentario equivalente en create-testimonial.dto.spec.ts. No es
  // un bug: Prisma parametriza, así que igual no hay inyección posible.
  const NAME_PAYLOADS = INJECTION_PAYLOADS.filter(
    (payload) => payload !== "admin'--",
  );

  describe.each(NAME_PAYLOADS)('payload de inyección: %s', (payload) => {
    it('rechaza el payload en firstName', async () => {
      const errors = await validatePatient({ firstName: payload });
      expect(errors.some((e) => e.property === 'firstName')).toBe(true);
    });

    it('rechaza el payload en lastNamePaternal', async () => {
      const errors = await validatePatient({ lastNamePaternal: payload });
      expect(errors.some((e) => e.property === 'lastNamePaternal')).toBe(true);
    });
  });

  describe.each(INJECTION_PAYLOADS)('payload de inyección: %s', (payload) => {
    it('rechaza el payload en dni', async () => {
      const errors = await validatePatient({ dni: payload });
      expect(errors.some((e) => e.property === 'dni')).toBe(true);
    });

    it('rechaza el payload en phone', async () => {
      const errors = await validatePatient({ phone: payload });
      expect(errors.some((e) => e.property === 'phone')).toBe(true);
    });
  });
});
