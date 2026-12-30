import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import type { CreatePatientRequest } from '../../../../models/patient.request';
import type { Patient } from '../../../../models/patient.model';
import { StepPatientDataComponent } from './step-patient-data';

function setup() {
  TestBed.configureTestingModule({
    imports: [StepPatientDataComponent],
    providers: [provideTranslateService({ defaultLanguage: 'es' })],
  });
  return TestBed.createComponent(StepPatientDataComponent);
}

function el<T extends Element>(fixture: ReturnType<typeof setup>, selector: string): T {
  return (fixture.nativeElement as HTMLElement).querySelector(selector) as T;
}

function elAll<T extends Element>(fixture: ReturnType<typeof setup>, selector: string): T[] {
  return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll(selector)) as T[];
}

function type(input: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input'));
}

function select(sel: HTMLSelectElement, value: string): void {
  sel.value = value;
  sel.dispatchEvent(new Event('change'));
}

function submitForm(fixture: ReturnType<typeof setup>): void {
  el<HTMLFormElement>(fixture, 'form').dispatchEvent(new Event('submit'));
}

async function settle(fixture: ReturnType<typeof setup>): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
}

const FIRST_NAME = '#firstName';
const LAST_NAME_PATERNAL = '#lastNamePaternal';
const BIRTH_DATE = '#birthDate';
const BIRTH_PLACE = '#birthPlace';
const SEX = '#sex';
const OCCUPATION = '#occupation';
const DOCUMENT_TYPE = '#documentType';
const DNI = '#dni';
const EMAIL = '#email';
const ADDRESS = '#address';
const ZONA = '#zona';
const CIUDAD = '#ciudad';
const EMERGENCY_CONTACT_FIRST_NAME = '#emergencyContactFirstName';
const EMERGENCY_CONTACT_LAST_NAME = '#emergencyContactLastName';
const EMERGENCY_CONTACT_RELATIONSHIP = '#emergencyContactRelationship';
// Hay dos <app-phone-input> en el formulario: teléfono del paciente primero,
// teléfono del contacto de emergencia después — mismo orden que en el DOM.
const PHONE_NATIONAL_INPUTS = '.phone-input__national';

function pastIsoDate(years: number): string {
  const date = new Date();
  date.setFullYear(date.getFullYear() - years);
  return date.toISOString().slice(0, 10);
}

function futureIsoDate(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Completa todos los campos obligatorios del step con datos válidos. */
function fillRequiredFields(fixture: ReturnType<typeof setup>): void {
  type(el(fixture, FIRST_NAME), 'Juan');
  type(el(fixture, LAST_NAME_PATERNAL), 'Perez');
  type(el<HTMLInputElement>(fixture, BIRTH_DATE), pastIsoDate(30));
  type(el(fixture, BIRTH_PLACE), 'La Paz');
  select(el<HTMLSelectElement>(fixture, SEX), 'masculino');
  type(el(fixture, OCCUPATION), 'Ingeniero');
  select(el<HTMLSelectElement>(fixture, DOCUMENT_TYPE), 'ci');
  type(el(fixture, DNI), '12345678');
  type(el(fixture, EMAIL), 'juan@correo.com');
  type(el(fixture, ADDRESS), 'Av. Siempre Viva 123');
  type(el(fixture, ZONA), 'Zona Norte');
  type(el(fixture, CIUDAD), 'Cochabamba');
  type(el(fixture, EMERGENCY_CONTACT_FIRST_NAME), 'Maria');
  type(el(fixture, EMERGENCY_CONTACT_LAST_NAME), 'Perez');
  type(el(fixture, EMERGENCY_CONTACT_RELATIONSHIP), 'Madre');
  const [, emergencyPhoneNational] = elAll<HTMLInputElement>(fixture, PHONE_NATIONAL_INPUTS);
  type(emergencyPhoneNational, '77777777');
}

describe('StepPatientDataComponent', () => {
  it('cambiar un teléfono, el suyo o el de emergencia, avisa que hay un cambio; abrir la ficha no', async () => {
    const fixture = setup();
    const edited = vi.fn();
    fixture.componentInstance.edited.subscribe(edited);
    fixture.componentRef.setInput('prefill', {
      firstName: 'Lucía',
      lastNamePaternal: 'Vargas',
      phone: '+59170012345',
      emergencyContactPhone: '',
    });
    await settle(fixture);
    expect(edited).not.toHaveBeenCalled();

    const [own, emergency] = elAll<HTMLInputElement>(fixture, PHONE_NATIONAL_INPUTS);
    type(own, '70012346');
    type(emergency, '77777777');

    expect(edited).toHaveBeenCalledTimes(2);
  });

  it('marca en rojo los campos obligatorios vacíos al enviar, sin emitir', async () => {
    const fixture = setup();
    await settle(fixture);

    const emitted: unknown[] = [];
    fixture.componentInstance.submitStep.subscribe((value) => emitted.push(value));

    submitForm(fixture);
    await settle(fixture);

    expect(emitted).toHaveLength(0);
    expect(el(fixture, `${FIRST_NAME}.step-form__input--invalid`)).toBeTruthy();
    expect(el(fixture, `${LAST_NAME_PATERNAL}.step-form__input--invalid`)).toBeTruthy();
    expect(el(fixture, `${BIRTH_DATE}.step-form__input--invalid`)).toBeTruthy();
    expect(el(fixture, `${BIRTH_PLACE}.step-form__input--invalid`)).toBeTruthy();
    expect(el(fixture, `${OCCUPATION}.step-form__input--invalid`)).toBeTruthy();
    expect(el(fixture, `${DOCUMENT_TYPE}.step-form__input--invalid`)).toBeNull();
    expect(el(fixture, `${DNI}.step-form__input--invalid`)).toBeNull();
    expect(el(fixture, `${ADDRESS}.step-form__input--invalid`)).toBeTruthy();
    expect(el(fixture, `${ZONA}.step-form__input--invalid`)).toBeTruthy();
    expect(el(fixture, `${CIUDAD}.step-form__input--invalid`)).toBeTruthy();
    expect(el(fixture, `${EMERGENCY_CONTACT_FIRST_NAME}.step-form__input--invalid`)).toBeTruthy();
    expect(el(fixture, `${EMERGENCY_CONTACT_LAST_NAME}.step-form__input--invalid`)).toBeTruthy();
    expect(el(fixture, `${EMERGENCY_CONTACT_RELATIONSHIP}.step-form__input--invalid`)).toBeTruthy();
    expect(el(fixture, '#firstName-err')?.textContent).toContain('El nombre es obligatorio.');
  });

  describe('documento, opcional pero completo', () => {
    async function submitWithDocument(kind: string, number: string, existing?: Partial<Patient>) {
      const fixture = setup();
      if (existing) {
        fixture.componentRef.setInput('existingPatient', existing as Patient);
      }
      await settle(fixture);
      const emitted: Omit<CreatePatientRequest, 'userId'>[] = [];
      fixture.componentInstance.submitStep.subscribe((value) => emitted.push(value));
      fillRequiredFields(fixture);
      select(el<HTMLSelectElement>(fixture, DOCUMENT_TYPE), kind);
      await settle(fixture);
      type(el(fixture, DNI), number);
      submitForm(fixture);
      await settle(fixture);
      return { fixture, emitted };
    }

    it('sin documento se registra igual, y no manda nada', async () => {
      const { emitted } = await submitWithDocument('', '');

      expect(emitted).toHaveLength(1);
      expect(emitted[0]).not.toHaveProperty('documentType');
      expect(emitted[0]).not.toHaveProperty('dni');
    });

    it('con el tipo elegido pide el número', async () => {
      const { fixture, emitted } = await submitWithDocument('ci', '');

      expect(emitted).toHaveLength(0);
      expect(el(fixture, '#dni-err')?.textContent).toContain('Falta el número de CI.');
      expect(el(fixture, '#documentType-err')).toBeNull();
    });

    it('con el número escrito pide el tipo', async () => {
      const { fixture, emitted } = await submitWithDocument('', '1234567');

      expect(emitted).toHaveLength(0);
      expect(el(fixture, '#documentType-err')?.textContent).toContain('Elige el tipo de documento.');
    });

    it('«Sin documento» en una ficha que lo tenía borra el número y lo quita al guardar', async () => {
      const { fixture, emitted } = await submitWithDocument('', '', {
        firstName: 'Maria',
        lastNamePaternal: 'Lopez',
        documentType: 'ci',
        dni: '1234567',
      });

      expect(el<HTMLInputElement>(fixture, DNI).value).toBe('');
      expect(emitted[0]).toMatchObject({ documentType: null, dni: null });
    });
  });

  // Un número es de una sola persona: un niño va sin el suyo.
  describe('teléfono y correo, opcionales', () => {
    async function submitWith(
      fixture: ReturnType<typeof setup>,
      { email, phone }: { email?: string; phone?: string },
    ) {
      const emitted: Omit<CreatePatientRequest, 'userId'>[] = [];
      fixture.componentInstance.submitStep.subscribe((value) => emitted.push(value));
      fillRequiredFields(fixture);
      type(el(fixture, EMAIL), email ?? '');
      if (phone) {
        const [patientPhone] = elAll<HTMLInputElement>(fixture, PHONE_NATIONAL_INPUTS);
        type(patientPhone, phone);
      }
      await settle(fixture);
      submitForm(fixture);
      await settle(fixture);
      return emitted;
    }

    it('sin teléfono ni correo también se registra: queda su contacto de emergencia', async () => {
      const fixture = setup();
      await settle(fixture);

      const emitted = await submitWith(fixture, {});

      expect(emitted).toHaveLength(1);
      expect(emitted[0].phone).toBeUndefined();
      expect(emitted[0].email).toBeUndefined();
      expect(emitted[0].emergencyContactPhone).toMatch(/^\+591/);
    });

    it('con solo el correo emite, normalizado, y sin teléfono', async () => {
      const fixture = setup();
      await settle(fixture);

      const emitted = await submitWith(fixture, { email: '  Ana@Correo.COM ' });

      expect(emitted).toHaveLength(1);
      expect(emitted[0].email).toBe('ana@correo.com');
      expect(emitted[0].phone).toBeUndefined();
    });

    it('con solo el teléfono emite sin correo', async () => {
      const fixture = setup();
      await settle(fixture);

      const emitted = await submitWith(fixture, { phone: '71234567' });

      expect(emitted).toHaveLength(1);
      expect(emitted[0].phone).toBe('+59171234567');
      expect(emitted[0].email).toBeUndefined();
    });

    it('un correo con formato inválido no emite, aunque haya teléfono', async () => {
      const fixture = setup();
      await settle(fixture);

      const emitted = await submitWith(fixture, { email: 'ana@', phone: '71234567' });

      expect(emitted).toHaveLength(0);
      expect(el(fixture, '#email-err')?.textContent).toContain('no es válido');
    });
  });

  it('rechaza una fecha de nacimiento futura sin llegar a emitir', async () => {
    const fixture = setup();
    await settle(fixture);

    const emitted: unknown[] = [];
    fixture.componentInstance.submitStep.subscribe((value) => emitted.push(value));

    type(el(fixture, FIRST_NAME), 'Juan');
    type(el(fixture, LAST_NAME_PATERNAL), 'Perez');
    type(el<HTMLInputElement>(fixture, BIRTH_DATE), futureIsoDate(1));
    submitForm(fixture);
    await settle(fixture);

    expect(emitted).toHaveLength(0);
    expect(el(fixture, '#birthDate-err')?.textContent).toContain('La fecha no puede ser futura.');
  });

  // Campos que pasaron a obligatorios: sin ellos, el submit no emite aunque
  // nombre/apellido/fecha de nacimiento estén completos.
  it('no emite si falta algún campo recién vuelto obligatorio (ej. DNI)', async () => {
    const fixture = setup();
    await settle(fixture);

    const emitted: unknown[] = [];
    fixture.componentInstance.submitStep.subscribe((value) => emitted.push(value));

    fillRequiredFields(fixture);
    type(el(fixture, DNI), ''); // el único que queda vacío
    submitForm(fixture);
    await settle(fixture);

    expect(emitted).toHaveLength(0);
    expect(el(fixture, `${DNI}.step-form__input--invalid`)).toBeTruthy();
  });

  // Mínimo de 3 caracteres: una sola letra o un solo número ya no alcanzan.
  it('rechaza un campo de texto libre con menos de 3 caracteres', async () => {
    const fixture = setup();
    await settle(fixture);

    const emitted: unknown[] = [];
    fixture.componentInstance.submitStep.subscribe((value) => emitted.push(value));

    fillRequiredFields(fixture);
    type(el(fixture, OCCUPATION), 'A1');
    submitForm(fixture);
    await settle(fixture);

    expect(emitted).toHaveLength(0);
    expect(el(fixture, `${OCCUPATION}.step-form__input--invalid`)).toBeTruthy();
    expect(el(fixture, '#occupation-err')?.textContent).toContain('al menos 3 caracteres');
  });

  it(
    'aserción central: normaliza nombre, documento y teléfono al emitir ' +
      '("  aDrIaN   mercado " + " 1234567-lp " + "75550198" → Adrian Mercado / 1234567-LP / +59175550198)',
    async () => {
      const fixture = setup();
      await settle(fixture);

      const emitted: Omit<CreatePatientRequest, 'userId'>[] = [];
      fixture.componentInstance.submitStep.subscribe((value) => emitted.push(value));

      fillRequiredFields(fixture);
      type(el(fixture, FIRST_NAME), '  aDrIaN   mercado ');
      type(el(fixture, LAST_NAME_PATERNAL), 'Claros');
      type(el(fixture, DNI), ' 1234567-lp ');
      const [patientPhoneNational] = elAll<HTMLInputElement>(fixture, PHONE_NATIONAL_INPUTS);
      type(patientPhoneNational, '75550198');
      submitForm(fixture);
      await settle(fixture);

      expect(emitted).toHaveLength(1);
      expect(emitted[0]).toMatchObject({
        firstName: 'Adrian Mercado',
        dni: '1234567-LP',
        phone: '+59175550198',
      });
    },
  );

  // CLI-183: los textos cortos salen con mayúscula inicial y un solo espacio.
  describe('formato de los textos cortos (CLI-183)', () => {
    it('al enviar, nombres, lugar, zona, ciudad, ocupación, dirección y parentesco van con mayúscula inicial', async () => {
      const fixture = setup();
      await settle(fixture);
      const emitted: Omit<CreatePatientRequest, 'userId'>[] = [];
      fixture.componentInstance.submitStep.subscribe((value) => emitted.push(value));

      fillRequiredFields(fixture);
      type(el(fixture, FIRST_NAME), '  juan   carlos ');
      type(el(fixture, BIRTH_PLACE), 'santa   cruz ');
      type(el(fixture, OCCUPATION), ' ingeniero   en sistemas');
      type(el(fixture, ADDRESS), 'av.  6 de agosto   y calle sucre');
      type(el(fixture, ZONA), '  zona   norte ');
      type(el(fixture, CIUDAD), 'cochabamba ');
      type(el(fixture, EMERGENCY_CONTACT_RELATIONSHIP), ' madre ');
      submitForm(fixture);
      await settle(fixture);

      expect(emitted).toHaveLength(1);
      expect(emitted[0]).toMatchObject({
        firstName: 'Juan Carlos',
        birthPlace: 'Santa Cruz',
        occupation: 'Ingeniero en Sistemas',
        address: 'Av. 6 de Agosto y Calle Sucre',
        zona: 'Zona Norte',
        ciudad: 'Cochabamba',
        emergencyContactRelationship: 'Madre',
      });
    });

    it('al salir del campo lo deja como se va a guardar', async () => {
      const fixture = setup();
      await settle(fixture);

      for (const [selector, typed, shown] of [
        [FIRST_NAME, '  juan   carlos ', 'Juan Carlos'],
        [ZONA, 'zona   norte', 'Zona Norte'],
        [OCCUPATION, 'ingeniero', 'Ingeniero'],
      ]) {
        const input = el<HTMLInputElement>(fixture, selector);
        type(input, typed);
        input.dispatchEvent(new Event('blur'));
        await settle(fixture);
        expect(el<HTMLInputElement>(fixture, selector).value).toBe(shown);
      }
    });

    it('los textos largos conservan su redacción, solo sin espacios de más', async () => {
      const fixture = setup();
      await settle(fixture);
      const emitted: Omit<CreatePatientRequest, 'userId'>[] = [];
      fixture.componentInstance.submitStep.subscribe((value) => emitted.push(value));

      fillRequiredFields(fixture);
      type(el(fixture, '#consultationReason'), '  dolor   en la muela  DERECHA ');
      submitForm(fixture);
      await settle(fixture);

      expect(emitted[0].consultationReason).toBe('dolor en la muela DERECHA');
    });
  });

  it('acepta el envío con los obligatorios completos y los opcionales vacíos', async () => {
    const fixture = setup();
    await settle(fixture);

    const emitted: Omit<CreatePatientRequest, 'userId'>[] = [];
    fixture.componentInstance.submitStep.subscribe((value) => emitted.push(value));

    fillRequiredFields(fixture);
    submitForm(fixture);
    await settle(fixture);

    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({
      firstName: 'Juan',
      lastNamePaternal: 'Perez',
      lastNameMaternal: undefined,
      birthDate: pastIsoDate(30),
      birthPlace: 'La Paz',
      sex: 'masculino',
      occupation: 'Ingeniero',
      address: 'Av. Siempre Viva 123',
      zona: 'Zona Norte',
      ciudad: 'Cochabamba',
      phone: undefined,
      email: 'juan@correo.com',
      documentType: 'ci',
      dni: '12345678',
      emergencyContactFirstName: 'Maria',
      emergencyContactLastName: 'Perez',
      emergencyContactPhone: '+59177777777',
      emergencyContactRelationship: 'Madre',
      consultationReason: undefined,
      lastDentistVisit: undefined,
      lastVisitTreatment: undefined,
      familyHistory: undefined,
    });
  });

  describe('lugar de nacimiento, zona y ciudad con sugerencias (CLI-178)', () => {
    it('sugiere los valores ya usados y elegir uno completa el campo', async () => {
      const fixture = setup();
      fixture.componentRef.setInput('fieldOptions', {
        birthPlaces: ['Cochabamba', 'La Paz'],
        zonas: ['Zona Norte', 'Zona Sur'],
        ciudades: ['Quillacollo'],
      });
      await settle(fixture);
      const emitted: Omit<CreatePatientRequest, 'userId'>[] = [];
      fixture.componentInstance.submitStep.subscribe((v) => emitted.push(v));

      fillRequiredFields(fixture);
      type(el(fixture, ZONA), 'sur');
      await settle(fixture);
      const options = elAll<HTMLElement>(fixture, '.suggest-input__option');
      expect(options.map((o) => o.textContent?.trim())).toEqual(['Zona Sur']);

      options[0].dispatchEvent(new MouseEvent('mousedown', { cancelable: true }));
      await settle(fixture);
      submitForm(fixture);
      await settle(fixture);

      expect(emitted[0].zona).toBe('Zona Sur');
    });

    it('acepta un valor nuevo que no está entre las sugerencias', async () => {
      const fixture = setup();
      fixture.componentRef.setInput('fieldOptions', { birthPlaces: [], zonas: [], ciudades: ['Quillacollo'] });
      await settle(fixture);
      const emitted: Omit<CreatePatientRequest, 'userId'>[] = [];
      fixture.componentInstance.submitStep.subscribe((v) => emitted.push(v));

      fillRequiredFields(fixture);
      type(el(fixture, CIUDAD), 'Sacaba');
      submitForm(fixture);
      await settle(fixture);

      expect(emitted[0].ciudad).toBe('Sacaba');
    });

    it('zona y ciudad aceptan 2 caracteres, igual que la API', async () => {
      const fixture = setup();
      await settle(fixture);
      const emitted: unknown[] = [];
      fixture.componentInstance.submitStep.subscribe((v) => emitted.push(v));

      fillRequiredFields(fixture);
      type(el(fixture, ZONA), 'Z1');
      submitForm(fixture);
      await settle(fixture);

      expect(emitted).toHaveLength(1);
    });
  });

  describe('número de documento (CLI-177)', () => {
    it('no hay campo aparte para la extensión de la CI', async () => {
      const fixture = setup();
      await settle(fixture);
      select(el<HTMLSelectElement>(fixture, DOCUMENT_TYPE), 'ci');
      await settle(fixture);

      expect(el(fixture, '#documentExtension')).toBeNull();
      expect(el<HTMLInputElement>(fixture, DNI).getAttribute('maxlength')).toBe('12');
    });

    it.each([['12.345.678'], ['12 345 678']])(
      'rechaza %p con un mensaje que nombra la CI, no "DNI"',
      async (value) => {
        const fixture = setup();
        await settle(fixture);
        const emitted: unknown[] = [];
        fixture.componentInstance.submitStep.subscribe((v) => emitted.push(v));

        fillRequiredFields(fixture);
        select(el<HTMLSelectElement>(fixture, DOCUMENT_TYPE), 'ci');
        type(el(fixture, DNI), value);
        submitForm(fixture);
        await settle(fixture);

        expect(emitted).toHaveLength(0);
        const message = el(fixture, '#dni-err')?.textContent ?? '';
        expect(message).toContain('El número de CI');
        expect(message).toContain('1234567-LP');
        expect(message).not.toContain('DNI');
      },
    );

    it('con pasaporte el mensaje habla del pasaporte', async () => {
      const fixture = setup();
      await settle(fixture);

      fillRequiredFields(fixture);
      select(el<HTMLSelectElement>(fixture, DOCUMENT_TYPE), 'pasaporte');
      type(el(fixture, DNI), 'AB.123');
      submitForm(fixture);
      await settle(fixture);

      expect(el(fixture, '#dni-err')?.textContent).toContain('El número de pasaporte');
    });
  });

  it('precarga los campos con el paciente existente (modo edición)', async () => {
    const fixture = setup();
    const patient: Patient = {
      id: 'p1',
      userId: 'u1',
      firstName: 'Maria',
      lastNamePaternal: 'Lopez',
      lastNameMaternal: null,
      birthDate: '1990-05-20T00:00:00.000Z',
      birthPlace: null,
      sex: null,
      occupation: null,
      address: null,
      zona: null,
      ciudad: null,
      phone: '+59177001122',
      emergencyContactFirstName: null,
      emergencyContactLastName: null,
      emergencyContactPhone: null,
      emergencyContactRelationship: null,
      consultationReason: null,
      lastDentistVisit: null,
      lastVisitTreatment: null,
      familyHistory: null,
      documentType: null,
      dni: '87654321',
      createdAt: '2020-01-01T00:00:00.000Z',
      updatedAt: '2020-01-01T00:00:00.000Z',
      assignedDoctorId: null,
    };
    fixture.componentRef.setInput('existingPatient', patient);
    await settle(fixture);

    expect(el<HTMLInputElement>(fixture, FIRST_NAME).value).toBe('Maria');
    expect(el<HTMLInputElement>(fixture, LAST_NAME_PATERNAL).value).toBe('Lopez');
    expect(el<HTMLInputElement>(fixture, BIRTH_DATE).value).toBe('1990-05-20');
    expect(el<HTMLInputElement>(fixture, DNI).value).toBe('87654321');
  });

  // Paciente ya guardado con contacto de emergencia válido: reenviar el
  // step sin re-tocar el teléfono de emergencia no debe bloquear el submit.
  it('no exige re-tocar el teléfono de emergencia si el paciente ya lo tenía cargado', async () => {
    const fixture = setup();
    const patient: Patient = {
      id: 'p1',
      userId: 'u1',
      firstName: 'Maria',
      lastNamePaternal: 'Lopez',
      lastNameMaternal: null,
      birthDate: '1990-05-20T00:00:00.000Z',
      birthPlace: 'La Paz',
      sex: 'femenino',
      occupation: 'Doctora',
      address: 'Calle Falsa 123',
      zona: 'Zona Sur',
      ciudad: 'La Paz',
      phone: null,
      email: 'maria@correo.com',
      emergencyContactFirstName: 'Pedro',
      emergencyContactLastName: 'Lopez',
      emergencyContactPhone: '+59177001122',
      emergencyContactRelationship: 'Padre',
      consultationReason: null,
      lastDentistVisit: null,
      lastVisitTreatment: null,
      familyHistory: null,
      documentType: 'ci',
      dni: '87654321',
      createdAt: '2020-01-01T00:00:00.000Z',
      updatedAt: '2020-01-01T00:00:00.000Z',
      assignedDoctorId: null,
    };
    fixture.componentRef.setInput('existingPatient', patient);
    await settle(fixture);

    const emitted: unknown[] = [];
    fixture.componentInstance.submitStep.subscribe((value) => emitted.push(value));

    submitForm(fixture);
    await settle(fixture);

    expect(emitted).toHaveLength(1);
  });

  it('vaciar el teléfono de una ficha que lo tenía manda null, para quitarlo', async () => {
    const fixture = setup();
    fixture.componentRef.setInput('existingPatient', {
      id: 'p1',
      firstName: 'Maria',
      lastNamePaternal: 'Lopez',
      phone: '+59171234567',
    } as Patient);
    await settle(fixture);
    fillRequiredFields(fixture);
    const [patientPhone] = elAll<HTMLInputElement>(fixture, PHONE_NATIONAL_INPUTS);
    type(patientPhone, '');
    await settle(fixture);
    const emitted: Omit<CreatePatientRequest, 'userId'>[] = [];
    fixture.componentInstance.submitStep.subscribe((value) => emitted.push(value));

    submitForm(fixture);
    await settle(fixture);

    expect(emitted).toHaveLength(1);
    expect(emitted[0].phone).toBeNull();
  });

  describe('lo que se anotó al darle hora', () => {
    const prefill = {
      firstName: 'Lucía',
      lastNamePaternal: 'Vargas',
      phone: '+59170012345',
      emergencyContactPhone: '',
    };

    it('empieza con su nombre, su apellido y su teléfono, y se puede corregir', async () => {
      const fixture = setup();
      fixture.componentRef.setInput('prefill', prefill);
      await settle(fixture);

      expect(el<HTMLInputElement>(fixture, FIRST_NAME).value).toBe('Lucía');
      expect(el<HTMLInputElement>(fixture, LAST_NAME_PATERNAL).value).toBe('Vargas');
      expect(elAll<HTMLInputElement>(fixture, PHONE_NATIONAL_INPUTS).map((i) => i.value)).toEqual(['70012345', '']);

      type(el(fixture, FIRST_NAME), 'Lucía Belén');
      fixture.componentRef.setInput('prefill', { ...prefill });
      await settle(fixture);
      expect(el<HTMLInputElement>(fixture, FIRST_NAME).value).toBe('Lucía Belén');
    });

    it('un teléfono de otro paciente va como contacto de emergencia', async () => {
      const fixture = setup();
      fixture.componentRef.setInput('prefill', { ...prefill, phone: '', emergencyContactPhone: '+59170012345' });
      await settle(fixture);

      expect(elAll<HTMLInputElement>(fixture, PHONE_NATIONAL_INPUTS).map((i) => i.value)).toEqual(['', '70012345']);
    });
  });
});
