import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  MAX_BRIEF_IDS,
  PatientBriefsQueryDto,
} from './patient-briefs-query.dto';

const ID_A = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const ID_B = '0b0f6f5e-6f0c-4c56-9d57-6c3b1c0e8a11';

/** Un UUID v4 distinto por índice. */
function uuidAt(index: number): string {
  return `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
}

/** Lo mismo que hace el ValidationPipe global: transformar y después validar. */
function parse(query: Record<string, unknown>) {
  const dto = plainToInstance(PatientBriefsQueryDto, query);
  return { dto, errors: validate(dto) };
}

describe('PatientBriefsQueryDto', () => {
  it('acepta un solo id', async () => {
    const { dto, errors } = parse({ ids: ID_A });

    await expect(errors).resolves.toEqual([]);
    expect(dto.ids).toEqual([ID_A]);
  });

  it('parte los ids separados por coma', async () => {
    const { dto, errors } = parse({ ids: `${ID_A},${ID_B}` });

    await expect(errors).resolves.toEqual([]);
    expect(dto.ids).toEqual([ID_A, ID_B]);
  });

  it(`acepta hasta ${MAX_BRIEF_IDS} ids`, async () => {
    const ids = Array.from({ length: MAX_BRIEF_IDS }, (_, i) => uuidAt(i));
    const { dto, errors } = parse({ ids: ids.join(',') });

    await expect(errors).resolves.toEqual([]);
    expect(dto.ids).toHaveLength(MAX_BRIEF_IDS);
  });

  it(`rechaza más de ${MAX_BRIEF_IDS} ids`, async () => {
    const ids = Array.from({ length: MAX_BRIEF_IDS + 1 }, (_, i) => uuidAt(i));
    const errors = await parse({ ids: ids.join(',') }).errors;

    expect(errors.map((e) => e.property)).toEqual(['ids']);
    expect(errors[0].constraints).toHaveProperty('arrayMaxSize');
  });

  it.each([
    ['sin el parámetro', {}, 'isArray'],
    ['vacío', { ids: '' }, 'isUuid'],
    ['un id que no es UUID', { ids: 'patient-1' }, 'isUuid'],
    [
      'un UUID válido junto a uno mal formado',
      { ids: `${ID_A},abc` },
      'isUuid',
    ],
    ['una coma de más al final', { ids: `${ID_A},` }, 'isUuid'],
    ['espacios alrededor de la coma', { ids: `${ID_A}, ${ID_B}` }, 'isUuid'],
    [
      'el parámetro repetido en vez de separado por coma',
      { ids: [ID_A, ID_B] },
      'isArray',
    ],
    ['un objeto', { ids: { 0: ID_A } }, 'isArray'],
  ])('rechaza ids %s', async (_, query, constraint) => {
    const errors = await parse(query).errors;

    expect(errors.map((e) => e.property)).toEqual(['ids']);
    expect(errors[0].constraints).toHaveProperty(constraint);
  });

  it('una lista vacía no pasa aunque no venga del query', async () => {
    const dto = new PatientBriefsQueryDto();
    dto.ids = [];

    const errors = await validate(dto);

    expect(errors[0].constraints).toHaveProperty('arrayMinSize');
  });
});
