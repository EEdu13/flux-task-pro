/*
 * Grupos do chat (08/12/2026) — as leituras e a regra de quem enxerga o quê.
 * EXCLUSIVO do servidor: carregue dentro dos handlers, como o `db.server`.
 * As gravações moram em `chat-grupos.functions.ts`.
 *
 * As mensagens de grupo têm tabela própria (`gestor.chat_grupo_mensagens`), e
 * não vão para `gestor.mensagens`: lá toda linha tem as duas pontas (de, para),
 * e todas as consultas da conversa entre duas pessoas contam com isso.
 *
 * Três regras valem em todo lugar daqui:
 *   - "membro" é o ATIVO: `saiu_em IS NULL`. Sair ou ser tirado não apaga a
 *     linha (pedido do usuário: nada do grupo se apaga de verdade);
 *   - "grupo" é o VIVO: `excluido_em IS NULL`. Apagar o grupo também não apaga;
 *   - o que o membro vê começa em `entrou_em` — ou no começo de tudo, se o
 *     admin liberou o histórico (`historico_aberto`). A regra vale na hora da
 *     leitura, então ligar e desligar vale para todos na hora.
 */
import { chaveDoGrupo, type GrupoNaLista, type LeituraNoGrupo } from "@/lib/conversa-do-chat";
import type { MensagemDoChat, EventoDoGrupo } from "@/lib/conversa-do-chat";
import type { ConversaNaLista } from "@/lib/chat.functions";

/** O driver devolve `Date`; a interface tipa string e faz `new Date(...)`. */
const iso = (d: Date | string | null): string | null =>
  d === null ? null : d instanceof Date ? d.toISOString() : String(d);

/**
 * Declara `@desde` (de quando `@me` vê o grupo `@g`) e `@ativo` (1 = é membro
 * ativo de grupo vivo). Quem não é fica com `@desde` NULL, e toda comparação
 * `em >= @desde` dá falso — as consultas seguintes voltam vazias sozinhas.
 */
export const SQL_MEU_LUGAR_NO_GRUPO = `
  DECLARE @desde DATETIMEOFFSET(3) = NULL, @ativo BIT = 0;
  SELECT @desde = CASE WHEN g.historico_aberto = 1 THEN CAST('19000101' AS DATETIMEOFFSET(3))
                       ELSE gm.entrou_em END,
         @ativo = 1
    FROM gestor.chat_grupos g
    JOIN gestor.chat_grupo_membros gm
      ON gm.grupo_id = g.id AND gm.pessoa_id = @me AND gm.saiu_em IS NULL
   WHERE g.id = @g AND g.excluido_em IS NULL;`;

/**
 * Parâmetros: `@me`, `@g`, `@chave` (a chave da conversa, que vai em
 * `to_user_id`), `@limite` e, conforme as opções, `@antes` e `@ate` — os mesmos
 * de `sqlDasMensagens`.
 *
 * Conjuntos: 0) a situação; 1) mensagens; 2) reações; 3) anexos — os três no
 * formato de `montarConversa` —; 4) os membros ativos, com até onde leram.
 */
export function sqlDasMensagensDoGrupo({
  comAntes,
  comAte,
}: {
  comAntes: boolean;
  comAte: boolean;
}): string {
  const corte = `${comAntes ? "AND em <= @antes" : ""} ${comAte ? "AND em >= @ate" : ""}`;
  return `${SQL_MEU_LUGAR_NO_GRUPO}
    -- 0) A situação: membro ativo, ou por que não (saiu ou o grupo foi apagado).
    SELECT @ativo AS ativo,
           CAST(CASE WHEN EXISTS (SELECT 1 FROM gestor.chat_grupos
                                   WHERE id = @g AND excluido_em IS NOT NULL)
                     THEN 1 ELSE 0 END AS BIT) AS apagado;

    -- Uma a mais que o pedido: sobrar uma é como se sabe que há mais acima.
    DECLARE @topo INT = @limite + 1;
    DECLARE @m TABLE (
      id UNIQUEIDENTIFIER NOT NULL PRIMARY KEY,
      de_pessoa_id INT NOT NULL, corpo NVARCHAR(MAX) NULL, evento NVARCHAR(20) NULL,
      em DATETIMEOFFSET(3) NOT NULL, resposta_de UNIQUEIDENTIFIER NULL,
      editada_em DATETIMEOFFSET(3) NULL);
    -- Busca exata no IX_chat_gmsg_grupo (grupo_id, em).
    INSERT INTO @m (id, de_pessoa_id, corpo, evento, em, resposta_de, editada_em)
    SELECT TOP (@topo) id, de_pessoa_id, corpo, evento, em, resposta_de, editada_em
      FROM gestor.chat_grupo_mensagens
     WHERE grupo_id = @g AND em >= @desde ${corte}
     ORDER BY em DESC;

    -- 1) As mensagens. A citada só vale se for do grupo e estiver ao alcance de
    --    quem lê — senão a citação seria um jeito de ler o que veio antes dele.
    SELECT m.id,
           m.de_pessoa_id   AS from_user_id,
           @chave           AS to_user_id,
           m.corpo          AS body,
           m.em             AS created_at,
           CAST(NULL AS DATETIMEOFFSET(3)) AS read_at,
           m.editada_em,
           m.evento,
           m.resposta_de,
           q.id             AS citada_id,
           q.de_pessoa_id   AS citada_de,
           LEFT(q.corpo, 300) AS citada_corpo,
           q.em             AS citada_em,
           qa.tipo_mime     AS citada_att_type
      FROM @m m
      LEFT JOIN gestor.chat_grupo_mensagens q
        ON q.id = m.resposta_de AND q.grupo_id = @g AND q.em >= @desde AND q.evento IS NULL
      OUTER APPLY (
        SELECT TOP 1 x.tipo_mime
          FROM gestor.anexos x
         WHERE x.dono_tipo = 'msg_grupo' AND x.dono_id = q.id
         ORDER BY x.enviado_em
      ) qa
     ORDER BY m.em DESC;

    -- 2) As reações dessas mensagens.
    SELECT r.mensagem_id, r.pessoa_id, r.emoji
      FROM gestor.chat_grupo_reacoes r
     WHERE r.mensagem_id IN (SELECT id FROM @m)
     ORDER BY r.em;

    -- 3) Os anexos dessas mensagens, na ordem em que subiram.
    SELECT x.dono_id AS mensagem_id, x.id, x.nome, x.tipo_mime
      FROM gestor.anexos x
     WHERE x.dono_tipo = 'msg_grupo' AND x.dono_id IN (SELECT id FROM @m)
     ORDER BY x.enviado_em;

    -- 4) Os membros ativos e até onde cada um leu (o ✓✓ do grupo).
    SELECT gm.pessoa_id, gm.admin, gm.lida_ate
      FROM gestor.chat_grupo_membros gm
     WHERE gm.grupo_id = @g AND gm.saiu_em IS NULL AND @ativo = 1
     ORDER BY gm.admin DESC, gm.entrou_em;`;
}

export type SituacaoNoGrupo = "ativo" | "saiu" | "apagado";

/**
 * As mensagens do grupo que `eu` enxerga, da mais antiga para a mais nova — o
 * mesmo contrato de `lerMensagens`. Quem não é membro ativo de grupo vivo
 * recebe só a situação, sem mensagem nenhuma.
 */
export async function lerMensagensDoGrupo(
  eu: number,
  grupoId: string,
  {
    limite,
    antesDe = null,
    ate = null,
  }: { limite: number; antesDe?: Date | null; ate?: Date | null },
): Promise<{
  situacao: SituacaoNoGrupo;
  mensagens: MensagemDoChat[];
  temMais: boolean;
  leituras: LeituraNoGrupo[];
}> {
  const { getPool, sql } = await import("@/integrations/db.server");
  const pool = await getPool();
  const req = pool
    .request()
    .input("me", sql.Int, eu)
    .input("g", sql.UniqueIdentifier, grupoId)
    .input("chave", sql.NVarChar(40), chaveDoGrupo(grupoId))
    .input("limite", sql.Int, limite);
  if (antesDe) req.input("antes", sql.DateTimeOffset, antesDe);
  if (ate) req.input("ate", sql.DateTimeOffset, ate);
  const res = await req.query(sqlDasMensagensDoGrupo({ comAntes: !!antesDe, comAte: !!ate }));
  const conjuntos = res.recordsets as unknown as Record<string, unknown>[][];

  const sit = (conjuntos[0]?.[0] ?? {}) as { ativo?: boolean; apagado?: boolean };
  if (!sit.ativo) {
    return {
      situacao: sit.apagado ? "apagado" : "saiu",
      mensagens: [],
      temMais: false,
      leituras: [],
    };
  }

  const { montarConversa } = await import("@/lib/chat-mensagens.server");
  const { mensagens, temMais } = montarConversa(conjuntos.slice(1, 4), limite);
  const membros = (conjuntos[4] ?? []) as unknown as { pessoa_id: number; lida_ate: Date | null }[];

  // O que se acabou de ler do banco é a lista mais nova de membros.
  const { lembrarMembros } = await import("@/lib/sinal-das-conversas.server");
  lembrarMembros(
    grupoId,
    membros.map((m) => m.pessoa_id),
  );

  return {
    situacao: "ativo",
    mensagens,
    temMais,
    leituras: membros.map((m) => ({ userId: String(m.pessoa_id), lidaAte: iso(m.lida_ate) })),
  };
}

/** Os membros ativos de um grupo vivo (vazio se o grupo foi apagado ou não existe). */
export async function membrosAtivos(grupoId: string): Promise<number[]> {
  const { getPool, sql } = await import("@/integrations/db.server");
  const pool = await getPool();
  const r = await pool
    .request()
    .input("g", sql.UniqueIdentifier, grupoId)
    .query(
      `SELECT gm.pessoa_id
         FROM gestor.chat_grupo_membros gm
         JOIN gestor.chat_grupos g ON g.id = gm.grupo_id AND g.excluido_em IS NULL
        WHERE gm.grupo_id = @g AND gm.saiu_em IS NULL`,
    );
  return (r.recordset as { pessoa_id: number }[]).map((l) => l.pessoa_id);
}

/**
 * Os grupos de `eu` para a lista de conversas: a última linha que ele enxerga,
 * as não lidas (dos outros, depois de onde ele leu — ou de quando entrou), e o
 * grupo com os membros.
 *
 * Nunca lança: se algo der errado aqui (por exemplo, o banco ainda sem as
 * tabelas dos grupos), a lista de conversas com pessoas continua chegando.
 */
export async function gruposDe(eu: number): Promise<ConversaNaLista[]> {
  try {
    const { getPool, sql } = await import("@/integrations/db.server");
    const pool = await getPool();
    const res = await pool
      .request()
      .input("me", sql.Int, eu)
      .query(
        `DECLARE @meus TABLE (grupo_id UNIQUEIDENTIFIER NOT NULL PRIMARY KEY, admin BIT NOT NULL,
                              desde DATETIMEOFFSET(3) NOT NULL, lida DATETIMEOFFSET(3) NOT NULL);
         INSERT INTO @meus (grupo_id, admin, desde, lida)
         SELECT gm.grupo_id, gm.admin,
                CASE WHEN g.historico_aberto = 1 THEN CAST('19000101' AS DATETIMEOFFSET(3))
                     ELSE gm.entrou_em END,
                ISNULL(gm.lida_ate, gm.entrou_em)
           FROM gestor.chat_grupo_membros gm
           JOIN gestor.chat_grupos g ON g.id = gm.grupo_id AND g.excluido_em IS NULL
          WHERE gm.pessoa_id = @me AND gm.saiu_em IS NULL;

         SELECT g.id, g.nome, g.foto_anexo_id, g.historico_aberto, g.criado_em,
                mm.admin       AS sou_admin,
                u.corpo        AS body,
                u.em           AS created_at,
                u.de_pessoa_id AS from_user_id,
                u.evento,
                (SELECT TOP 1 x.tipo_mime FROM gestor.anexos x
                  WHERE x.dono_tipo = 'msg_grupo' AND x.dono_id = u.id
                  ORDER BY x.enviado_em) AS att_type,
                (SELECT COUNT(*) FROM gestor.chat_grupo_mensagens n
                  WHERE n.grupo_id = g.id AND n.de_pessoa_id <> @me
                    AND n.em > mm.lida AND n.em >= mm.desde) AS unread
           FROM @meus mm
           JOIN gestor.chat_grupos g ON g.id = mm.grupo_id
           OUTER APPLY (SELECT TOP 1 id, corpo, em, de_pessoa_id, evento
                          FROM gestor.chat_grupo_mensagens
                         WHERE grupo_id = g.id AND em >= mm.desde
                         ORDER BY em DESC) u;

         SELECT gm.grupo_id, gm.pessoa_id, gm.admin
           FROM gestor.chat_grupo_membros gm
          WHERE gm.grupo_id IN (SELECT grupo_id FROM @meus) AND gm.saiu_em IS NULL
          ORDER BY gm.admin DESC, gm.entrou_em;`,
      );
    const conjuntos = res.recordsets as unknown as Record<string, unknown>[][];
    const grupos = (conjuntos[0] ?? []) as unknown as {
      id: string;
      nome: string;
      foto_anexo_id: string | null;
      historico_aberto: boolean;
      criado_em: Date;
      sou_admin: boolean;
      body: string | null;
      created_at: Date | null;
      from_user_id: number | null;
      evento: string | null;
      att_type: string | null;
      unread: number;
    }[];
    const membrosDe = new Map<string, { id: string; admin: boolean }[]>();
    for (const m of (conjuntos[1] ?? []) as unknown as {
      grupo_id: string;
      pessoa_id: number;
      admin: boolean;
    }[]) {
      const chave = String(m.grupo_id).toUpperCase();
      const lista = membrosDe.get(chave) ?? [];
      lista.push({ id: String(m.pessoa_id), admin: !!m.admin });
      membrosDe.set(chave, lista);
    }

    const { lembrarMembros } = await import("@/lib/sinal-das-conversas.server");
    return grupos.map((g) => {
      const membros = membrosDe.get(String(g.id).toUpperCase()) ?? [];
      lembrarMembros(
        String(g.id),
        membros.map((m) => Number(m.id)),
      );
      const grupo: GrupoNaLista = {
        id: String(g.id),
        nome: g.nome,
        fotoUrl: g.foto_anexo_id ? `/api/anexo/${String(g.foto_anexo_id)}` : null,
        admin: !!g.sou_admin,
        historicoAberto: !!g.historico_aberto,
        membros,
      };
      return {
        peer: chaveDoGrupo(String(g.id)),
        body: g.body,
        // Grupo sem linha visível (não deveria acontecer: "criou" é a primeira)
        // entra na lista pela hora em que foi criado.
        created_at: iso(g.created_at ?? g.criado_em) as string,
        from_user_id: g.from_user_id === null ? "" : String(g.from_user_id),
        att_type: g.att_type,
        unread: g.unread,
        evento: (g.evento as EventoDoGrupo | null) ?? null,
        grupo,
      };
    });
  } catch (e) {
    console.warn("[chat] grupos fora da lista de conversas:", (e as Error)?.message);
    return [];
  }
}

/**
 * A fechadura dos anexos do grupo, para `permissoes.server`:
 *   - `grupo` (a foto): vê quem é membro ativo do grupo vivo; tira o admin;
 *   - `msg_grupo`: vê quem é membro ativo e enxerga aquela mensagem (a mesma
 *     regra do histórico); tirar, só quem enviou — e isso a fechadura geral já
 *     resolve por `enviado_por`.
 *
 * Mora aqui, numa consulta à parte, para a fechadura de TODOS os anexos não
 * citar as tabelas dos grupos: sem a migração, só os anexos de grupo falham.
 */
export async function permissaoNoAnexoDoGrupo(
  eu: number,
  tipo: "grupo" | "msg_grupo",
  donoId: string,
): Promise<{ ver: boolean; remover: boolean }> {
  try {
    const { getPool, sql } = await import("@/integrations/db.server");
    const pool = await getPool();
    const r = await pool
      .request()
      .input("me", sql.Int, eu)
      .input("dono", sql.UniqueIdentifier, donoId)
      .input("tipo", sql.NVarChar(12), tipo)
      .query(
        `DECLARE @g UNIQUEIDENTIFIER = NULL, @em DATETIMEOFFSET(3) = NULL;
         IF @tipo = N'grupo' SET @g = @dono;
         ELSE SELECT @g = grupo_id, @em = em FROM gestor.chat_grupo_mensagens WHERE id = @dono;
         ${SQL_MEU_LUGAR_NO_GRUPO}
         SELECT CAST(CASE WHEN @ativo = 1 AND (@em IS NULL OR @em >= @desde) THEN 1 ELSE 0 END AS BIT) AS ver,
                CAST(CASE WHEN @ativo = 1 AND @tipo = N'grupo' AND EXISTS (
                       SELECT 1 FROM gestor.chat_grupo_membros
                        WHERE grupo_id = @g AND pessoa_id = @me AND saiu_em IS NULL AND admin = 1)
                     THEN 1 ELSE 0 END AS BIT) AS remover;`,
      );
    const l = r.recordset[0] as { ver: boolean; remover: boolean } | undefined;
    return { ver: !!l?.ver, remover: !!l?.remover };
  } catch (e) {
    console.warn("[chat] fechadura do anexo de grupo:", (e as Error)?.message);
    return { ver: false, remover: false };
  }
}
