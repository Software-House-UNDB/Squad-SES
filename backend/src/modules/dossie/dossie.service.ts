import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PDFDocument } from 'pdf-lib';
import type { Browser } from 'puppeteer-core';
import { conflito } from '../../common/conflito.js';
import { Perfil, StatusProcesso, TipoDocumento } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { StorageService } from '../../storage/storage.service.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { escopoProcesso } from '../auth/escopo-processo.js';
import type { UsuarioAutenticado } from '../auth/usuario-atual.decorator.js';
import { renderizarCapaDossie, renderizarEvidencias } from './paginas-dossie.js';

export type EvidenciaSignatario = {
  nome: string;
  papel: string;
  assinadoEm: Date;
  metodo: string;
  ip: string;
  userAgent: string;
  hashSha256: string;
};

export type EvidenciaDocumento = {
  estagiarioNome: string;
  codigoValidacao: string | null;
  hashSha256: string;
  signatarios: EvidenciaSignatario[];
};

export type DadosCapa = {
  numero: string;
  ieNome: string;
  criadoEm: Date;
  concluidoEm: Date | null;
  estagiarios: string[];
  totalTces: number;
};

const PAPEL_ROTULO: Record<string, string> = {
  REPRESENTANTE_UNDB: 'Representante da Instituição de Ensino',
  SUPERVISOR: 'Supervisor do campo de estágio',
  DIRETOR_ESP: 'Diretor da ESP-MA (Concedente)',
  ESTAGIARIO: 'Estagiário(a)',
};

@Injectable()
export class DossieService {
  private readonly logger = new Logger(DossieService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly auditoria: AuditoriaService,
    private readonly config: ConfigService,
  ) {}

  async gerar(
    processoId: string,
    usuario: UsuarioAutenticado,
  ): Promise<{ buffer: Buffer; nomeArquivo: string }> {
    if (usuario.perfil !== Perfil.COORDENACAO_SES) {
      throw new ForbiddenException('Apenas a coordenação SES baixa o dossiê');
    }

    const processo = await this.prisma.processo.findFirst({
      where: { id: processoId, ...escopoProcesso(usuario) },
      select: {
        id: true,
        status: true,
        criadoEm: true,
        atualizadoEm: true,
        estagiarios: {
          orderBy: { nome: 'asc' },
          select: { id: true, nome: true },
        },
        documentos: {
          where: { tipo: TipoDocumento.termo_compromisso },
          orderBy: { criadoEm: 'asc' },
          select: {
            id: true,
            storageKey: true,
            hashSha256: true,
            codigoValidacao: true,
            estagiarioId: true,
            signatarios: {
              orderBy: { papel: 'asc' },
              select: {
                papel: true,
                nome: true,
                assinatura: {
                  select: {
                    assinadoEm: true,
                    metodo: true,
                    ip: true,
                    userAgent: true,
                    hashSha256: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!processo) throw new NotFoundException('Processo não encontrado');

    if (processo.status !== StatusProcesso.concluido) {
      throw conflito('processo_nao_concluido', `Processo em ${processo.status} não está concluído`);
    }

    const numero = processo.id.slice(0, 8).toUpperCase();
    const nomeDoEstagiario = new Map(processo.estagiarios.map((e) => [e.id, e.nome]));
    const ieNome = this.config.get<string>('TCE_IE_NOME') || 'Instituição de Ensino';
    const urlFrontend = (
      this.config.get<string>('FRONTEND_URL') || 'http://localhost:5173'
    ).replace(/\/+$/, '');

    const dadosCapa: DadosCapa = {
      numero,
      ieNome,
      criadoEm: processo.criadoEm,
      concluidoEm: processo.atualizadoEm,
      estagiarios: processo.estagiarios.map((e) => e.nome),
      totalTces: processo.documentos.length,
    };

    const evidencias: EvidenciaDocumento[] = processo.documentos.map((doc) => ({
      estagiarioNome: (doc.estagiarioId && nomeDoEstagiario.get(doc.estagiarioId)) || 'Estagiário',
      codigoValidacao: doc.codigoValidacao,
      hashSha256: doc.hashSha256,
      signatarios: doc.signatarios
        .filter((s) => s.assinatura)
        .map((s) => ({
          nome: s.nome,
          papel: PAPEL_ROTULO[s.papel] ?? s.papel,
          assinadoEm: s.assinatura!.assinadoEm,
          metodo:
            s.assinatura!.metodo === 'SENHA'
              ? 'Senha (login autenticado)'
              : 'Código OTP por e-mail',
          ip: s.assinatura!.ip,
          userAgent: s.assinatura!.userAgent,
          hashSha256: s.assinatura!.hashSha256,
        })),
    }));

    // Renderizar capa e evidências como PDF via Puppeteer.
    const capaHtml = renderizarCapaDossie(dadosCapa);
    const evidenciaHtmls = evidencias.map((ev) => renderizarEvidencias(ev, urlFrontend));
    const paginasPdf = await this.renderizarHtmls([capaHtml, ...evidenciaHtmls]);

    // Baixar os TCEs assinados do storage.
    const tcesPdf: Buffer[] = [];
    for (const doc of processo.documentos) {
      tcesPdf.push(await this.storage.baixar(doc.storageKey));
    }

    // Montar o dossiê: capa + (TCE₁ + evidências₁) + (TCE₂ + evidências₂) + …
    const dossie = await PDFDocument.create();
    await copiarPaginas(dossie, paginasPdf[0]);
    for (let i = 0; i < tcesPdf.length; i++) {
      await copiarPaginas(dossie, tcesPdf[i]);
      if (paginasPdf[i + 1]) {
        await copiarPaginas(dossie, paginasPdf[i + 1]);
      }
    }

    const buffer = Buffer.from(await dossie.save());
    const nomeArquivo = `Dossie-${numero}.pdf`;

    // Auditoria de download (RF-23).
    await this.auditoria.registrarAcesso(usuario, {
      acao: 'DOWNLOAD',
      entidade: 'processo',
      entidadeId: processoId,
      dadosDepois: { tipo: 'dossie', numero, paginas: dossie.getPageCount() },
    });

    return { buffer, nomeArquivo };
  }

  /**
   * Renderiza páginas HTML como PDFs A4 via Puppeteer. Abre e fecha o navegador
   * por chamada, igual ao RenderizadorPdfService: um Chromium por geração.
   */
  async renderizarHtmls(htmls: string[]): Promise<Buffer[]> {
    const navegador = await this.abrirNavegador();
    try {
      const pdfs: Buffer[] = [];
      for (const html of htmls) {
        const pagina = await navegador.newPage();
        try {
          await pagina.setContent(html, { waitUntil: 'load', timeout: 30_000 });
          const pdf = await pagina.pdf({
            format: 'A4',
            printBackground: true,
            preferCSSPageSize: true,
            timeout: 30_000,
          });
          pdfs.push(Buffer.from(pdf));
        } finally {
          await pagina.close();
        }
      }
      return pdfs;
    } finally {
      await navegador.close().catch((erro: unknown) => this.logger.warn(`Chromium: ${erro}`));
    }
  }

  private async abrirNavegador(): Promise<Browser> {
    try {
      const { default: puppeteer } = await import('puppeteer-core');
      const caminhoLocal = this.config.get<string>('CHROMIUM_PATH');
      if (caminhoLocal) {
        return await puppeteer.launch({ executablePath: caminhoLocal, headless: true });
      }
      process.env.AWS_LAMBDA_JS_RUNTIME ??= 'nodejs20.x';
      const { default: chromium } = await import('@sparticuz/chromium');
      chromium.setGraphicsMode = false;
      return await puppeteer.launch({
        args: chromium.args,
        executablePath: await chromium.executablePath(),
        headless: true,
      });
    } catch (erro) {
      this.logger.error('Falha ao abrir o Chromium para gerar dossiê', erro);
      throw new ServiceUnavailableException('Gerador de PDF indisponível');
    }
  }
}

async function copiarPaginas(destino: PDFDocument, pdfBytes: Buffer) {
  const origem = await PDFDocument.load(pdfBytes);
  const paginas = await destino.copyPages(origem, origem.getPageIndices());
  for (const pagina of paginas) destino.addPage(pagina);
}
