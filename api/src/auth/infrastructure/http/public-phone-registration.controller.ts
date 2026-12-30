import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { InvitedAccountService } from '../../application/invited-account.service.js';
import { readEnvInt } from '../../../shared/env.util.js';
import { RegisterPhoneDto } from './dto/register-phone.dto.js';

const HOUR_MS = 3_600_000;

// Sin guard a propósito: lo llama alguien que todavía no tiene sesión, para
// crearse una cuenta nueva por teléfono+contraseña (CLI-27). La autorización
// es el token de invitación del DTO, que se verifica antes de crear nada.
@Controller('auth')
export class PublicPhoneRegistrationController {
  constructor(private readonly invitedAccounts: InvitedAccountService) {}

  @Post('register/phone')
  @HttpCode(HttpStatus.CREATED)
  // 30/hora por IP: en la clínica todos salen por el mismo Wi-Fi, y sin un
  // link de registro vigente no se crea nada.
  @Throttle({
    default: {
      limit: () => readEnvInt('THROTTLE_REGISTER_PHONE_PER_HOUR', 30),
      ttl: HOUR_MS,
    },
  })
  register(@Body() dto: RegisterPhoneDto): Promise<void> {
    return this.invitedAccounts.registerWithPhone(
      dto.phone,
      dto.password,
      dto.inviteToken,
    );
  }
}
