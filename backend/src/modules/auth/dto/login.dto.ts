import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsNotEmpty, IsString } from 'class-validator';

// Sem espaços e em minúsculas, do mesmo jeito que o e-mail fica gravado no banco.
// O limite de tentativas (#34) usa a mesma regra na chave.
export const normalizarEmail = (valor: unknown) =>
  typeof valor === 'string' ? valor.trim().toLowerCase() : valor;

export class LoginDto {
  @ApiProperty({ example: 'coordenacao@ses.ma.gov.br' })
  @Transform(({ value }) => normalizarEmail(value))
  @IsEmail({}, { message: 'email inválido' })
  email: string;

  @ApiProperty({ example: 'Senha@2026' })
  @IsString({ message: 'senha inválida' })
  @IsNotEmpty({ message: 'senha obrigatória' })
  senha: string;
}
