import { IsUUID } from 'class-validator';

/** La ficha a la que se une una cita que se dio solo con nombre y teléfono. */
export class LinkAppointmentPatientDto {
  @IsUUID()
  patientId!: string;
}
