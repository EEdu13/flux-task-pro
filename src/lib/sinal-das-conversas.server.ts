/*
 * "Esta conversa mudou?" — respondido da memória do servidor (03/11/2026).
 * EXCLUSIVO do servidor: carregue dentro dos handlers, como o `db.server`.
 *
 * A conversa aberta pergunta a cada 1,5 s (o intervalo está calibrado para a
 * latência Brasil↔EUA e não muda). Antes, cada pergunta relia as últimas 200
 * mensagens do banco, e quase sempre a resposta era a mesma da anterior: 85
 * mil leituras por semana para quase nada de novo. Agora todo ponto que grava
 * numa conversa — mandar, ler, anexar, limpar — passa por `conversaMudou`,
 * que sobe o número da conversa. A tela devolve o número que já viu; igual,
 * a resposta é "nada novo", sem ir ao banco.
 *
 * O "está digitando" também mora aqui. Era um UPDATE no banco a cada 2,5 s de
 * quem escrevia e um EXISTS a cada 1,5 s de quem lia, para um dado que vale
 * 6 segundos e não interessa a mais ninguém.
 *
 * É memória do processo, e o CONECTA roda num processo só. Duas proteções
 * para o caso de isso deixar de ser verdade, ou de alguém gravar mensagem por
 * fora (um script, o banco direto):
 * - o número leva a marca deste processo (`INICIO`): reiniciar o servidor
 *   invalida tudo o que as telas guardaram;
 * - quem não foi ao banco há `RELEITURA_MAXIMA_MS` vai de qualquer jeito. O
 *   pior caso de uma gravação por fora é aparecer 30 s depois, não nunca.
 */

import { esquecer } from "@/lib/cache-compartilhado.server";

/** Marca deste processo: um número de antes de reiniciar não vale aqui. */
const INICIO = Date.now().toString(36);

/** Quanto tempo uma tela pode ficar sem reler a conversa do banco. */
export const RELEITURA_MAXIMA_MS = 30_000;

/** Por quanto tempo o aviso de digitando vale sem ser renovado. */
const DIGITANDO_VALE_MS = 6_000;

let contador = 0;
const versoes = new Map<string, number>();
const digitando = new Map<number, { para: number; em: number }>();

/** A chave da conversa é a mesma vista de qualquer uma das duas pontas. */
const par = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);

/** A lista de conversas guardada de uma pessoa (ver `chatThreads`). */
export const chaveDasConversas = (pessoa: number) => `chat:conversas:${pessoa}`;

/** O número atual da conversa entre `a` e `b`, para a tela devolver na próxima pergunta. */
export function versaoDaConversa(a: number, b: number): string {
  return `${INICIO}.${versoes.get(par(a, b)) ?? 0}`;
}

/**
 * A conversa entre `a` e `b` mudou: as telas das duas pontas releem na
 * próxima pergunta, e a lista de conversas guardada de cada uma é descartada.
 * `soDe` restringe a lista descartada a uma ponta — limpar a conversa muda o
 * que eu vejo, não o que o outro vê.
 */
export function conversaMudou(a: number, b: number, soDe?: number): void {
  versoes.set(par(a, b), ++contador);
  if (soDe === undefined || soDe === a) esquecer(chaveDasConversas(a));
  if (soDe === undefined || soDe === b) esquecer(chaveDasConversas(b));
}

/**
 * Mudou só o que se vê DENTRO da conversa aberta — uma reação (30/11/2026): as
 * telas das duas pontas releem, mas a lista de conversas guardada continua
 * valendo, porque a última mensagem e as não lidas são as mesmas.
 */
export function reacaoMudou(a: number, b: number): void {
  versoes.set(par(a, b), ++contador);
}

/**
 * Entrou ou saiu um anexo da mensagem `mensagemId`. O anexo sobe DEPOIS da
 * mensagem (ver `chatSend`), então sem isto a conversa ficaria mostrando a
 * mensagem sem o arquivo até a próxima releitura obrigatória. Nunca lança:
 * o anexo já está gravado, e o pior caso é aparecer 30 s depois.
 */
export async function anexoDeMensagemMudou(mensagemId: string): Promise<void> {
  try {
    const { getPool, sql } = await import("@/integrations/db.server");
    const pool = await getPool();
    const r = await pool
      .request()
      .input("id", sql.UniqueIdentifier, mensagemId)
      .query(
        `SELECT de_pessoa_id AS de, para_pessoa_id AS para FROM gestor.mensagens WHERE id=@id`,
      );
    const m = r.recordset[0] as { de: number; para: number } | undefined;
    if (m) conversaMudou(m.de, m.para);
  } catch (e) {
    console.warn("[chat] anexo sem aviso à conversa:", (e as Error)?.message);
  }
}

/** Quando cada pessoa releu cada conversa do banco pela última vez ("eu>outro"). */
const lidaEm = new Map<string, number>();

/** A regra de `precisaReler`, para qualquer conversa: `chave` é "quem>qual". */
function precisaRelerChave(chave: string, versaoAtual: string, versaoVista: string | undefined) {
  const agora = Date.now();
  if (versaoVista === versaoAtual && agora - (lidaEm.get(chave) ?? 0) < RELEITURA_MAXIMA_MS)
    return false;
  lidaEm.set(chave, agora);
  return true;
}

/**
 * A tela de `eu` precisa da conversa com `outro` do banco? Sim quando o
 * número que ela viu não é o atual, ou quando a última releitura passou de
 * `RELEITURA_MAXIMA_MS`. Se sim, já anota a releitura como feita agora.
 */
export function precisaReler(eu: number, outro: number, versaoVista: string | undefined): boolean {
  return precisaRelerChave(`${eu}>${outro}`, versaoDaConversa(eu, outro), versaoVista);
}

/* -------------------- Grupos (08/12/2026) --------------------

   O mesmo esquema da conversa entre duas pessoas: um número por grupo, que
   sobe a cada gravação; a tela devolve o que viu e, igual, ouve "nada novo"
   sem o banco ser lido. A diferença é que o grupo tem N pontas — quem grava
   passa a lista de membros, e a lista de conversas de cada um é descartada.

   Os membros ativos de cada grupo ficam lembrados aqui, como a última ida ao
   banco os viu. É o que deixa a sondagem sem novidade responder sem ler o
   banco e, ainda assim, sem responder a quem saiu: quem não está na lista
   lembrada vai ao banco, que é quem decide. */

/** A chave do grupo nos mapas (o id pode vir em maiúsculas do driver). */
const doGrupo = (grupoId: string) => `g:${grupoId.toLowerCase()}`;

const membrosDoGrupo = new Map<string, Set<number>>();
const digitandoNoGrupo = new Map<string, Map<number, number>>();

/** O número atual do grupo, para a tela devolver na próxima pergunta. */
export function versaoDoGrupo(grupoId: string): string {
  return `${INICIO}.${versoes.get(doGrupo(grupoId)) ?? 0}`;
}

/** Os membros ativos do grupo, como a última ida ao banco os viu. */
export function lembrarMembros(grupoId: string, membros: readonly number[]): void {
  membrosDoGrupo.set(doGrupo(grupoId), new Set(membros));
}

/** `eu` é membro ativo, pelo que está lembrado? `undefined` = não se sabe (vai ao banco). */
export function membroLembrado(grupoId: string, eu: number): boolean | undefined {
  const s = membrosDoGrupo.get(doGrupo(grupoId));
  return s ? s.has(eu) : undefined;
}

/**
 * O grupo mudou (mensagem, edição, membro, nome, foto): as telas releem e a
 * lista de conversas de cada membro é descartada. `alemDe`: quem também precisa
 * da lista nova sem ser mais membro (quem saiu ou foi tirado — o grupo some
 * da lista dele).
 */
export function grupoMudou(
  grupoId: string,
  membros: readonly number[],
  alemDe: readonly number[] = [],
): void {
  versoes.set(doGrupo(grupoId), ++contador);
  lembrarMembros(grupoId, membros);
  for (const p of new Set([...membros, ...alemDe])) esquecer(chaveDasConversas(p));
}

/**
 * `eu` leu o grupo: as telas releem (o ✓✓ de quem mandou muda), mas só a MINHA
 * lista de conversas muda — as não lidas dos outros são as mesmas.
 */
export function grupoLido(grupoId: string, eu: number): void {
  versoes.set(doGrupo(grupoId), ++contador);
  esquecer(chaveDasConversas(eu));
}

/** Mudou só o que se vê dentro do grupo aberto (uma reação): as listas continuam valendo. */
export function reacaoNoGrupoMudou(grupoId: string): void {
  versoes.set(doGrupo(grupoId), ++contador);
}

/** Igual a `precisaReler`, para o grupo. */
export function precisaRelerGrupo(
  eu: number,
  grupoId: string,
  versaoVista: string | undefined,
): boolean {
  return precisaRelerChave(`${eu}>${doGrupo(grupoId)}`, versaoDoGrupo(grupoId), versaoVista);
}

/** `quem` está escrevendo no grupo agora. */
export function marcarDigitandoNoGrupo(quem: number, grupoId: string): void {
  const g = doGrupo(grupoId);
  const m = digitandoNoGrupo.get(g) ?? new Map<number, number>();
  m.set(quem, Date.now());
  digitandoNoGrupo.set(g, m);
}

/** `quem` mandou a mensagem no grupo: o "digitando" dele apaga na hora. */
export function pararDigitandoNoGrupo(quem: number, grupoId: string): void {
  digitandoNoGrupo.get(doGrupo(grupoId))?.delete(quem);
}

/** Quem escreveu no grupo nos últimos 6 segundos, fora `eu`. */
export function quemDigitaNoGrupo(grupoId: string, eu: number): number[] {
  const m = digitandoNoGrupo.get(doGrupo(grupoId));
  if (!m) return [];
  const agora = Date.now();
  const lista: number[] = [];
  for (const [quem, em] of m) {
    if (agora - em > DIGITANDO_VALE_MS) m.delete(quem);
    else if (quem !== eu) lista.push(quem);
  }
  return lista;
}

/**
 * Entrou ou saiu um anexo de uma mensagem do grupo — o equivalente de
 * `anexoDeMensagemMudou`. Nunca lança: o anexo já está gravado.
 */
export async function anexoDeMensagemDoGrupoMudou(mensagemId: string): Promise<void> {
  try {
    const { getPool, sql } = await import("@/integrations/db.server");
    const pool = await getPool();
    const r = await pool
      .request()
      .input("id", sql.UniqueIdentifier, mensagemId)
      .query(
        `SELECT m.grupo_id, gm.pessoa_id
           FROM gestor.chat_grupo_mensagens m
           JOIN gestor.chat_grupo_membros gm ON gm.grupo_id = m.grupo_id AND gm.saiu_em IS NULL
          WHERE m.id = @id`,
      );
    const linhas = r.recordset as { grupo_id: string; pessoa_id: number }[];
    if (linhas.length)
      grupoMudou(
        String(linhas[0]!.grupo_id),
        linhas.map((l) => l.pessoa_id),
      );
  } catch (e) {
    console.warn("[chat] anexo de grupo sem aviso à conversa:", (e as Error)?.message);
  }
}

/** `quem` está escrevendo para `para` agora. */
export function marcarDigitando(quem: number, para: number): void {
  digitando.set(quem, { para, em: Date.now() });
}

/** `quem` mandou a mensagem: o "digitando" apaga na hora, sem esperar os 6 s. */
export function pararDigitando(quem: number): void {
  digitando.delete(quem);
}

/** `quem` escreveu para `para` nos últimos 6 segundos. */
export function estaDigitando(quem: number, para: number): boolean {
  const d = digitando.get(quem);
  if (!d) return false;
  if (Date.now() - d.em > DIGITANDO_VALE_MS) {
    digitando.delete(quem);
    return false;
  }
  return d.para === para;
}
