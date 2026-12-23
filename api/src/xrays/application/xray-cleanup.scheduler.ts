import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { XraysService } from './xrays.service';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Una vez por día borra las radiografías que se empezaron a subir y nunca se
 * guardaron (se cerró la ficha, se cortó la conexión). El log lleva solo la
 * cantidad: ni nombres de archivo ni de pacientes.
 */
@Injectable()
export class XrayCleanupScheduler {
  private readonly logger = new Logger(XrayCleanupScheduler.name);

  constructor(private readonly xraysService: XraysService) {}

  @Cron('0 45 3 * * *', { timeZone: 'America/La_Paz' })
  async purgeAbandoned(now: Date = new Date()): Promise<void> {
    try {
      const deleted = await this.xraysService.purgeAbandoned(
        new Date(now.getTime() - DAY_MS),
      );
      if (deleted > 0) {
        this.logger.log(`Radiografías a medio subir: ${deleted} descartada(s)`);
      }
    } catch (error) {
      this.logger.warn(
        'No se pudieron limpiar las radiografías a medio subir',
        error instanceof Error ? error.message : String(error),
      );
    }
  }
}
