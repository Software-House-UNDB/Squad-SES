import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  type CalendarioUtil,
  type Dia,
  diaLocal,
  inicioDoDia,
  somarDias,
} from '../../common/dias-uteis.js';
import { urlDoFrontend } from '../../common/frontend-url.js';
import { EmailService } from '../../email/email.service.js';
import { Perfil, StatusProcesso } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { emailResumoParadosSes, type ProcessoParadoSes } from '../notificacoes/emails-status.js';

// Prazo confirmado pelo Thiago em 26/11 (L67): 3 dias úteis.
const DIAS_UTEIS_PADRAO = 3;
// Chave do pg_advisory_xact_lock que serializa o resumo do dia entre execuções
// simultâneas (node-cron e o workflow do GitHub Actions). Valor arbitrário e fixo.
const TRAVA_RESUMO = 670_094;
// O envio acontece com a transação aberta (a trava só cai no commit): folga para o SMTP.
const TEMPO_LIMITE_MS = 60_000;
export const ENTIDADE_RESUMO = 'resumo_parados_ses';

// enviados/falhas contam e-mails (um por conta da coordenação); motivo explica
// por que nada saiu quando havia processos parados.
export type ResultadoResumoParadosSes = {
  processos: number;
  enviados: number;
  falhas: number;
  motivo?: 'ja_enviado' | 'sem_destinatario';
};

// Alerta "processo parado na SES" (L67): processos em enviado/em_analise há N
// dias úteis ou mais desde o último envio → 1 e-mail de resumo por dia útil a
// cada conta ativa da coordenação. Roda dentro do job diário do #83, que já
// pula fim de semana e feriado. Sem migration: o resumo do dia fica marcado por
// uma linha de auditoria (LEMBRETE / resumo_parados_ses / dia), gravada na mesma
// transação que segura a trava; se nenhum e-mail sair, nada é gravado e a
// próxima execução do dia tenta de novo.
@Injectable()
export class LembretesParadosSesService {
  private readonly logger = new Logger(LembretesParadosSesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    private readonly auditoria: AuditoriaService,
    private readonly config: ConfigService,
  ) {}

  async executar(hoje: Dia, calendario: CalendarioUtil): Promise<ResultadoResumoParadosSes> {
    // Último envio até o fim do dia útil que fica N dias úteis antes de hoje.
    const diasUteis = this.numero('LEMBRETE_PARADO_SES_DIAS_UTEIS', DIAS_UTEIS_PADRAO);
    const limite = inicioDoDia(somarDias(calendario.voltarDiasUteis(hoje, diasUteis), 1));

    const parados = await this.prisma.processo.findMany({
      where: {
        status: { in: [StatusProcesso.enviado, StatusProcesso.em_analise] },
        enviadoEm: { lt: limite },
      },
      select: { id: true, status: true, enviadoEm: true },
      orderBy: { enviadoEm: 'asc' },
    });
    if (parados.length === 0) return { processos: 0, enviados: 0, falhas: 0 };

    const destinatarios = await this.prisma.usuario.findMany({
      where: { perfil: Perfil.COORDENACAO_SES, ativo: true },
      select: { nome: true, email: true },
      orderBy: { criadoEm: 'asc' },
    });
    if (destinatarios.length === 0) {
      return { processos: parados.length, enviados: 0, falhas: 0, motivo: 'sem_destinatario' };
    }

    const processos: ProcessoParadoSes[] = parados.map((p) => ({
      numero: p.id.slice(0, 8).toUpperCase(),
      status: p.status as ProcessoParadoSes['status'],
      // O filtro garante enviadoEm preenchido.
      enviadoEm: p.enviadoEm as Date,
      diasUteis: calendario.contarDiasUteis(diaLocal(p.enviadoEm as Date), hoje),
    }));
    // Sem FRONTEND_URL em produção, urlDoFrontend lança (#106): o job registra a
    // falha e o resumo não sai com link para localhost.
    const url = `${urlDoFrontend(this.config)}/gerenciamento/processos`;

    return this.prisma.$transaction(
      async (tx): Promise<ResultadoResumoParadosSes> => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${TRAVA_RESUMO})`;
        const jaEnviado = await tx.auditoria.findFirst({
          where: { acao: 'LEMBRETE', entidade: ENTIDADE_RESUMO, entidadeId: hoje },
          select: { id: true },
        });
        if (jaEnviado) {
          return { processos: processos.length, enviados: 0, falhas: 0, motivo: 'ja_enviado' };
        }

        let falhas = 0;
        for (const destinatario of destinatarios) {
          try {
            await this.email.enviar({
              para: destinatario.email,
              ...emailResumoParadosSes({ nome: destinatario.nome, url, diasUteis, processos }),
            });
          } catch (erro) {
            falhas++;
            // Sem o e-mail do destinatário no log (dado pessoal).
            this.logger.error(
              `Falha ao enviar o resumo de processos parados de ${hoje}`,
              erro instanceof Error ? erro.stack : String(erro),
            );
          }
        }
        const enviados = destinatarios.length - falhas;
        // Nenhum saiu: não marca o dia, a próxima execução tenta de novo.
        if (enviados === 0) return { processos: processos.length, enviados, falhas };
        await this.auditoria.registrar(
          tx,
          {},
          {
            acao: 'LEMBRETE',
            entidade: ENTIDADE_RESUMO,
            entidadeId: hoje,
            dadosDepois: {
              processos: parados.map((p) => p.id),
              destinatarios: enviados,
              falhas,
            },
          },
        );
        this.logger.log(
          `Resumo de processos parados de ${hoje}: ${processos.length} processos, ` +
            `${enviados} e-mails, ${falhas} falhas`,
        );
        return { processos: processos.length, enviados, falhas };
      },
      { timeout: TEMPO_LIMITE_MS, maxWait: TEMPO_LIMITE_MS },
    );
  }

  private numero(variavel: string, padrao: number): number {
    const valor = Number(this.config.get<string>(variavel) ?? padrao);
    return Number.isInteger(valor) && valor > 0 ? valor : padrao;
  }
}
