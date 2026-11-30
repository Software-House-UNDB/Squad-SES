import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Perfil } from '../../generated/prisma/enums.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Perfis } from '../auth/perfis.decorator.js';
import { PerfisGuard } from '../auth/perfis.guard.js';
import { UsuarioAtual, type UsuarioAutenticado } from '../auth/usuario-atual.decorator.js';
import { ListarUsuariosDto } from './dto/listar-usuarios.dto.js';
import { UsuariosService } from './usuarios.service.js';

// Administração de contas (Figma #16): só a coordenação SES.
@ApiTags('usuarios')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PerfisGuard)
@Perfis(Perfil.COORDENACAO_SES)
@Controller('usuarios')
export class UsuariosController {
  constructor(private readonly usuarios: UsuariosService) {}

  @Get()
  listar(@Query() filtro: ListarUsuariosDto, @UsuarioAtual() usuario: UsuarioAutenticado) {
    return this.usuarios.listar(filtro, usuario);
  }

  @Patch(':id/inativar')
  @HttpCode(HttpStatus.OK)
  inativar(@Param('id', ParseUUIDPipe) id: string, @UsuarioAtual() usuario: UsuarioAutenticado) {
    return this.usuarios.inativar(id, usuario);
  }

  @Patch(':id/reativar')
  @HttpCode(HttpStatus.OK)
  reativar(@Param('id', ParseUUIDPipe) id: string, @UsuarioAtual() usuario: UsuarioAutenticado) {
    return this.usuarios.reativar(id, usuario);
  }
}
