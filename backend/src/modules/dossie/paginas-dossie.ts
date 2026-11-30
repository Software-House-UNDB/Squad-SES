import type { DadosCapa, EvidenciaDocumento, EvidenciaSignatario } from './dossie.service.js';
import { formatarCodigo } from '../assinaturas/codigo-validacao.js';

const ESTILO_BASE = `
  @page { size: A4; margin: 2.5cm 2cm; }
  body {
    margin: 0;
    font-family: 'Segoe UI', Arial, sans-serif;
    font-size: 10pt;
    line-height: 1.5;
    color: #1a1a1a;
  }
  h1 { font-size: 16pt; color: #223a81; margin: 0 0 0.3cm; }
  h2 { font-size: 12pt; color: #223a81; margin: 1.2cm 0 0.3cm; border-bottom: 1px solid #ccc; padding-bottom: 0.15cm; }
  h3 { font-size: 10pt; margin: 0.6cm 0 0.2cm; }
  table { width: 100%; border-collapse: collapse; margin: 0.3cm 0; }
  th, td { padding: 4px 8px; text-align: left; border: 1px solid #ddd; font-size: 9pt; }
  th { background: #f5f5f5; font-weight: 600; }
  .meta { color: #555; font-size: 9pt; }
  .titulo-gov { text-align: center; margin-bottom: 1cm; }
  .titulo-gov p { margin: 0; font-size: 9pt; color: #555; }
  .titulo-gov h1 { margin-top: 0.5cm; }
  .mono { font-family: 'Cascadia Mono', 'Consolas', monospace; font-size: 8pt; word-break: break-all; }
  .aviso { font-size: 8pt; color: #666; margin-top: 0.8cm; padding-top: 0.3cm; border-top: 1px solid #ccc; }
`;

function escaparHtml(texto: string): string {
  return texto
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatarDataHora(data: Date): string {
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'medium',
    timeZone: 'UTC',
  }).format(data);
}

function formatarData(data: Date): string {
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'long',
    timeZone: 'UTC',
  }).format(data);
}

export function renderizarCapaDossie(dados: DadosCapa): string {
  const estagiarios = dados.estagiarios.map((nome) => `<li>${escaparHtml(nome)}</li>`).join('\n');

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>Dossiê - Processo ${escaparHtml(dados.numero)}</title>
  <style>${ESTILO_BASE}
    .capa { text-align: center; padding-top: 4cm; }
    .capa h1 { font-size: 22pt; margin-bottom: 0.5cm; }
    .capa .subtitulo { font-size: 14pt; color: #444; margin-bottom: 2cm; }
    .capa .info { text-align: left; margin: 0 auto; max-width: 14cm; }
    .capa .info table { border: none; }
    .capa .info td { border: none; padding: 3px 8px; }
    .capa .info td:first-child { font-weight: 600; white-space: nowrap; }
    .capa ul { text-align: left; margin: 0 auto; max-width: 14cm; }
  </style>
</head>
<body>
  <div class="capa">
    <div class="titulo-gov">
      <p>GOVERNO DO MARANHÃO</p>
      <p>Secretaria de Estado da Saúde do Maranhão</p>
      <p>Escola de Saúde Pública do Estado do Maranhão</p>
    </div>
    <h1>DOSSIÊ DO PROCESSO</h1>
    <p class="subtitulo">Termos de Compromisso de Estágio e evidências de assinatura</p>
    <div class="info">
      <table>
        <tr><td>Processo n.º</td><td>${escaparHtml(dados.numero)}</td></tr>
        <tr><td>Instituição de Ensino</td><td>${escaparHtml(dados.ieNome)}</td></tr>
        <tr><td>Data de criação</td><td>${formatarData(dados.criadoEm)}</td></tr>
        ${dados.concluidoEm ? `<tr><td>Data de conclusão</td><td>${formatarData(dados.concluidoEm)}</td></tr>` : ''}
        <tr><td>Total de TCEs</td><td>${dados.totalTces}</td></tr>
      </table>
      <h3>Estagiários</h3>
      <ul>${estagiarios}</ul>
    </div>
  </div>
</body>
</html>`;
}

function linhaSignatario(s: EvidenciaSignatario): string {
  return `<tr>
    <td>${escaparHtml(s.nome)}</td>
    <td>${escaparHtml(s.papel)}</td>
    <td>${formatarDataHora(s.assinadoEm)} UTC</td>
    <td>${escaparHtml(s.metodo)}</td>
    <td>${escaparHtml(s.ip)}</td>
    <td class="mono" style="max-width:8cm;overflow:hidden;text-overflow:ellipsis">${escaparHtml(s.userAgent)}</td>
  </tr>
  <tr>
    <td colspan="6" class="mono">SHA-256 conferido na assinatura: ${escaparHtml(s.hashSha256)}</td>
  </tr>`;
}

export function renderizarEvidencias(ev: EvidenciaDocumento, urlFrontend: string): string {
  const codigo = ev.codigoValidacao ? formatarCodigo(ev.codigoValidacao) : '—';
  const urlValidacao = ev.codigoValidacao
    ? `${urlFrontend}/validar/${formatarCodigo(ev.codigoValidacao)}`
    : '—';

  const linhas = ev.signatarios.map(linhaSignatario).join('\n');

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>Evidências - ${escaparHtml(ev.estagiarioNome)}</title>
  <style>${ESTILO_BASE}</style>
</head>
<body>
  <h1>Página de evidências de assinatura</h1>
  <p class="meta">Termo de Compromisso de Estágio — ${escaparHtml(ev.estagiarioNome)}</p>

  <h2>Identificação do documento</h2>
  <table>
    <tr><th style="width:12em">Código de validação</th><td><strong>${escaparHtml(codigo)}</strong></td></tr>
    <tr><th>Hash SHA-256 do PDF</th><td class="mono">${escaparHtml(ev.hashSha256)}</td></tr>
    <tr><th>Validar em</th><td>${escaparHtml(urlValidacao)}</td></tr>
  </table>

  <h2>Assinaturas coletadas</h2>
  <table>
    <thead>
      <tr>
        <th>Signatário</th>
        <th>Papel</th>
        <th>Data/hora (UTC)</th>
        <th>Método</th>
        <th>IP</th>
        <th>User-Agent</th>
      </tr>
    </thead>
    <tbody>
      ${linhas}
    </tbody>
  </table>

  <h2>Integridade</h2>
  <p>Cada signatário conferiu o hash SHA-256 do PDF no ato da assinatura. O hash registrado acima
  corresponde ao conteúdo exato do documento armazenado. Para verificar uma cópia, acesse a página
  de validação com o código acima.</p>

  <p class="aviso">
    Este dossiê foi gerado automaticamente pelo sistema de estágios da SES-MA.
    Os dados de evidência (IP, user-agent, timestamp) são registrados pelo servidor no momento
    da assinatura e não podem ser alterados após o registro.
  </p>
</body>
</html>`;
}
