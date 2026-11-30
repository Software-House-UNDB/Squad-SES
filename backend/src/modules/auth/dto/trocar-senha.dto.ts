import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class TrocarSenhaDto {
  @ApiProperty({ description: 'Senha atual (no primeiro acesso, a provisória)' })
  @IsString({ message: 'senhaAtual inválida' })
  @IsNotEmpty({ message: 'senhaAtual obrigatória' })
  // Teto também na atual: o argon2 não deve receber texto de tamanho arbitrário.
  @MaxLength(128, { message: 'senhaAtual passa de 128 caracteres' })
  senhaAtual: string;

  @ApiProperty({ example: 'Nova@Senha2026', description: '8 a 128 caracteres, com letra e número' })
  @IsString({ message: 'novaSenha inválida' })
  @MinLength(8, { message: 'novaSenha precisa de pelo menos 8 caracteres' })
  @MaxLength(128, { message: 'novaSenha passa de 128 caracteres' })
  @Matches(/\p{L}/u, { message: 'novaSenha precisa de pelo menos uma letra' })
  @Matches(/\d/, { message: 'novaSenha precisa de pelo menos um número' })
  novaSenha: string;
}
