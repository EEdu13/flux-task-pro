/*
 * O que a conversa do chat tem além do texto — a mensagem citada, as reações e o
 * que juntar quando as mensagens antigas vão sendo carregadas ao subir
 * (30/11/2026).
 *
 * Sem dependência de servidor nem de tela: o servidor monta estes tipos, a tela
 * os lê, e `tests/conversa-do-chat.test.ts` roda sem navegador.
 */

/** Uma reação a uma mensagem: um emoji por pessoa. */
export type ReacaoNoChat = { userId: string; emoji: string };

/**
 * A mensagem que esta responde, já com o trecho: a citação aparece mesmo que a
 * original esteja mais acima do que foi carregado.
 *
 * `indisponivel`: a original não está mais ao alcance de quem lê — por exemplo,
 * foi antes de uma "Limpar conversa". Só o aviso aparece, sem o texto.
 */
export type CitadaNoChat = {
  id: string;
  indisponivel: boolean;
  from_user_id: string | null;
  body: string | null;
  att_type: string | null;
  created_at: string | null;
};

/** Uma mensagem da conversa, na forma que a tela lê. */
export type MensagemDoChat = {
  id: string;
  from_user_id: string;
  to_user_id: string;
  body: string | null;
  att_name: string | null;
  att_type: string | null;
  att_data: string | null;
  created_at: string;
  /** Quando o destinatário leu. `null` = ainda não leu. É o que acende o ✓✓. */
  read_at: string | null;
  /** A mensagem que esta responde, se for uma resposta. */
  resposta_de?: string | null;
  citada?: CitadaNoChat | null;
  reacoes?: ReacaoNoChat[];
  /** Só nas minhas que ainda não chegaram ao servidor — o balão mostra o relógio. */
  enviando?: boolean;
};

/** Quantas mensagens a conversa traz a cada sondagem — as mais recentes. */
export const MENSAGENS_NA_JANELA = 200;
/** Quantas vêm a cada vez que se sobe até o começo do que está carregado. */
export const MENSAGENS_POR_PAGINA = 50;
/** O teto de uma busca até a mensagem citada (ver `chatMensagensAntigas`). */
export const MENSAGENS_ATE_A_CITADA = 1000;

type ComHora = { id: string; created_at: string };

/**
 * A conversa que a tela mostra: a janela recente que o servidor devolve a cada
 * sondagem, mais as antigas que já foram carregadas ao subir.
 *
 * `janelaCheia`: a janela veio com o máximo, então existe coisa mais velha que
 * ela. Se não veio cheia, ela É a conversa inteira (ou o que sobrou depois de
 * limpar), e o que se tinha guardado não vale mais.
 *
 * O que ficou mais velho que a janela é mantido: ela avança a cada mensagem
 * nova, e sem guardar o que caiu dela a lista perderia o começo aos poucos.
 * As datas são ISO 8601 em UTC (`toISOString`), então comparam como texto.
 */
export function juntarJanela<T extends ComHora>(
  conhecidas: readonly T[],
  janela: readonly T[],
  janelaCheia: boolean,
): T[] {
  if (!janelaCheia || janela.length === 0) return [...janela];
  const corte = janela[0]!.created_at;
  const antigas = conhecidas.filter((m) => m.created_at < corte);
  return antigas.length ? [...antigas, ...janela] : [...janela];
}

/**
 * Põe uma página de antigas na frente do que já está carregado, sem repetir.
 * A página inclui a mensagem da divisa (a busca é por "até", não "antes de"),
 * para não perder uma que tenha a mesma hora; o `id` tira a repetida.
 * Devolve o mesmo array quando nada entrou, para a tela não redesenhar à toa.
 */
export function acrescentarAntigas<T extends ComHora>(
  conhecidas: readonly T[],
  pagina: readonly T[],
): readonly T[] {
  const ja = new Set(conhecidas.map((m) => m.id));
  const novas = pagina.filter((m) => !ja.has(m.id));
  return novas.length ? [...novas, ...conhecidas] : conhecidas;
}

/** A lista de reações com a MINHA trocada (`null` = tirar). */
export function comMinhaReacao(
  reacoes: readonly ReacaoNoChat[],
  eu: string,
  emoji: string | null,
): ReacaoNoChat[] {
  const outras = reacoes.filter((r) => r.userId !== eu);
  return emoji ? [...outras, { userId: eu, emoji }] : outras;
}

/** O que aparece no lugar do texto quando a mensagem é só um arquivo. */
export function rotuloDoAnexo(tipo: string | null): string {
  if (tipo?.startsWith("image/")) return "📷 Foto";
  if (tipo?.startsWith("audio/")) return "🎤 Recado de voz";
  if (tipo?.startsWith("video/")) return "🎬 Vídeo";
  return "📎 Arquivo";
}

/** O trecho para a citação: o texto numa linha só, ou o rótulo do arquivo. */
export function trechoDaCitada(c: Pick<CitadaNoChat, "body" | "att_type">, max = 140): string {
  const texto = (c.body ?? "").trim().replace(/\s+/g, " ");
  if (texto) return texto.length > max ? `${texto.slice(0, max - 1)}…` : texto;
  return rotuloDoAnexo(c.att_type);
}
