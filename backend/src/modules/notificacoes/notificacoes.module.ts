import { Module } from '@nestjs/common';
import { EmailModule } from '../../email/email.module.js';
import { NotificacoesService } from './notificacoes.service.js';

// Usado pela máquina de estados (processos) e pela conclusão (assinaturas),
// sem que um módulo dependa do outro.
@Module({
  imports: [EmailModule],
  providers: [NotificacoesService],
  exports: [NotificacoesService],
})
export class NotificacoesModule {}
