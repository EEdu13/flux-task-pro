/**
 * Token grande em mais de um cookie.
 *
 * O navegador descarta EM SILÊNCIO um cookie com mais de ~4 KB. O JWT da IAM
 * leva a lista de permissões de quem não é global, e para alguns usuários ele
 * passa disso (07/12/2026: eduardo.ferreira com 10,7 KB depois de trocar o
 * escopo GLOBAL por EQUIPE). O login dava certo, o cookie não ficava, e o
 * clique seguinte voltava para a tela de login, sem erro nenhum.
 *
 * Formato: token que cabe vai inteiro e cru, como sempre foi (sessões antigas
 * continuam valendo). Token grande vira N fatias: a primeira, no cookie de
 * sempre, começa com "N~" (JWT nunca tem "~"); as demais vão em `<nome>_2`,
 * `<nome>_3`...
 */

/** Folga para nome, atributos e `N~` dentro dos ~4096 bytes por cookie. */
export const TAMANHO_FATIA = 3800;
/** Teto de fatias: além disso o cabeçalho Cookie passaria do limite do servidor (16 KB no Node). */
export const MAX_FATIAS = 4;

export const nomeDaFatia = (base: string, n: number): string => (n === 1 ? base : `${base}_${n}`);

/** Divide o token. Devolve os valores na ordem: [cookie base, _2, _3, ...]. */
export function dividirToken(token: string, tamanho = TAMANHO_FATIA): string[] {
  if (token.length <= tamanho) return [token];
  const partes: string[] = [];
  for (let i = 0; i < token.length; i += tamanho) partes.push(token.slice(i, i + tamanho));
  if (partes.length > MAX_FATIAS) {
    throw new Error(`Token da IAM grande demais para a sessão (${token.length} bytes).`);
  }
  partes[0] = `${partes.length}~${partes[0]}`;
  return partes;
}

/** Remonta o token; null se faltar alguma fatia (sessão incompleta = sem sessão). */
export function juntarToken(
  primeiro: string | undefined,
  lerFatia: (n: number) => string | undefined,
): string | null {
  if (!primeiro) return null;
  const m = /^(\d)~/.exec(primeiro);
  if (!m) return primeiro;
  const total = Number(m[1]);
  if (total < 2 || total > MAX_FATIAS) return null;
  let token = primeiro.slice(m[0].length);
  for (let n = 2; n <= total; n++) {
    const parte = lerFatia(n);
    if (!parte) return null;
    token += parte;
  }
  return token;
}
