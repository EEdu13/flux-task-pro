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

/**
 * Um arquivo da mensagem (08/12/2026: uma mensagem pode levar vários). `url` é o
 * endereço do nosso proxy (`/api/anexo/<id>`) — ou, na mensagem que ainda está a
 * caminho, o próprio arquivo (`data:` / `blob:`).
 */
export type AnexoNoChat = { id: string; name: string; type: string; url: string };

/**
 * As linhas que o sistema escreve num grupo (08/12/2026) — "Ana adicionou
 * Bruno" —, desenhadas no meio da conversa, sem balão. O `corpo` delas leva o
 * detalhe: os ids de quem entrou ou saiu ("12,34"), o nome novo, "aberto" ou
 * "fechado" para o histórico.
 */
export type EventoDoGrupo =
  | "criou"
  | "adicionou"
  | "removeu"
  | "saiu"
  | "renomeou"
  | "foto"
  | "historico"
  | "admin"
  | "apagou";

/** Uma mensagem da conversa, na forma que a tela lê. */
export type MensagemDoChat = {
  id: string;
  from_user_id: string;
  /** A outra pessoa da conversa — ou, no grupo, a chave dele (`g:<id>`). */
  to_user_id: string;
  body: string | null;
  /* O primeiro anexo, para quem só precisa de um (a lista de conversas, a
     citação, o rótulo "📷 Foto"). A lista inteira está em `anexos`. */
  att_name: string | null;
  att_type: string | null;
  att_data: string | null;
  /** Todos os arquivos da mensagem, na ordem em que subiram. */
  anexos?: AnexoNoChat[];
  created_at: string;
  /** Quando o destinatário leu. `null` = ainda não leu. É o que acende o ✓✓. No grupo é sempre `null`: o visto vem de `leituras`. */
  read_at: string | null;
  /** Quando foi editada (08/12/2026). `null` = nunca. */
  editada_em?: string | null;
  /** Só no grupo: linha escrita pelo sistema, sem balão. */
  evento?: EventoDoGrupo | null;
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
/** Quantos arquivos cabem numa mensagem (08/12/2026). */
export const MAX_ANEXOS_POR_MENSAGEM = 10;
/** O tamanho máximo do texto de uma mensagem — o mesmo de `chatSend`. */
export const MAX_TEXTO_DA_MENSAGEM = 4000;

/* -------------------- Grupos (08/12/2026) -------------------- */

/** Quantas pessoas cabem num grupo, contando quem criou. */
export const MAX_MEMBROS_DO_GRUPO = 100;
/** O tamanho máximo do nome do grupo (a coluna é NVARCHAR(80)). */
export const MAX_NOME_DO_GRUPO = 80;

/**
 * O app inteiro identifica a conversa por uma string — a mesma que abre a
 * janela no dock, que conta como "na tela" e que agrupa as não lidas. Para a
 * pessoa é o id dela (só dígitos); para o grupo, `g:` + o id do grupo. Um id de
 * pessoa nunca começa com "g", então as duas nunca se confundem.
 */
const PREFIXO_DO_GRUPO = "g:";

/** A conversa é de um grupo? */
export function ehGrupo(conversa: string | null | undefined): boolean {
  return !!conversa && conversa.startsWith(PREFIXO_DO_GRUPO);
}

/** A chave da conversa de um grupo, a partir do id dele. */
export function chaveDoGrupo(grupoId: string): string {
  return `${PREFIXO_DO_GRUPO}${grupoId.toLowerCase()}`;
}

/** O id do grupo, a partir da chave da conversa (`g:<id>`). */
export function idDoGrupo(conversa: string): string {
  return conversa.slice(PREFIXO_DO_GRUPO.length);
}

/** Um membro do grupo, como a lista de conversas o traz. */
export type MembroDoGrupo = { id: string; admin: boolean };

/** O grupo, como vem na lista de conversas. */
export type GrupoNaLista = {
  id: string;
  nome: string;
  fotoUrl: string | null;
  /** Eu sou o administrador. */
  admin: boolean;
  /** Quem entra depois vê o que veio antes. */
  historicoAberto: boolean;
  /** Os membros ativos, o admin primeiro. */
  membros: MembroDoGrupo[];
};

/** Até onde cada membro ativo leu o grupo. `null` = ainda não abriu. */
export type LeituraNoGrupo = { userId: string; lidaAte: string | null };

/**
 * Quem já viu a mensagem `m` do grupo: os OUTROS membros ativos (quem mandou
 * fica de fora) que leram até a hora dela ou depois. É o ✓✓ do grupo — acende
 * quando `lidos.length === total`.
 */
export function vistoNoGrupo(
  leituras: readonly LeituraNoGrupo[],
  m: Pick<MensagemDoChat, "from_user_id" | "created_at">,
): { lidos: string[]; total: number } {
  const outros = leituras.filter((l) => l.userId !== m.from_user_id);
  const lidos = outros
    .filter((l) => l.lidaAte !== null && l.lidaAte >= m.created_at)
    .map((l) => l.userId);
  return { lidos, total: outros.length };
}

/**
 * Os arquivos da mensagem. A que vem do servidor traz `anexos`; a que está a
 * caminho também. Uma antiga, montada só com `att_*`, vira uma lista de um.
 */
export function anexosDaMensagem(
  m: Pick<MensagemDoChat, "id" | "anexos" | "att_name" | "att_type" | "att_data">,
): AnexoNoChat[] {
  if (m.anexos && m.anexos.length > 0) return m.anexos;
  if (!m.att_data) return [];
  return [
    {
      id: `${m.id}-anexo`,
      name: m.att_name || "arquivo",
      type: m.att_type || "application/octet-stream",
      url: m.att_data,
    },
  ];
}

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

/* -------------------- Edição (08/12/2026) -------------------- */

type Editavel = { id: string; body: string | null; editada_em?: string | null };

/**
 * A conversa com as MINHAS edições que o servidor ainda não confirmou, por cima
 * (o mesmo truque dos palpites de reação: sem isto, o texto novo levaria duas
 * idas ao servidor para aparecer). Devolve o mesmo array quando não há edição.
 */
export function comEdicoes<T extends Editavel>(
  lista: readonly T[],
  edicoes: Readonly<Record<string, string>>,
  agora: string,
): readonly T[] {
  if (Object.keys(edicoes).length === 0) return lista;
  return lista.map((m) =>
    m.id in edicoes ? { ...m, body: edicoes[m.id]!, editada_em: m.editada_em ?? agora } : m,
  );
}

/**
 * As edições que continuam pendentes: sai a que o servidor já mostra com o
 * mesmo texto. Devolve o mesmo objeto quando nada saiu, para não redesenhar.
 */
export function edicoesPendentes<T extends Editavel>(
  lista: readonly T[],
  edicoes: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  const ids = Object.keys(edicoes);
  if (ids.length === 0) return edicoes;
  const resto: Record<string, string> = { ...edicoes };
  let mudou = false;
  for (const id of ids) {
    const m = lista.find((x) => x.id === id);
    if (m && (m.body ?? "") === edicoes[id]) {
      delete resto[id];
      mudou = true;
    }
  }
  return mudou ? resto : edicoes;
}

/* -------------------- Linhas de evento do grupo -------------------- */

/**
 * O texto de uma linha de evento do grupo. `nome` devolve o primeiro nome de um
 * id (ou "você"); `autor` já vem resolvido ("Você" ou o primeiro nome).
 */
export function textoDoEvento(
  evento: EventoDoGrupo,
  corpo: string | null,
  autor: string,
  nome: (userId: string) => string,
): string {
  const pessoas = () =>
    juntarNomes(
      (corpo ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .map(nome),
    );
  switch (evento) {
    case "criou":
      return `${autor} criou o grupo${corpo ? ` "${corpo}"` : ""}`;
    case "adicionou":
      return `${autor} adicionou ${pessoas()}`;
    case "removeu":
      return `${autor} removeu ${pessoas()}`;
    case "saiu":
      return `${autor} saiu do grupo`;
    case "renomeou":
      return `${autor} mudou o nome do grupo para "${corpo ?? ""}"`;
    case "foto":
      return corpo === "removida"
        ? `${autor} tirou a foto do grupo`
        : `${autor} trocou a foto do grupo`;
    case "historico":
      return corpo === "aberto"
        ? `${autor} liberou o histórico para quem entrar no grupo`
        : `${autor} fechou o histórico para quem entrar no grupo`;
    case "admin":
      return `${pessoas()} agora ${corpo?.includes(",") ? "são administradores" : "é o administrador"} do grupo`;
    case "apagou":
      return `${autor} apagou o grupo`;
  }
}

/**
 * "Você, Ana, Bruno +3" — quem está no grupo, eu primeiro. `nomeDe` devolve o
 * primeiro nome de um id.
 */
export function resumoDosMembros(
  grupo: Pick<GrupoNaLista, "membros"> | undefined,
  eu: string,
  nomeDe: (userId: string) => string,
  max = 3,
): string {
  if (!grupo) return "Grupo";
  const nomes = ["Você", ...grupo.membros.filter((m) => m.id !== eu).map((m) => nomeDe(m.id))];
  const visiveis = nomes.slice(0, max);
  const resto = nomes.length - visiveis.length;
  return resto > 0 ? `${visiveis.join(", ")} +${resto}` : visiveis.join(", ");
}

/** "Ana", "Ana e Bruno", "Ana, Bruno e Carla". */
export function juntarNomes(nomes: readonly string[]): string {
  if (nomes.length <= 1) return nomes[0] ?? "";
  return `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}`;
}
