import { IsBoolean } from 'class-validator';

/** PATCH /admin/doctors/:id/assistant-admin-access. */
export class SetAssistantAdminAccessDto {
  @IsBoolean({ message: 'enabled debe ser true o false' })
  enabled!: boolean;
}
