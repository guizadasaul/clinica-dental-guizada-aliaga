import { IsBoolean } from 'class-validator';

/** PATCH /admin/doctors/:id/whatsapp-assistant. */
export class SetWhatsappAssistantDto {
  @IsBoolean({ message: 'enabled debe ser true o false' })
  enabled!: boolean;
}
