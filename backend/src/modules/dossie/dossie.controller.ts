import { Controller, Get, Param, ParseUUIDPipe, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Perfil } from '../../generated/prisma/enums.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Perfis } from '../auth/perfis.decorator.js';
import { PerfisGuard } from '../auth/perfis.guard.js';
import { UsuarioAtual, type UsuarioAutenticado } from '../auth/usuario-atual.decorator.js';
import { DossieService } from './dossie.service.js';

@ApiTags('processos')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PerfisGuard)
@Controller('processos')
export class DossieController {
  constructor(private readonly dossie: DossieService) {}

  @Get(':id/dossie')
  @Perfis(Perfil.COORDENACAO_SES)
  @ApiOperation({
    summary: 'Baixa o dossiê consolidado de um processo concluído',
    description:
      'PDF com capa, TCEs assinados e páginas de evidências. ' +
      '409 (processo_nao_concluido) se o processo não estiver concluído.',
  })
  async baixar(
    @Param('id', ParseUUIDPipe) id: string,
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Res() res: Response,
  ) {
    const { buffer, nomeArquivo } = await this.dossie.gerar(id, usuario);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(nomeArquivo)}`,
      'Content-Length': buffer.length,
    });
    res.end(buffer);
  }
}
