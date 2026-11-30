import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class AceitarTermoDto {
  @ApiProperty({
    example: '2026-11-30',
    description: 'Versão do termo mostrada (GET /auth/termo-uso)',
  })
  @IsString({ message: 'versao inválida' })
  @IsNotEmpty({ message: 'versao obrigatória' })
  @MaxLength(40, { message: 'versao passa de 40 caracteres' })
  versao: string;
}
