/*
 * A leitura das mensagens de uma conversa, com o anexo, a mensagem citada e as
 * reações numa ida só ao banco (30/11/2026). EXCLUSIVO do servidor: carregue
 * dentro dos handlers, como o `db.server`.
 *
 * Serve a duas perguntas de `chat.functions.ts`:
 *   - `chatConversation`: as mais recentes (a janela, a cada sondagem);
 *   - `chatMensagensAntigas`: as de antes do que a tela já tem, quando a pessoa
 *     sobe a conversa ou clica numa citação lá de cima.
 *
 * O texto da consulta mora em `sqlDasMensagens`, que não importa nada, para
 * poder ser conferido contra o banco fora do app.
 */
import type { CitadaNoChat, MensagemDoChat, ReacaoNoChat } from "@/lib/conversa-do-chat";

/** O driver devolve `Date`; a interface tipa string e faz `new Date(...)`. */
const iso = (d: Date | string | null): string | null =>
  d === null ? null : d instanceof Date ? d.toISOString() : String(d);

type LinhaMensagem = {
  id: string;
  from_user_id: number;
  to_user_id: number;
  body: string | null;
  created_at: Date;
  read_at: Date | null;
  anexo_id: string | null;
  att_name: string | null;
  att_type: string | null;
  resposta_de: string | null;
  citada_id: string | null;
  citada_de: number | null;
  citada_corpo: string | null;
  citada_em: Date | null;
  citada_att_type: string | null;
};

/**
 * Parâmetros: `@me`, `@peer`, `@limite` e, conforme as opções, `@antes` (só o
 * que veio até esta hora) e `@ate` (só o que veio a partir dela).
 *
 * As duas pontas ficam fora do texto quando não se usam, e não como
 * `@antes IS NULL OR ...`: a sondagem da janela roda o tempo todo, e o OR
 * impediria o banco de parar de ler assim que juntasse as mensagens pedidas.
 */
export function sqlDasMensagens({
  comAntes,
  comAte,
}: {
  comAntes: boolean;
  comAte: boolean;
}): string {
  const corte = `${comAntes ? "AND em <= @antes" : ""} ${comAte ? "AND em >= @ate" : ""}`;
  return `-- O que eu limpei some para mim; ver chatLimparConversa.
    DECLARE @limpa DATETIMEOFFSET = ISNULL(
      (SELECT cl.limpa_em FROM gestor.conversas_limpas cl WHERE cl.pessoa_id=@me AND cl.outro_id=@peer),
      '19000101');
    -- Uma a mais que o pedido: sobrar uma é como se sabe que há mais acima.
    DECLARE @topo INT = @limite + 1;

    DECLARE @m TABLE (
      id UNIQUEIDENTIFIER NOT NULL PRIMARY KEY,
      de_pessoa_id INT NOT NULL, para_pessoa_id INT NOT NULL,
      corpo NVARCHAR(MAX) NULL, em DATETIMEOFFSET(3) NOT NULL,
      lida_em DATETIMEOFFSET(3) NULL, resposta_de UNIQUEIDENTIFIER NULL);

    -- Os dois sentidos como duas buscas exatas no IX_msg_conversa (de, para,
    -- em), em vez de um OR que lia o índice inteiro (14/10/2026).
    INSERT INTO @m (id, de_pessoa_id, para_pessoa_id, corpo, em, lida_em, resposta_de)
    SELECT TOP (@topo) id, de_pessoa_id, para_pessoa_id, corpo, em, lida_em, resposta_de
      FROM (
        (SELECT TOP (@topo) id, de_pessoa_id, para_pessoa_id, corpo, em, lida_em, resposta_de
           FROM gestor.mensagens
          WHERE de_pessoa_id=@me AND para_pessoa_id=@peer AND em > @limpa ${corte}
          ORDER BY em DESC)
        UNION ALL
        (SELECT TOP (@topo) id, de_pessoa_id, para_pessoa_id, corpo, em, lida_em, resposta_de
           FROM gestor.mensagens
          WHERE de_pessoa_id=@peer AND para_pessoa_id=@me AND em > @limpa ${corte}
          ORDER BY em DESC)
      ) z
     ORDER BY em DESC;

    -- 1) As mensagens. O anexo vem junto (\`TOP 1\`: a tela mostra um por
    --    mensagem). Os apelidos devolvem os nomes que a interface já lê.
    --    A citada só vale se for desta conversa e não estiver antes da limpeza:
    --    sem isso, a citação seria um jeito de ler o que não é de quem lê.
    SELECT m.id,
           m.de_pessoa_id   AS from_user_id,
           m.para_pessoa_id AS to_user_id,
           m.corpo          AS body,
           m.em             AS created_at,
           m.lida_em        AS read_at,
           a.id             AS anexo_id,
           a.nome           AS att_name,
           a.tipo_mime      AS att_type,
           m.resposta_de,
           q.id             AS citada_id,
           q.de_pessoa_id   AS citada_de,
           LEFT(q.corpo, 300) AS citada_corpo,
           q.em             AS citada_em,
           qa.tipo_mime     AS citada_att_type
      FROM @m m
      OUTER APPLY (
        SELECT TOP 1 x.id, x.nome, x.tipo_mime
          FROM gestor.anexos x
         WHERE x.dono_tipo = 'mensagem' AND x.dono_id = m.id
         ORDER BY x.enviado_em
      ) a
      LEFT JOIN gestor.mensagens q
        ON q.id = m.resposta_de AND q.em > @limpa
       AND ((q.de_pessoa_id=@me AND q.para_pessoa_id=@peer)
         OR (q.de_pessoa_id=@peer AND q.para_pessoa_id=@me))
      OUTER APPLY (
        SELECT TOP 1 x.tipo_mime
          FROM gestor.anexos x
         WHERE x.dono_tipo = 'mensagem' AND x.dono_id = q.id
         ORDER BY x.enviado_em
      ) qa
     ORDER BY m.em DESC;

    -- 2) As reações dessas mensagens.
    SELECT r.mensagem_id, r.pessoa_id, r.emoji
      FROM gestor.mensagem_reacoes r
     WHERE r.mensagem_id IN (SELECT id FROM @m)
     ORDER BY r.em;`;
}

/** Uma linha do banco na forma que a tela espera. */
function paraMensagem(m: LinhaMensagem, reacoes: ReacaoNoChat[]): MensagemDoChat {
  const citada: CitadaNoChat | null = m.resposta_de
    ? m.citada_id
      ? {
          id: String(m.citada_id),
          indisponivel: false,
          from_user_id: m.citada_de === null ? null : String(m.citada_de),
          body: m.citada_corpo,
          att_type: m.citada_att_type,
          created_at: iso(m.citada_em),
        }
      : {
          id: String(m.resposta_de),
          indisponivel: true,
          from_user_id: null,
          body: null,
          att_type: null,
          created_at: null,
        }
    : null;
  return {
    id: String(m.id),
    // A interface compara com `User.id`, que é string no app inteiro.
    from_user_id: String(m.from_user_id),
    to_user_id: String(m.to_user_id),
    body: m.body,
    att_name: m.att_name,
    att_type: m.att_type,
    /* `att_data` carrega o endereço do arquivo, não o conteúdo: a mensagem
       guarda para onde ir. Aponta para o nosso proxy, nunca para o Azure
       direto — a credencial do contêiner tem permissão de apagar tudo e vale
       até 2030, então ela não pode virar parte de um link que alguém encaminha. */
    att_data: m.anexo_id ? `/api/anexo/${m.anexo_id}` : null,
    created_at: iso(m.created_at) as string,
    read_at: iso(m.read_at),
    resposta_de: m.resposta_de ? String(m.resposta_de) : null,
    citada,
    reacoes,
  };
}

/**
 * As mensagens entre `eu` e `peer`, da mais antiga para a mais nova.
 *
 * `limite`: quantas devolver (as mais recentes dentro do que `antesDe` e `ate`
 * deixam). `antesDe`: só as dessa hora para trás. `ate`: só as dessa hora para
 * a frente. `temMais`: existem mensagens mais velhas que as devolvidas.
 *
 * Toda linha devolvida tem `eu` numa das duas pontas, e `eu` vem da sessão:
 * ninguém lê uma conversa da qual não participa.
 */
export async function lerMensagens(
  eu: number,
  peer: number,
  {
    limite,
    antesDe = null,
    ate = null,
  }: { limite: number; antesDe?: Date | null; ate?: Date | null },
): Promise<{ mensagens: MensagemDoChat[]; temMais: boolean }> {
  const { getPool, sql } = await import("@/integrations/db.server");
  const pool = await getPool();
  const req = pool
    .request()
    .input("me", sql.Int, eu)
    .input("peer", sql.Int, peer)
    .input("limite", sql.Int, limite);
  if (antesDe) req.input("antes", sql.DateTimeOffset, antesDe);
  if (ate) req.input("ate", sql.DateTimeOffset, ate);
  const res = await req.query(sqlDasMensagens({ comAntes: !!antesDe, comAte: !!ate }));

  const conjuntos = res.recordsets as unknown as Record<string, unknown>[][];
  const linhas = (conjuntos[0] ?? []) as unknown as LinhaMensagem[];
  const reacoesDe = new Map<string, ReacaoNoChat[]>();
  for (const r of conjuntos[1] ?? []) {
    const chave = String(r.mensagem_id).toUpperCase();
    const lista = reacoesDe.get(chave) ?? [];
    lista.push({ userId: String(r.pessoa_id), emoji: String(r.emoji) });
    reacoesDe.set(chave, lista);
  }

  const temMais = linhas.length > limite;
  // O banco devolve da mais nova para a mais velha; a sobra é a mais velha de todas.
  const mensagens = linhas
    .slice(0, limite)
    .reverse()
    .map((l) => paraMensagem(l, reacoesDe.get(String(l.id).toUpperCase()) ?? []));
  return { mensagens, temMais };
}
