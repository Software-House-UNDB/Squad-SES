/** Geração de CSV compatível com Excel pt-BR: separador ";", BOM UTF-8, aspas escapadas. */

const SEPARADOR = ';';
const BOM = '\uFEFF';

/**
 * Escapa um campo para CSV: aspas duplas viram duas aspas, e campos com ";", aspas ou quebra são envolvidos.
 * Campos que começam com = + - @ (ou tab/CR) ganham um apóstrofo na frente, para o Excel não
 * interpretá-los como fórmula (injeção de CSV).
 */
function escaparCampo(bruto: string): string {
  const valor = /^[=+\-@\t\r]/.test(bruto) ? `'${bruto}` : bruto;
  if (
    valor.includes('"') ||
    valor.includes(SEPARADOR) ||
    valor.includes('\n') ||
    valor.includes('\r')
  ) {
    return `"${valor.replace(/"/g, '""')}"`;
  }
  return valor;
}

/** Gera uma linha CSV a partir de um array de campos. */
export function gerarLinhaCSV(campos: string[]): string {
  return campos.map(escaparCampo).join(SEPARADOR);
}

/** Gera o conteúdo completo de um CSV (com BOM UTF-8) a partir de cabeçalho e linhas. */
export function gerarCSV(cabecalho: string[], linhas: string[][]): string {
  const cab = gerarLinhaCSV(cabecalho);
  const corpo = linhas.map(gerarLinhaCSV).join('\r\n');
  return `${BOM}${cab}\r\n${corpo}${linhas.length > 0 ? '\r\n' : ''}`;
}

/** Dispara o download de um arquivo CSV no navegador. */
export function baixarCSV(conteudo: string, nomeArquivo: string): void {
  const blob = new Blob([conteudo], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = nomeArquivo;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/**
 * Formata uma data ISO para dd/mm/aaaa HH:mm no fuso America/Sao_Paulo.
 * Retorna string vazia se a data for null/undefined.
 */
export function formatarDataCSV(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  // toLocaleString devolve "dd/mm/aaaa, HH:mm"; a vírgula sai para ficar "dd/mm/aaaa HH:mm".
  return d
    .toLocaleString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
    .replace(',', '');
}

/** Data de hoje (AAAA-MM-DD) no fuso America/Sao_Paulo, para o nome do arquivo. */
export function hojeEmSaoPaulo(agora: Date = new Date()): string {
  return agora.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}
