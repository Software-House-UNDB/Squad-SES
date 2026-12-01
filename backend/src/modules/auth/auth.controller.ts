import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Ip,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuthService } from './auth.service.js';
import { AceitarTermoDto } from './dto/aceitar-termo.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { RefreshDto } from './dto/refresh.dto.js';
import { TrocarSenhaDto } from './dto/trocar-senha.dto.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';
import { LimiteLoginGuard, LimiteRefreshGuard } from './limite-tentativas.guard.js';
import { LiberadoNoPrimeiroAcesso } from './primeiro-acesso.js';
import { UsuarioAtual, type UsuarioAutenticado } from './usuario-atual.decorator.js';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  // 200 em vez do 201 padrão do POST: login e refresh não criam nada.
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @UseGuards(LimiteLoginGuard)
  login(@Body() dto: LoginDto, @Ip() ip: string, @Headers('user-agent') userAgent?: string) {
    return this.auth.login(dto, { ip, userAgent });
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @UseGuards(LimiteRefreshGuard)
  refresh(@Body() dto: RefreshDto, @Ip() ip: string, @Headers('user-agent') userAgent?: string) {
    return this.auth.refresh(dto, { ip, userAgent });
  }

  // Revoga o refresh da sessão (#33). Sem JwtAuthGuard: o access token pode já ter vencido.
  // Mesmo limite do refresh, pela mesma chave (IP + usuário do token).
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(LimiteRefreshGuard)
  logout(@Body() dto: RefreshDto, @Ip() ip: string, @Headers('user-agent') userAgent?: string) {
    return this.auth.logout(dto, { ip, userAgent });
  }

  // Público: a tela de primeiro acesso mostra o termo e devolve esta versão no aceite.
  @Get('termo-uso')
  termoUso() {
    return this.auth.termoUso();
  }

  // Primeiro acesso (senha provisória) ou troca voluntária. Devolve uma sessão nova.
  @Post('trocar-senha')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @LiberadoNoPrimeiroAcesso()
  trocarSenha(
    @Body() dto: TrocarSenhaDto,
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.auth.trocarSenha(dto, usuario, { ip: usuario.ip, userAgent });
  }

  // Aceite do termo de uso (LGPD). Devolve uma sessão nova.
  @Post('aceitar-termo')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @LiberadoNoPrimeiroAcesso()
  aceitarTermo(
    @Body() dto: AceitarTermoDto,
    @UsuarioAtual() usuario: UsuarioAutenticado,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.auth.aceitarTermo(dto, usuario, { ip: usuario.ip, userAgent });
  }
}
