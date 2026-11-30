import { fireEvent, render } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import CampoCodigo, { TAMANHO_CODIGO } from './CampoCodigo.tsx';

// Teste de estresse do campo de código: milhares de ações aleatórias (digitar, letras, colar lixo,
// Backspace, setas, Enter), com semente fixa. Em qualquer ponto o valor tem que ser só dígitos, até 6.

function prng(semente: number) {
  let s = semente >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LIXO = ['', ' ', 'abc', '12 34 56', '１２３４５６', '😀😀', '<script>', '123456789012', '48-29-17', '\n482917\n', '0', '00000000', '٣٤٥'];

function Quadro({ onValor, onCompleto }: { onValor: (v: string) => void; onCompleto: () => void }) {
  const [valor, setValor] = useState('');
  return (
    <CampoCodigo
      valor={valor}
      onChange={(v) => {
        onValor(v);
        setValor(v);
      }}
      onCompleto={onCompleto}
    />
  );
}

// querySelectorAll em vez de getAllByRole: milhares de consultas por role deixam o teste lento sem testar mais nada.
const caixas = () => [...document.querySelectorAll<HTMLInputElement>('.otp input')];

describe('estresse: campo de código de 6 dígitos', () => {
  it('3000 ações aleatórias nunca produzem valor inválido nem completo falso', { timeout: 60_000 }, () => {
    const rnd = prng(20261130);
    const valores: string[] = [];
    const completo = vi.fn();
    render(<Quadro onValor={(v) => valores.push(v)} onCompleto={completo} />);

    for (let i = 0; i < 3000; i++) {
      const lista = caixas();
      expect(lista).toHaveLength(TAMANHO_CODIGO);
      const c = lista[Math.floor(rnd() * TAMANHO_CODIGO)];
      const antesCompleto = completo.mock.calls.length;
      const comprimentoAntes = lista.map((x) => x.value).join('').length;
      const op = Math.floor(rnd() * 7);

      if (op === 0) fireEvent.change(c, { target: { value: String(Math.floor(rnd() * 10)) } });
      else if (op === 1) fireEvent.change(c, { target: { value: 'x' } });
      else if (op === 2) fireEvent.change(c, { target: { value: LIXO[Math.floor(rnd() * LIXO.length)] } });
      else if (op === 3) {
        const colado = LIXO[Math.floor(rnd() * LIXO.length)];
        fireEvent.paste(c, { clipboardData: { getData: () => colado } });
      } else if (op === 4) fireEvent.keyDown(c, { key: 'Backspace' });
      else if (op === 5) fireEvent.keyDown(c, { key: rnd() < 0.5 ? 'ArrowLeft' : 'ArrowRight' });
      else fireEvent.keyDown(c, { key: 'Enter' });

      const atual = caixas().map((x) => x.value);
      // Cada caixa tem 0 ou 1 dígito ASCII e o conjunto tem no máximo 6.
      for (const v of atual) expect(v).toMatch(/^[0-9]?$/);
      expect(atual.join('').length).toBeLessThanOrEqual(TAMANHO_CODIGO);
      // Sem "buracos": o valor é sempre um prefixo contínuo.
      expect(atual.join('')).toBe(atual.filter((v) => v !== '').join(''));
      // Enter só chama onCompleto com os 6 dígitos preenchidos.
      if (completo.mock.calls.length > antesCompleto) {
        expect(op).toBe(6);
        expect(comprimentoAntes).toBe(TAMANHO_CODIGO);
      }
    }
    for (const v of valores) expect(v).toMatch(/^[0-9]{0,6}$/);
  });

  it('colar o código inteiro na primeira caixa preenche os 6', () => {
    for (const codigo of ['482917', '000000', '999999']) {
      const { unmount } = render(<Quadro onValor={() => {}} onCompleto={() => {}} />);
      fireEvent.paste(caixas()[0], { clipboardData: { getData: () => codigo } });
      expect(caixas().map((x) => x.value).join('')).toBe(codigo);
      unmount();
    }
  });

  it('preenchimento automático (valor inteiro de uma vez no onChange) também preenche os 6', () => {
    render(<Quadro onValor={() => {}} onCompleto={() => {}} />);
    fireEvent.change(caixas()[0], { target: { value: '482917' } });
    expect(caixas().map((x) => x.value).join('')).toBe('482917');
  });

  it('Backspace repetido esvazia tudo sem erro', () => {
    render(<Quadro onValor={() => {}} onCompleto={() => {}} />);
    fireEvent.paste(caixas()[0], { clipboardData: { getData: () => '482917' } });
    for (let i = 0; i < 40; i++) fireEvent.keyDown(caixas()[i % 6], { key: 'Backspace' });
    expect(caixas().map((x) => x.value).join('')).toBe('');
  });
});
