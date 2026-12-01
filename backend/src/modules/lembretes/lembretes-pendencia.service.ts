import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type CalendarioUtil, type Dia, inicioDoDia, somarDias } from '../../common/dias-uteis.js';
import { urlDoFrontend } from '../../common/frontend-url.js';
import { EmailService } from '../../email/email.service.js';
import { StatusProcesso } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { emailLembretePendencia } from '../notificacoes/emails-status.js';

// Prazos confirmados pelo Thiago em 26/11 (L67): 3 dias úteis, no máximo 5 lembretes.
const DIAS_UTEIS_PADRAO = 3;
const MAXIMO_PADRAO = 5;

export type ResultadoLembretesPendencia = { enviados: number; falhas: number };

type ProcessoEmPendencia = {
  id: string;
  pendenciaEm: Date | null;
  lembretePendenciaEm: Date | null;
  lembretesPendencia: number;
  atualizadoEm: Date;
  enviadoEm: Date | null;
  observacaoAnalise: string | null;
  criadoPor: { nome: string; email: string };
  _count: { estagiarios: number };
};

// Alerta "processo parado em pendência" (L67): processo devolvido há N dias
// úteis sem reenvio → lembrete ao representante que o criou, repetido a cada
// N dias úteis, no máximo M por devolução. Roda dentro do job diário do #83
// (LembretesService), que já pula fim de semana e feriado.
@Injectable()
export class LembretesPendenciaService {
  private readonly logger = new Logger(LembretesPendenciaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    private readonly auditoria: AuditoriaService,
    private readonly config: ConfigService,
  ) {}

  async executar(
    hoje: Dia,
    agora: Date,
    calendario: CalendarioUtil,
  ): Promise<ResultadoLembretesPendencia> {
    // Devolução (ou último lembrete) até o fim do dia útil que fica N dias úteis antes de hoje.
    const diasUteis = this.numero('LEMBRETE_PENDENCIA_DIAS_UTEIS', DIAS_UTEIS_PADRAO);
    const limite = inicioDoDia(somarDias(calendario.voltarDiasUteis(hoje, diasUteis), 1));

    const parados = await this.prisma.processo.findMany({
      where: {
        status: StatusProcesso.pendencia,
        pendenciaEm: { lt: limite },
        lembretesPendencia: { lt: this.numero('LEMBRETE_PENDENCIA_MAXIMO', MAXIMO_PADRAO) },
        OR: [{ lembretePendenciaEm: null }, { lembretePendenciaEm: { lt: limite } }],
        // Conta desativada (RF-24) não recebe e-mail do sistema.
        criadoPor: { ativo: true },
      },
      select: {
        id: true,
        pendenciaEm: true,
        lembretePendenciaEm: true,
        lembretesPendencia: true,
        atualizadoEm: true,
        enviadoEm: true,
        observacaoAnalise: true,
        criadoPor: { select: { nome: true, email: true } },
        _count: { select: { estagiarios: true } },
      },
      orderBy: { pendenciaEm: 'asc' },
    });

    let enviados = 0;
    let falhas = 0;
    for (const processo of parados) {
      const resultado = await this.lembrar(processo, agora);
      if (resultado === 'enviado') enviados++;
      if (resultado === 'falha') falhas++;
    }
    if (parados.length > 0) {
      this.logger.log(`Lembretes de pendência de ${hoje}: ${enviados} enviados, ${falhas} falhas`);
    }
    return { enviados, falhas };
  }

  private async lembrar(
    processo: ProcessoEmPendencia,
    agora: Date,
  ): Promise<'enviado' | 'falha' | 'ignorado'> {
    const { id, lembretePendenciaEm: anterior, atualizadoEm } = processo;
    // Trava (mesmo padrão do #83): só quem muda a data que leu manda o e-mail.
    // Uma execução simultânea, ou um reenvio feito neste meio-tempo, não passa.
    // O atualizadoEm fica como estava: o lembrete não é uma atualização do processo
    // (a lista da coordenação mostra essa data como "última atualização").
    const { count } = await this.prisma.processo.updateMany({
      where: { id, status: StatusProcesso.pendencia, lembretePendenciaEm: anterior },
      data: {
        lembretePendenciaEm: agora,
        lembretesPendencia: { increment: 1 },
        atualizadoEm,
      },
    });
    if (count === 0) return 'ignorado';

    try {
      await this.email.enviar({
        para: processo.criadoPor.email,
        ...emailLembretePendencia({
          nome: processo.criadoPor.nome,
          // Sem FRONTEND_URL em produção, urlDoFrontend lança (#106): conta como
          // falha e o lembrete não sai com link para localhost.
          url: `${urlDoFrontend(this.config)}/gerenciamento/meus-processos/${id}`,
          enviadoEm: processo.enviadoEm,
          estagiarios: processo._count.estagiarios,
          pendenciaEm: processo.pendenciaEm ?? agora,
          motivo: processo.observacaoAnalise,
        }),
      });
    } catch (erro) {
      // Sem o e-mail do destinatário no log (dado pessoal): o id do processo basta.
      this.logger.error(
        `Falha ao enviar o lembrete de pendência do processo ${id}`,
        erro instanceof Error ? erro.stack : String(erro),
      );
      // Devolve a vez: a próxima execução tenta de novo.
      try {
        await this.prisma.processo.updateMany({
          where: { id, lembretePendenciaEm: agora },
          data: {
            lembretePendenciaEm: anterior,
            lembretesPendencia: { decrement: 1 },
            atualizadoEm,
          },
        });
      } catch (falha) {
        this.logger.error(`Lembrete de pendência do processo ${id} ficou marcado sem envio`, falha);
      }
      return 'falha';
    }

    // E-mail já saiu: falha na auditoria só vai para o log.
    try {
      await this.prisma.$transaction((tx) =>
        this.auditoria.registrar(
          tx,
          {},
          {
            acao: 'LEMBRETE',
            entidade: 'processo',
            entidadeId: id,
            dadosDepois: { motivo: 'pendencia', lembrete: processo.lembretesPendencia + 1 },
          },
        ),
      );
    } catch (falha) {
      this.logger.error(`Lembrete de pendência do processo ${id} enviado sem auditoria`, falha);
    }
    return 'enviado';
  }

  private numero(variavel: string, padrao: number): number {
    const valor = Number(this.config.get<string>(variavel) ?? padrao);
    return Number.isInteger(valor) && valor > 0 ? valor : padrao;
  }
}
