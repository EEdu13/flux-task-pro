import { createServerFn } from "@tanstack/react-start";
import {
  MAX_MEMBROS_DO_GRUPO,
  MAX_NOME_DO_GRUPO,
  MAX_TEXTO_DA_MENSAGEM,
  MENSAGENS_ATE_A_CITADA,
  MENSAGENS_NA_JANELA,
  MENSAGENS_POR_PAGINA,
  type LeituraNoGrupo,
  type MensagemDoChat,
} from "@/lib/conversa-do-chat";
import { emojiValido } from "@/lib/reacoes.functions";

/*
 * Grupos do chat (08/12/2026) — criar, editar, sair, apagar e a conversa.
 *
 * Pedido do usuário: grupo com nome, foto opcional e membros, criado num modal.
 * Decisões dele: quem cria é o administrador (edita foto, nome, membros e a
 * opção do histórico, e apaga); qualquer membro sai; se o admin sai, o membro
 * ativo mais antigo assume. E NADA do grupo se apaga de verdade: apagar o grupo
 * grava `excluido_em`; sair ou ser tirado grava `saiu_em` — ver o topo de
 * `chat-grupos.server.ts`, que tem as leituras e as regras de quem vê o quê.
 *
 * Cada mudança no grupo deixa uma linha de evento na conversa ("Ana adicionou
 * Bruno"), que é também a trilha do que aconteceu. Num mesmo comando, as linhas
 * ganham horas separadas por 1 ms (`DATEADD`): com a mesma hora, a ordem entre
 * elas na tela seria um sorteio. E ficam 1 ms DEPOIS da entrada de quem entra,
 * para quem foi adicionado ver a linha que o adicionou (e ela contar como não
 * lida — é como a pessoa fica sabendo).
 *
 * Os intervalos de sondagem são os mesmos da conversa entre duas pessoas: a
 * conversa aberta pergunta a cada 1,5 s e a lista de conversas a cada 3 s
 * (calibrados para a latência Brasil↔EUA; não mudam).
 */

/** Qualquer GUID, sem exigir versão nem variante (os ids nascem de NEWSEQUENTIALID()). */
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const guid = (v: unknown, erro: string): string => {
  if (typeof v !== "string" || !GUID.test(v.trim())) throw new Error(erro);
  return v.trim();
};

const dataValida = (v: unknown): Date => {
  const d = typeof v === "string" ? new Date(v) : null;
  if (!d || Number.isNaN(d.getTime())) throw new Error("Data inválida");
  return d;
};

/** O nome do grupo: sem espaços sobrando, de 1 a 80 caracteres. */
const nomeDoGrupo = (v: unknown): string => {
  const nome = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  if (!nome) throw new Error("Dê um nome ao grupo");
  if (nome.length > MAX_NOME_DO_GRUPO) throw new Error("Nome do grupo longo demais");
  return nome;
};

/** Ids de pessoas vindos da tela: inteiros positivos, sem repetir. */
const idsDePessoas = (v: unknown): number[] => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new Error("Lista de pessoas inválida");
  const ids = new Set<number>();
  for (const x of v) {
    const n = Number(String(x).trim());
    if (!Number.isInteger(n) || n <= 0) throw new Error("Pessoa inválida");
    ids.add(n);
  }
  if (ids.size > MAX_MEMBROS_DO_GRUPO) throw new Error("Pessoas demais para um grupo");
  return [...ids];
};

/** O driver devolve `Date`; a interface tipa string. */
const iso = (d: Date | string): string => (d instanceof Date ? d.toISOString() : String(d));

/** Traduz os THROW dos comandos abaixo para o que a tela mostra. */
function erroDoGrupo(e: unknown): never {
  const msg = String((e as Error)?.message);
  if (msg.includes("nao-membro")) throw new Error("Você não faz mais parte deste grupo.");
  if (msg.includes("nao-admin")) throw new Error("Só o administrador do grupo pode fazer isso.");
  if (msg.includes("cheio"))
    throw new Error(`O grupo pode ter no máximo ${MAX_MEMBROS_DO_GRUPO} pessoas.`);
  if (msg.includes("foto-invalida")) throw new Error("A foto do grupo não foi encontrada.");
  if (msg.includes("resposta-invalida"))
    throw new Error("A mensagem que você está respondendo não está mais neste grupo.");
  if (msg.includes("mensagem-invalida")) throw new Error("Essa mensagem não está mais no grupo.");
  if (msg.includes("vazia")) throw new Error("A mensagem não pode ficar vazia.");
  throw e;
}

/* Confere que @me é membro ativo e diz se é admin; o grupo tem de estar vivo. */
const SQL_SOU_MEMBRO = `
  DECLARE @sou_admin BIT = NULL;
  SELECT @sou_admin = gm.admin
    FROM gestor.chat_grupo_membros gm
    JOIN gestor.chat_grupos g ON g.id = gm.grupo_id AND g.excluido_em IS NULL
   WHERE gm.grupo_id = @g AND gm.pessoa_id = @me AND gm.saiu_em IS NULL;
  IF @sou_admin IS NULL THROW 50030, 'nao-membro', 1;`;

const SQL_MEMBROS_ATIVOS = `
  SELECT pessoa_id FROM gestor.chat_grupo_membros WHERE grupo_id = @g AND saiu_em IS NULL;`;

const pessoas = (linhas: unknown): number[] =>
  ((linhas ?? []) as { pessoa_id: number }[]).map((l) => l.pessoa_id);

/* -------------------- Criar, editar, sair, apagar -------------------- */

/**
 * Cria o grupo: quem cria entra como administrador, os escolhidos como
 * membros. A foto vem depois, num segundo passo (`editarGrupo` com
 * `fotoAnexoId`): o anexo aponta para o grupo, e o grupo precisa existir antes.
 */
export const criarGrupo = createServerFn({ method: "POST" })
  .validator((input: { nome: string; membros: string[]; historicoAberto?: boolean }) => ({
    nome: nomeDoGrupo(input?.nome),
    membros: idsDePessoas(input?.membros),
    historicoAberto: input?.historicoAberto === true,
  }))
  .handler(async ({ data }) => {
    const { pessoaDaSessao } = await import("@/integrations/iam/identidade.server");
    const eu = await pessoaDaSessao();
    const outros = data.membros.filter((id) => id !== eu);
    if (outros.length + 1 > MAX_MEMBROS_DO_GRUPO)
      throw new Error(`O grupo pode ter no máximo ${MAX_MEMBROS_DO_GRUPO} pessoas.`);

    const { getPool, sql } = await import("@/integrations/db.server");
    const pool = await getPool();
    const res = await pool
      .request()
      .input("me", sql.Int, eu)
      .input("nome", sql.NVarChar(MAX_NOME_DO_GRUPO), data.nome)
      .input("hist", sql.Bit, data.historicoAberto)
      .input("membros", sql.NVarChar(sql.MAX), JSON.stringify(outros))
      .query(
        `SET XACT_ABORT ON;
         DECLARE @t DATETIMEOFFSET(3) = SYSDATETIMEOFFSET();
         DECLARE @novo TABLE (id UNIQUEIDENTIFIER NOT NULL);
         BEGIN TRAN;
           INSERT INTO gestor.chat_grupos (nome, historico_aberto, criado_por, criado_em)
           OUTPUT INSERTED.id INTO @novo
           VALUES (@nome, @hist, @me, @t);
           DECLARE @g UNIQUEIDENTIFIER = (SELECT TOP 1 id FROM @novo);
           INSERT INTO gestor.chat_grupo_membros (grupo_id, pessoa_id, admin, entrou_em, lida_ate)
           VALUES (@g, @me, 1, @t, DATEADD(MILLISECOND, 1, @t));
           INSERT INTO gestor.chat_grupo_membros (grupo_id, pessoa_id, admin, entrou_em)
           SELECT DISTINCT @g, CAST(j.value AS INT), 0, @t FROM OPENJSON(@membros) j;
           INSERT INTO gestor.chat_grupo_mensagens (grupo_id, de_pessoa_id, evento, corpo, em)
           VALUES (@g, @me, N'criou', @nome, DATEADD(MILLISECOND, 1, @t));
         COMMIT;
         SELECT @g AS id;
         ${SQL_MEMBROS_ATIVOS}`,
      );
    const conjuntos = res.recordsets as unknown as Record<string, unknown>[][];
    const id = String((conjuntos[0]?.[0] as { id: string }).id);
    const { grupoMudou } = await import("@/lib/sinal-das-conversas.server");
    grupoMudou(id, pessoas(conjuntos[1]));
    return { id };
  });

/**
 * Edita o grupo — só o administrador. Cada campo é opcional: só o que veio
 * muda, e cada mudança deixa a sua linha na conversa.
 *
 * `foto`: `{ anexoId }` troca (o anexo tem de ser do tipo `grupo` e deste
 * grupo — subido antes por `enviarAnexo`), `{ anexoId: null }` tira. A foto
 * antiga não é apagada (nada do grupo se apaga).
 *
 * `remover` grava `saiu_em` (o admin não se tira por aqui: para isso há
 * "Sair"); `adicionar` reativa a linha de quem já esteve no grupo ou cria uma.
 */
export const editarGrupo = createServerFn({ method: "POST" })
  .validator(
    (input: {
      grupoId: string;
      nome?: string;
      foto?: { anexoId: string | null };
      historicoAberto?: boolean;
      adicionar?: string[];
      remover?: string[];
    }) => ({
      grupoId: guid(input?.grupoId, "Grupo inválido"),
      nome: input?.nome === undefined ? null : nomeDoGrupo(input.nome),
      mexerFoto: input?.foto !== undefined,
      fotoAnexoId:
        input?.foto && input.foto.anexoId !== null
          ? guid(input.foto.anexoId, "Foto inválida")
          : null,
      historicoAberto: typeof input?.historicoAberto === "boolean" ? input.historicoAberto : null,
      adicionar: idsDePessoas(input?.adicionar),
      remover: idsDePessoas(input?.remover),
    }),
  )
  .handler(async ({ data }) => {
    const { pessoaDaSessao } = await import("@/integrations/iam/identidade.server");
    const eu = await pessoaDaSessao();
    const { getPool, sql } = await import("@/integrations/db.server");
    const pool = await getPool();
    let res;
    try {
      res = await pool
        .request()
        .input("me", sql.Int, eu)
        .input("g", sql.UniqueIdentifier, data.grupoId)
        .input("nome", sql.NVarChar(MAX_NOME_DO_GRUPO), data.nome)
        .input("mexer_foto", sql.Bit, data.mexerFoto)
        .input("foto", sql.UniqueIdentifier, data.fotoAnexoId)
        .input("hist", sql.Bit, data.historicoAberto)
        .input("adicionar", sql.NVarChar(sql.MAX), JSON.stringify(data.adicionar))
        .input(
          "remover",
          sql.NVarChar(sql.MAX),
          JSON.stringify(data.remover.filter((id) => id !== eu)),
        )
        .input("max", sql.Int, MAX_MEMBROS_DO_GRUPO)
        .query(
          `SET XACT_ABORT ON;
           ${SQL_SOU_MEMBRO}
           IF @sou_admin = 0 THROW 50031, 'nao-admin', 1;
           IF @mexer_foto = 1 AND @foto IS NOT NULL AND NOT EXISTS (
                SELECT 1 FROM gestor.anexos WHERE id = @foto AND dono_tipo = 'grupo' AND dono_id = @g)
             THROW 50032, 'foto-invalida', 1;

           DECLARE @t DATETIMEOFFSET(3) = SYSDATETIMEOFFSET(), @n INT = 1;
           DECLARE @tirados TABLE (pessoa_id INT NOT NULL);
           DECLARE @novos TABLE (pessoa_id INT NOT NULL PRIMARY KEY);
           BEGIN TRAN;
             -- Nome
             IF @nome IS NOT NULL AND NOT EXISTS (
                  SELECT 1 FROM gestor.chat_grupos
                   WHERE id = @g AND CAST(nome AS VARBINARY(MAX)) = CAST(@nome AS VARBINARY(MAX)))
             BEGIN
               UPDATE gestor.chat_grupos SET nome = @nome WHERE id = @g;
               INSERT INTO gestor.chat_grupo_mensagens (grupo_id, de_pessoa_id, evento, corpo, em)
               VALUES (@g, @me, N'renomeou', @nome, DATEADD(MILLISECOND, @n, @t));
               SET @n += 1;
             END
             -- Foto
             IF @mexer_foto = 1 AND EXISTS (
                  SELECT 1 FROM gestor.chat_grupos
                   WHERE id = @g
                     AND ISNULL(CAST(foto_anexo_id AS NVARCHAR(36)), N'') <> ISNULL(CAST(@foto AS NVARCHAR(36)), N''))
             BEGIN
               UPDATE gestor.chat_grupos SET foto_anexo_id = @foto WHERE id = @g;
               INSERT INTO gestor.chat_grupo_mensagens (grupo_id, de_pessoa_id, evento, corpo, em)
               VALUES (@g, @me, N'foto', CASE WHEN @foto IS NULL THEN N'removida' END,
                       DATEADD(MILLISECOND, @n, @t));
               SET @n += 1;
             END
             -- Histórico para quem entra depois
             IF @hist IS NOT NULL AND EXISTS (
                  SELECT 1 FROM gestor.chat_grupos WHERE id = @g AND historico_aberto <> @hist)
             BEGIN
               UPDATE gestor.chat_grupos SET historico_aberto = @hist WHERE id = @g;
               INSERT INTO gestor.chat_grupo_mensagens (grupo_id, de_pessoa_id, evento, corpo, em)
               VALUES (@g, @me, N'historico', CASE WHEN @hist = 1 THEN N'aberto' ELSE N'fechado' END,
                       DATEADD(MILLISECOND, @n, @t));
               SET @n += 1;
             END
             -- Tirar: grava a saída, não apaga a linha.
             UPDATE gm SET saiu_em = @t, saiu_por = @me, admin = 0
             OUTPUT INSERTED.pessoa_id INTO @tirados
               FROM gestor.chat_grupo_membros gm
              WHERE gm.grupo_id = @g AND gm.saiu_em IS NULL AND gm.pessoa_id <> @me
                AND gm.pessoa_id IN (SELECT CAST(value AS INT) FROM OPENJSON(@remover));
             IF EXISTS (SELECT 1 FROM @tirados)
             BEGIN
               INSERT INTO gestor.chat_grupo_mensagens (grupo_id, de_pessoa_id, evento, corpo, em)
               SELECT @g, @me, N'removeu', STRING_AGG(CAST(pessoa_id AS NVARCHAR(MAX)), N','),
                      DATEADD(MILLISECOND, @n, @t)
                 FROM @tirados;
               SET @n += 1;
             END
             -- Adicionar: quem já esteve volta (a linha é reativada); quem nunca esteve entra.
             INSERT INTO @novos (pessoa_id)
             SELECT DISTINCT CAST(j.value AS INT) FROM OPENJSON(@adicionar) j
              WHERE NOT EXISTS (SELECT 1 FROM gestor.chat_grupo_membros gm
                                 WHERE gm.grupo_id = @g AND gm.pessoa_id = CAST(j.value AS INT)
                                   AND gm.saiu_em IS NULL);
             UPDATE gm SET saiu_em = NULL, saiu_por = NULL, admin = 0, entrou_em = @t, lida_ate = NULL
               FROM gestor.chat_grupo_membros gm JOIN @novos n ON n.pessoa_id = gm.pessoa_id
              WHERE gm.grupo_id = @g;
             INSERT INTO gestor.chat_grupo_membros (grupo_id, pessoa_id, admin, entrou_em)
             SELECT @g, n.pessoa_id, 0, @t FROM @novos n
              WHERE NOT EXISTS (SELECT 1 FROM gestor.chat_grupo_membros gm
                                 WHERE gm.grupo_id = @g AND gm.pessoa_id = n.pessoa_id);
             IF EXISTS (SELECT 1 FROM @novos)
               INSERT INTO gestor.chat_grupo_mensagens (grupo_id, de_pessoa_id, evento, corpo, em)
               SELECT @g, @me, N'adicionou', STRING_AGG(CAST(pessoa_id AS NVARCHAR(MAX)), N','),
                      DATEADD(MILLISECOND, @n, @t)
                 FROM @novos;
             IF (SELECT COUNT(*) FROM gestor.chat_grupo_membros
                  WHERE grupo_id = @g AND saiu_em IS NULL) > @max
               THROW 50033, 'cheio', 1;
           COMMIT;
           ${SQL_MEMBROS_ATIVOS}
           SELECT pessoa_id FROM @tirados;`,
        );
    } catch (e) {
      erroDoGrupo(e);
    }
    const conjuntos = res.recordsets as unknown as Record<string, unknown>[][];
    const { grupoMudou } = await import("@/lib/sinal-das-conversas.server");
    // Quem foi tirado também perde o grupo da lista dele.
    grupoMudou(data.grupoId, pessoas(conjuntos[0]), pessoas(conjuntos[1]));
    return { ok: true };
  });

/**
 * Sai do grupo. Grava a saída (a linha fica). Se quem sai era o único admin,
 * o membro ativo mais antigo assume — o grupo nunca fica sem quem o edite.
 */
export const sairDoGrupo = createServerFn({ method: "POST" })
  .validator((input: { grupoId: string }) => ({ grupoId: guid(input?.grupoId, "Grupo inválido") }))
  .handler(async ({ data }) => {
    const { pessoaDaSessao } = await import("@/integrations/iam/identidade.server");
    const eu = await pessoaDaSessao();
    const { getPool, sql } = await import("@/integrations/db.server");
    const pool = await getPool();
    let res;
    try {
      res = await pool
        .request()
        .input("me", sql.Int, eu)
        .input("g", sql.UniqueIdentifier, data.grupoId)
        .query(
          `SET XACT_ABORT ON;
           ${SQL_SOU_MEMBRO}
           DECLARE @t DATETIMEOFFSET(3) = SYSDATETIMEOFFSET();
           BEGIN TRAN;
             UPDATE gestor.chat_grupo_membros SET saiu_em = @t, saiu_por = @me, admin = 0
              WHERE grupo_id = @g AND pessoa_id = @me;
             INSERT INTO gestor.chat_grupo_mensagens (grupo_id, de_pessoa_id, evento, em)
             VALUES (@g, @me, N'saiu', DATEADD(MILLISECOND, 1, @t));
             IF @sou_admin = 1 AND NOT EXISTS (
                  SELECT 1 FROM gestor.chat_grupo_membros
                   WHERE grupo_id = @g AND saiu_em IS NULL AND admin = 1)
             BEGIN
               DECLARE @novo INT = (SELECT TOP 1 pessoa_id FROM gestor.chat_grupo_membros
                                     WHERE grupo_id = @g AND saiu_em IS NULL
                                     ORDER BY entrou_em, pessoa_id);
               IF @novo IS NOT NULL
               BEGIN
                 UPDATE gestor.chat_grupo_membros SET admin = 1 WHERE grupo_id = @g AND pessoa_id = @novo;
                 INSERT INTO gestor.chat_grupo_mensagens (grupo_id, de_pessoa_id, evento, corpo, em)
                 VALUES (@g, @me, N'admin', CAST(@novo AS NVARCHAR(12)), DATEADD(MILLISECOND, 2, @t));
               END
             END
           COMMIT;
           ${SQL_MEMBROS_ATIVOS}`,
        );
    } catch (e) {
      erroDoGrupo(e);
    }
    const { grupoMudou } = await import("@/lib/sinal-das-conversas.server");
    grupoMudou(data.grupoId, pessoas(res.recordset), [eu]);
    return { ok: true };
  });

/**
 * Apaga o grupo — só o administrador. É soft delete (pedido do usuário): o
 * grupo some da lista de todos, mas ele, os membros, as mensagens e os anexos
 * continuam no banco.
 */
export const apagarGrupo = createServerFn({ method: "POST" })
  .validator((input: { grupoId: string }) => ({ grupoId: guid(input?.grupoId, "Grupo inválido") }))
  .handler(async ({ data }) => {
    const { pessoaDaSessao } = await import("@/integrations/iam/identidade.server");
    const eu = await pessoaDaSessao();
    const { getPool, sql } = await import("@/integrations/db.server");
    const pool = await getPool();
    let res;
    try {
      res = await pool
        .request()
        .input("me", sql.Int, eu)
        .input("g", sql.UniqueIdentifier, data.grupoId)
        .query(
          `SET XACT_ABORT ON;
           ${SQL_SOU_MEMBRO}
           IF @sou_admin = 0 THROW 50031, 'nao-admin', 1;
           DECLARE @t DATETIMEOFFSET(3) = SYSDATETIMEOFFSET();
           BEGIN TRAN;
             UPDATE gestor.chat_grupos SET excluido_em = @t, excluido_por = @me
              WHERE id = @g AND excluido_em IS NULL;
             INSERT INTO gestor.chat_grupo_mensagens (grupo_id, de_pessoa_id, evento, em)
             VALUES (@g, @me, N'apagou', @t);
           COMMIT;
           ${SQL_MEMBROS_ATIVOS}`,
        );
    } catch (e) {
      erroDoGrupo(e);
    }
    const { grupoMudou } = await import("@/lib/sinal-das-conversas.server");
    // Ninguém é mais membro de um grupo apagado; todos perdem o grupo da lista.
    grupoMudou(data.grupoId, [], pessoas(res.recordset));
    return { ok: true };
  });

/* -------------------- A conversa do grupo -------------------- */

/** O que a conversa aberta do grupo recebe a cada pergunta — ver `RespostaDaConversa`. */
export type RespostaDoGrupo = {
  versao: string;
  /** Quem está escrevendo agora, fora eu. */
  digitando: string[];
  messages?: MensagemDoChat[];
  temMais?: boolean;
  leituras?: LeituraNoGrupo[];
  /** Não sou mais membro ativo, ou o grupo foi apagado: nada de mensagens. */
  removido?: "saiu" | "apagado";
};

export const grupoConversa = createServerFn({ method: "POST" })
  .validator((input: { grupoId: string; versao?: string }) => ({
    grupoId: guid(input?.grupoId, "Grupo inválido"),
    versao: typeof input?.versao === "string" ? input.versao.slice(0, 40) : undefined,
  }))
  .handler(async ({ data }): Promise<RespostaDoGrupo> => {
    const { pessoaDaSessao } = await import("@/integrations/iam/identidade.server");
    const eu = await pessoaDaSessao();
    const sinal = await import("@/lib/sinal-das-conversas.server");

    /* O número é lido ANTES do banco, como em `chatConversation`. Sem novidade,
       responde da memória — mas só para quem está na lista lembrada de membros:
       quem não está vai ao banco, que é quem decide. */
    const versao = sinal.versaoDoGrupo(data.grupoId);
    const reler = sinal.precisaRelerGrupo(eu, data.grupoId, data.versao);
    if (!reler && sinal.membroLembrado(data.grupoId, eu) === true)
      return { versao, digitando: sinal.quemDigitaNoGrupo(data.grupoId, eu).map(String) };

    const { lerMensagensDoGrupo } = await import("@/lib/chat-grupos.server");
    const r = await lerMensagensDoGrupo(eu, data.grupoId, { limite: MENSAGENS_NA_JANELA });
    if (r.situacao !== "ativo") return { versao, digitando: [], removido: r.situacao };
    return {
      versao,
      digitando: sinal.quemDigitaNoGrupo(data.grupoId, eu).map(String),
      messages: r.mensagens,
      temMais: r.temMais,
      leituras: r.leituras,
    };
  });

/** As mensagens de antes do que a tela já tem — o mesmo contrato de `chatMensagensAntigas`. */
export const grupoAntigas = createServerFn({ method: "POST" })
  .validator((input: { grupoId: string; antesDe: string; ate?: string }) => ({
    grupoId: guid(input?.grupoId, "Grupo inválido"),
    antesDe: dataValida(input?.antesDe),
    ate: input?.ate ? dataValida(input.ate) : null,
  }))
  .handler(async ({ data }) => {
    const { pessoaDaSessao } = await import("@/integrations/iam/identidade.server");
    const eu = await pessoaDaSessao();
    const { lerMensagensDoGrupo } = await import("@/lib/chat-grupos.server");
    const r = await lerMensagensDoGrupo(eu, data.grupoId, {
      limite: data.ate ? MENSAGENS_ATE_A_CITADA : MENSAGENS_POR_PAGINA,
      antesDe: data.antesDe,
      ate: data.ate,
    });
    return { messages: r.mensagens, temMais: r.temMais };
  });

/**
 * Manda uma mensagem no grupo. Como em `chatSend`, o arquivo não vem por aqui:
 * a mensagem nasce primeiro e devolve o id, e os anexos sobem depois apontando
 * para ele (dono `msg_grupo`). `comAnexo` só serve para permitir texto vazio.
 */
export const grupoEnviar = createServerFn({ method: "POST" })
  .validator(
    (input: { grupoId: string; body?: string; comAnexo?: boolean; respostaDe?: string }) => {
      const grupoId = guid(input?.grupoId, "Grupo inválido");
      const respostaDe = input?.respostaDe ? guid(input.respostaDe, "Resposta inválida") : null;
      const body =
        typeof input?.body === "string" ? input.body.slice(0, MAX_TEXTO_DA_MENSAGEM).trim() : "";
      const comAnexo = input?.comAnexo === true;
      if (!body && !comAnexo) throw new Error("Mensagem vazia");
      return { grupoId, body, comAnexo, respostaDe };
    },
  )
  .handler(async ({ data }) => {
    const { pessoaDaSessao } = await import("@/integrations/iam/identidade.server");
    const eu = await pessoaDaSessao();
    const { SQL_MEU_LUGAR_NO_GRUPO } = await import("@/lib/chat-grupos.server");
    const { getPool, sql } = await import("@/integrations/db.server");
    const pool = await getPool();
    let res;
    try {
      res = await pool
        .request()
        .input("me", sql.Int, eu)
        .input("g", sql.UniqueIdentifier, data.grupoId)
        .input("corpo", sql.NVarChar(sql.MAX), data.body)
        .input("resposta", sql.UniqueIdentifier, data.respostaDe)
        .query(
          `${SQL_MEU_LUGAR_NO_GRUPO}
           IF @ativo = 0 THROW 50040, 'nao-membro', 1;
           -- A citada tem de ser deste grupo e estar ao alcance de quem responde.
           DECLARE @resp UNIQUEIDENTIFIER = NULL;
           IF @resposta IS NOT NULL
           BEGIN
             SELECT @resp = id FROM gestor.chat_grupo_mensagens
              WHERE id = @resposta AND grupo_id = @g AND em >= @desde AND evento IS NULL;
             IF @resp IS NULL THROW 50041, 'resposta-invalida', 1;
           END
           DECLARE @nova TABLE (id UNIQUEIDENTIFIER NOT NULL, em DATETIMEOFFSET(3) NOT NULL);
           INSERT INTO gestor.chat_grupo_mensagens (grupo_id, de_pessoa_id, corpo, resposta_de)
           OUTPUT INSERTED.id, INSERTED.em INTO @nova
           VALUES (@g, @me, NULLIF(@corpo, N''), @resp);
           -- Quem manda leu tudo até aqui (é o que conta para o ✓✓ das mensagens dos outros).
           DECLARE @em DATETIMEOFFSET(3) = (SELECT TOP 1 em FROM @nova);
           UPDATE gestor.chat_grupo_membros SET lida_ate = @em
            WHERE grupo_id = @g AND pessoa_id = @me AND (lida_ate IS NULL OR lida_ate < @em);
           SELECT id, em AS created_at FROM @nova;
           ${SQL_MEMBROS_ATIVOS}`,
        );
    } catch (e) {
      erroDoGrupo(e);
    }
    const conjuntos = res.recordsets as unknown as Record<string, unknown>[][];
    const m = conjuntos[0]?.[0] as { id: string; created_at: Date };
    const { grupoMudou, pararDigitandoNoGrupo } = await import("@/lib/sinal-das-conversas.server");
    grupoMudou(data.grupoId, pessoas(conjuntos[1]));
    pararDigitandoNoGrupo(eu, data.grupoId);
    return { message: { id: String(m.id), created_at: iso(m.created_at) } };
  });

/** Marca o grupo como lido até a última mensagem. Só sobe, nunca desce. */
export const grupoMarcarLida = createServerFn({ method: "POST" })
  .validator((input: { grupoId: string }) => ({ grupoId: guid(input?.grupoId, "Grupo inválido") }))
  .handler(async ({ data }) => {
    const { pessoaDaSessao } = await import("@/integrations/iam/identidade.server");
    const eu = await pessoaDaSessao();
    const { getPool, sql } = await import("@/integrations/db.server");
    const pool = await getPool();
    const r = await pool
      .request()
      .input("me", sql.Int, eu)
      .input("g", sql.UniqueIdentifier, data.grupoId)
      .query(
        `DECLARE @ult DATETIMEOFFSET(3) =
           (SELECT MAX(em) FROM gestor.chat_grupo_mensagens WHERE grupo_id = @g);
         UPDATE gestor.chat_grupo_membros SET lida_ate = @ult
          WHERE grupo_id = @g AND pessoa_id = @me AND saiu_em IS NULL
            AND @ult IS NOT NULL AND (lida_ate IS NULL OR lida_ate < @ult);`,
      );
    // Marcar de novo o que já estava lido não muda nada: ninguém relê à toa.
    if ((r.rowsAffected[0] ?? 0) > 0) {
      const { grupoLido } = await import("@/lib/sinal-das-conversas.server");
      grupoLido(data.grupoId, eu);
    }
    return { ok: true };
  });

/** Reage a uma mensagem do grupo — ou tira (`emoji: null`). Uma por pessoa, como no 1:1. */
export const reagirNoGrupo = createServerFn({ method: "POST" })
  .validator((input: { mensagemId: string; emoji: string | null }) => {
    const mensagemId = guid(input?.mensagemId, "Mensagem inválida");
    const emoji = input?.emoji === null ? null : emojiValido(input?.emoji);
    if (input?.emoji !== null && !emoji) throw new Error("Reação inválida");
    return { mensagemId, emoji };
  })
  .handler(async ({ data }) => {
    const { pessoaDaSessao } = await import("@/integrations/iam/identidade.server");
    const eu = await pessoaDaSessao();
    const { SQL_MEU_LUGAR_NO_GRUPO } = await import("@/lib/chat-grupos.server");
    const { getPool, sql } = await import("@/integrations/db.server");
    const pool = await getPool();
    let res;
    try {
      res = await pool
        .request()
        .input("m", sql.UniqueIdentifier, data.mensagemId)
        .input("me", sql.Int, eu)
        .input("emoji", sql.NVarChar(16), data.emoji)
        .query(
          `DECLARE @g UNIQUEIDENTIFIER = NULL, @em_msg DATETIMEOFFSET(3) = NULL;
           SELECT @g = grupo_id, @em_msg = em FROM gestor.chat_grupo_mensagens
            WHERE id = @m AND evento IS NULL;
           ${SQL_MEU_LUGAR_NO_GRUPO}
           IF @ativo = 0 OR @em_msg < @desde THROW 50042, 'mensagem-invalida', 1;
           IF @emoji IS NULL
             DELETE FROM gestor.chat_grupo_reacoes WHERE mensagem_id = @m AND pessoa_id = @me;
           ELSE
           BEGIN
             UPDATE gestor.chat_grupo_reacoes SET emoji = @emoji, em = SYSDATETIMEOFFSET()
              WHERE mensagem_id = @m AND pessoa_id = @me;
             IF @@ROWCOUNT = 0
               INSERT INTO gestor.chat_grupo_reacoes (mensagem_id, pessoa_id, emoji)
               VALUES (@m, @me, @emoji);
           END
           SELECT @g AS grupo_id;`,
        );
    } catch (e) {
      erroDoGrupo(e);
    }
    const { grupo_id } = res.recordset[0] as { grupo_id: string };
    const { reacaoNoGrupoMudou } = await import("@/lib/sinal-das-conversas.server");
    reacaoNoGrupoMudou(String(grupo_id));
    return { ok: true };
  });

/**
 * Edita uma mensagem MINHA no grupo — o equivalente de `editarMensagem`. Só
 * de quem ainda é membro ativo; linha de evento não se edita.
 */
export const editarMensagemDoGrupo = createServerFn({ method: "POST" })
  .validator((input: { mensagemId: string; corpo: string }) => {
    const mensagemId = guid(input?.mensagemId, "Mensagem inválida");
    const corpo = typeof input?.corpo === "string" ? input.corpo.trim() : "";
    if (corpo.length > MAX_TEXTO_DA_MENSAGEM) throw new Error("Mensagem longa demais");
    return { mensagemId, corpo };
  })
  .handler(async ({ data }) => {
    const { pessoaDaSessao } = await import("@/integrations/iam/identidade.server");
    const eu = await pessoaDaSessao();
    const { SQL_MEU_LUGAR_NO_GRUPO } = await import("@/lib/chat-grupos.server");
    const { getPool, sql } = await import("@/integrations/db.server");
    const pool = await getPool();
    let res;
    try {
      res = await pool
        .request()
        .input("m", sql.UniqueIdentifier, data.mensagemId)
        .input("me", sql.Int, eu)
        .input("corpo", sql.NVarChar(sql.MAX), data.corpo)
        .query(
          `DECLARE @g UNIQUEIDENTIFIER = NULL, @antes NVARCHAR(MAX) = NULL;
           SELECT @g = grupo_id, @antes = corpo FROM gestor.chat_grupo_mensagens
            WHERE id = @m AND de_pessoa_id = @me AND evento IS NULL;
           IF @g IS NULL THROW 50043, 'mensagem-invalida', 1;
           ${SQL_MEU_LUGAR_NO_GRUPO}
           IF @ativo = 0 THROW 50044, 'nao-membro', 1;
           IF @corpo = N'' AND NOT EXISTS (SELECT 1 FROM gestor.anexos
                                           WHERE dono_tipo = 'msg_grupo' AND dono_id = @m)
             THROW 50045, 'vazia', 1;
           -- Comparação byte a byte: na colação do banco, "oi" e "Oi" são iguais.
           DECLARE @mudou BIT = CASE WHEN CAST(ISNULL(@antes, N'') AS VARBINARY(MAX))
                                        = CAST(@corpo AS VARBINARY(MAX)) THEN 0 ELSE 1 END;
           IF @mudou = 1
             UPDATE gestor.chat_grupo_mensagens
                SET corpo = NULLIF(@corpo, N''), editada_em = SYSDATETIMEOFFSET()
              WHERE id = @m;
           SELECT @g AS grupo_id, @mudou AS mudou;
           ${SQL_MEMBROS_ATIVOS}`,
        );
    } catch (e) {
      erroDoGrupo(e);
    }
    const conjuntos = res.recordsets as unknown as Record<string, unknown>[][];
    const l = conjuntos[0]?.[0] as { grupo_id: string; mudou: boolean };
    if (l.mudou) {
      const { grupoMudou } = await import("@/lib/sinal-das-conversas.server");
      grupoMudou(String(l.grupo_id), pessoas(conjuntos[1]));
    }
    return { ok: true };
  });

/**
 * "Estou escrevendo no grupo" — da memória, como `chatDigitando`. Só conta para
 * quem está na lista lembrada de membros (a conversa aberta a mantém em dia);
 * sem ela, o aviso é ignorado em vez de custar uma ida ao banco por tecla.
 */
export const grupoDigitando = createServerFn({ method: "POST" })
  .validator((input: { grupoId: string }) => ({ grupoId: guid(input?.grupoId, "Grupo inválido") }))
  .handler(async ({ data }) => {
    const { pessoaDaSessao } = await import("@/integrations/iam/identidade.server");
    const eu = await pessoaDaSessao();
    const { membroLembrado, marcarDigitandoNoGrupo } =
      await import("@/lib/sinal-das-conversas.server");
    if (membroLembrado(data.grupoId, eu) === true) marcarDigitandoNoGrupo(eu, data.grupoId);
    return { ok: true };
  });
