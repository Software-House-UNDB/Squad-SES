import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { urlDoFrontend } from '../../common/frontend-url.js';
import { EmailService } from '../../email/email.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  emailProcessoAprovado,
  emailProcessoConcluido,
  emailProcessoPendencia,
} from './emails-status.js';

export type StatusNotificado = 'pendencia' | 'aprovado' | 'concluido';

// Avisa o representante que criou o processo quando ele volta com pendência,
// é aprovado ou é concluído (decisão de TL: no MVP, o criador).
// Quem chama dispara DEPOIS do commit da transição, e este serviço nunca lança:
// uma falha de e-mail fica no log e não desfaz nem atrapalha a transição.
@Injectable()
export class NotificacoesService {
  private readonly logger = new Logger(NotificacoesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    private readonly config: ConfigService,
  ) {}

  async notificarStatus(processoId: string, status: StatusNotificado): Promise<void> {
    try {
      const processo = await this.prisma.processo.findUnique({
        where: { id: processoId },
        select: {
          enviadoEm: true,
          observacaoAnalise: true,
          criadoPor: { select: { nome: true, email: true } },
          _count: { select: { estagiarios: true } },
        },
      });
      if (!processo) return;

      const dados = {
        nome: processo.criadoPor.nome,
        // Sem FRONTEND_URL em produção, urlDoFrontend lança 503 (#106): cai no
        // catch abaixo e o aviso não sai com link para localhost.
        url: `${urlDoFrontend(this.config)}/gerenciamento/meus-processos/${processoId}`,
        enviadoEm: processo.enviadoEm,
        estagiarios: processo._count.estagiarios,
      };
      const conteudo =
        status === 'pendencia'
          ? emailProcessoPendencia({ ...dados, motivo: processo.observacaoAnalise })
          : status === 'aprovado'
            ? emailProcessoAprovado(dados)
            : emailProcessoConcluido(dados);

      await this.email.enviar({ para: processo.criadoPor.email, ...conteudo });
    } catch (erro) {
      // Sem o e-mail do destinatário no log (dado pessoal): o id do processo basta.
      this.logger.error(
        `Falha ao avisar o representante (${status}) do processo ${processoId}`,
        erro instanceof Error ? erro.stack : String(erro),
      );
    }
  }
}
