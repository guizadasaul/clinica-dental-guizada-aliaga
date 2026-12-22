import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsUUID } from 'class-validator';

/** Tope de fichas por llamada: sobra para los pacientes de un día de agenda. */
export const MAX_BRIEF_IDS = 50;

export class PatientBriefsQueryDto {
  /**
   * `?ids=<uuid>,<uuid>`: un solo parámetro con los ids de ficha separados
   * por coma, de 1 a 50. Cualquier otra forma (repetir el parámetro, `ids[]=`)
   * no se parte y la rechaza IsArray. Un `ids=` vacío queda como [''] y lo
   * rechaza IsUUID, igual que un id mal formado.
   */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.split(',') : undefined,
  )
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_BRIEF_IDS)
  @IsUUID('all', { each: true })
  ids!: string[];
}
