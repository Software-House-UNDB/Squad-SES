import { Module } from '@nestjs/common';
import { EmailModule } from '../../email/email.module.js';
import { AssinaturasModule } from '../assinaturas/assinaturas.module.js';
import { AuditoriaModule } from '../auditoria/auditoria.module.js';
import { LembretesAgendador } from './lembretes.agendador.js';
import { LembretesController } from './lembretes.controller.js';
import { LembretesParadosSesService } from './lembretes-parados-ses.service.js';
import { LembretesPendenciaService } from './lembretes-pendencia.service.js';
import { LembretesService } from './lembretes.service.js';

@Module({
  imports: [AssinaturasModule, AuditoriaModule, EmailModule],
  controllers: [LembretesController],
  providers: [
    LembretesService,
    LembretesPendenciaService,
    LembretesParadosSesService,
    LembretesAgendador,
  ],
})
export class LembretesModule {}
